//! Agent Client Protocol connections: a CLI that stays running and speaks JSON-RPC, one
//! message a line. A connection is kept for each workspace, so a message does not pay for the
//! CLI starting again, and is closed after a while without use.
use crate::agents;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::{self, Receiver, Sender},
        Arc, Mutex, MutexGuard,
    },
    thread,
    time::{Duration, Instant},
};

/// How long a connection without a turn stays open.
const IDLE: Duration = Duration::from_secs(10 * 60);
const MAX_ERROR_OUTPUT: usize = 16 * 1024;
/// The longest line read from the agent: a diff of a large file can be several megabytes.
const MAX_LINE: u64 = 32 * 1024 * 1024;

/// A lock that stays usable after a thread holding it has panicked.
pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[derive(Debug)]
pub struct Failure {
    /// The JSON-RPC error code, when the agent answered with one.
    pub code: Option<i64>,
    pub message: String,
}

impl From<&str> for Failure {
    fn from(message: &str) -> Self { Self { code: None, message: message.into() } }
}

/// Requests waiting for their response, by id.
type Waiting = Arc<Mutex<HashMap<u64, Sender<Value>>>>;

#[derive(Default)]
struct Route {
    /// Where the running turn receives the agent's updates and requests.
    turn: Option<(String, Sender<Value>)>,
}

pub struct Connection {
    child: Mutex<Child>,
    input: Arc<Mutex<ChildStdin>>,
    next: AtomicU64,
    waiting: Waiting,
    route: Arc<Mutex<Route>>,
    errors: Arc<Mutex<Vec<u8>>>,
    closed: Arc<AtomicBool>,
    used: Mutex<Instant>,
    /// Held while a session is opened or set up, and while a turn runs.
    pub busy: Mutex<State>,
}

/// What this connection has open, kept by the provider.
#[derive(Default)]
pub struct State {
    /// Sessions this process has open.
    pub sessions: HashSet<String>,
    /// Sessions that have not had a message yet, by the chat they were opened for.
    pub unused: HashMap<String, String>,
    /// The settings the agent last reported, which its sessions share.
    pub options: Value,}

fn send(input: &Mutex<ChildStdin>, message: &Value) -> Result<(), Failure> {
    let mut input = lock(input);
    writeln!(input, "{message}").and_then(|()| input.flush()).map_err(|_| "The agent process stopped.".into())
}

impl Connection {
    fn start(mut command: Command) -> Result<Arc<Self>, Failure> {
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        agents::detach(&mut command);
        let mut child = command.spawn().map_err(|e| Failure::from(format!("Cannot start the agent: {e}").as_str()))?;
        let input = Arc::new(Mutex::new(child.stdin.take().unwrap()));
        let output = child.stdout.take().unwrap();
        let mut error_output = child.stderr.take().unwrap();
        let connection = Arc::new(Self {
            child: Mutex::new(child), input, next: AtomicU64::new(1), waiting: Waiting::default(), route: Arc::default(),
            errors: Arc::default(), closed: Arc::default(), used: Mutex::new(Instant::now()), busy: Mutex::default(),
        });
        let errors = Arc::clone(&connection.errors);
        thread::spawn(move || {
            let mut chunk = [0; 4096];
            while let Ok(count @ 1..) = error_output.read(&mut chunk) {
                let mut kept = lock(&errors);
                kept.extend_from_slice(&chunk[..count]);
                // The end says why the process stopped.
                let excess = kept.len().saturating_sub(MAX_ERROR_OUTPUT);
                kept.drain(..excess);
            }
        });
        // The reader holds no reference to the connection, so that dropping it ends the process.
        let (input, waiting, route, closed) = (Arc::clone(&connection.input), Arc::clone(&connection.waiting),
            Arc::clone(&connection.route), Arc::clone(&connection.closed));
        thread::spawn(move || {
            let mut output = BufReader::new(output);
            loop {
                let mut line = Vec::new();
                match (&mut output).take(MAX_LINE).read_until(b'\n', &mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                let Ok(message) = serde_json::from_slice::<Value>(&line) else { continue };
                if message.get("method").is_none() {
                    let target = message["id"].as_u64().and_then(|id| lock(&waiting).remove(&id));
                    if let Some(target) = target { let _ = target.send(message); }
                    continue;
                }
                // Updates and requests belong to the running turn. Those without a session id,
                // such as questions, can only come from it.
                let delivered = lock(&route).turn.as_ref().is_some_and(|(session, turn)| {
                    let other = message["params"]["sessionId"].as_str().is_some_and(|id| id != session);
                    !other && turn.send(message.clone()).is_ok()
                });
                if !delivered && message.get("id").is_some() {
                    let _ = send(&input, &json!({"jsonrpc":"2.0","id":message["id"],
                        "error":{"code":-32601,"message":"No turn is running."}}));
                }
            }
            closed.store(true, Ordering::SeqCst);
            // Dropping the senders wakes whoever waits.
            lock(&waiting).clear();
            lock(&route).turn = None;
        });
        Ok(connection)
    }

    pub fn alive(&self) -> bool {
        !self.closed.load(Ordering::SeqCst)
    }

    /// What the agent wrote to its error output.
    pub fn errors(&self) -> String {
        String::from_utf8_lossy(&lock(&self.errors)).into_owned()
    }

    fn begin(&self, method: &str, params: Value, reply: Sender<Value>) -> Result<u64, Failure> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        lock(&self.waiting).insert(id, reply);
        // Checked after inserting, so a reader that is ending either sees the entry or is seen.
        if !self.alive() {
            lock(&self.waiting).remove(&id);
            return Err("The agent process stopped.".into());
        }
        send(&self.input, &json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}))?;
        Ok(id)
    }

    /// Send a request and wait for its result.
    pub fn call(&self, method: &str, params: Value, limit: Duration) -> Result<Value, Failure> {
        let (reply, response) = mpsc::channel();
        let id = self.begin(method, params, reply)?;
        *lock(&self.used) = Instant::now();
        let message = response.recv_timeout(limit).map_err(|_| {
            lock(&self.waiting).remove(&id);
            Failure::from(if self.alive() { "The agent did not answer in time." } else { "The agent process stopped." })
        });
        result(message?)
    }

    /// Send a request whose response arrives among the turn's messages, from [`Self::listen`].
    /// Returns the request's id.
    pub fn request(&self, method: &str, params: Value, turn: &Sender<Value>) -> Result<u64, Failure> {
        self.begin(method, params, turn.clone())
    }

    /// Receive the updates and requests of a session until the value is dropped.
    pub fn listen(&self, session: &str) -> (Listening<'_>, Sender<Value>, Receiver<Value>) {
        let (turn, messages) = mpsc::channel();
        lock(&self.route).turn = Some((session.to_owned(), turn.clone()));
        (Listening(self), turn, messages)
    }

    pub fn notify(&self, method: &str, params: Value) -> Result<(), Failure> {
        send(&self.input, &json!({"jsonrpc":"2.0","method":method,"params":params}))
    }

    /// Answer a request from the agent.
    pub fn respond(&self, id: &Value, result: Value) -> Result<(), Failure> {
        send(&self.input, &json!({"jsonrpc":"2.0","id":id,"result":result}))
    }

    pub fn refuse(&self, id: &Value, message: &str) -> Result<(), Failure> {
        send(&self.input, &json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":message}}))
    }

    /// End the process and what it started.
    pub fn close(&self) {
        let mut child = lock(&self.child);
        agents::kill_tree(&mut child);
        // What outlived the agent stays in its group.
        #[cfg(unix)]
        agents::kill_group(child.id());
        let _ = child.wait();
        self.closed.store(true, Ordering::SeqCst);
        lock(&self.waiting).clear();
        lock(&self.route).turn = None;
    }
}

impl Drop for Connection {
    fn drop(&mut self) {
        self.close();
    }
}

pub fn result(mut message: Value) -> Result<Value, Failure> {
    if let Some(error) = message.get("error") {
        // The details often say more than the message, such as "Internal error".
        let detail = error["data"]["message"].as_str().or(error["data"].as_str());
        let text = error["message"].as_str().unwrap_or("The agent returned an error.");
        return Err(Failure { code: error["code"].as_i64(),
            message: detail.map_or_else(|| text.to_owned(), |detail| format!("{text} {detail}")) });
    }
    Ok(message["result"].take())
}

pub struct Listening<'a>(&'a Connection);
impl Drop for Listening<'_> {
    fn drop(&mut self) {
        lock(&self.0.route).turn = None;
        *lock(&self.0.used) = Instant::now();
    }
}

#[derive(Default)]
struct Pool {
    stopped: bool,
    reaping: bool,
    open: HashMap<PathBuf, Arc<Connection>>,
}

static POOL: Mutex<Option<Pool>> = Mutex::new(None);

fn pool<T>(work: impl FnOnce(&mut Pool) -> T) -> T {
    work(lock(&POOL).get_or_insert_with(Pool::default))
}

/// The folder's connection, starting one with `command` and `initialize` if there is none.
pub fn connect(folder: &Path, command: impl FnOnce() -> Command,
    initialize: impl FnOnce(&Connection) -> Result<(), Failure>) -> Result<Arc<Connection>, Failure> {
    // One start at a time, so that two requests for a folder share the process.
    static STARTING: Mutex<()> = Mutex::new(());
    let _one = lock(&STARTING);
    if let Some(open) = pool(|pool| pool.open.get(folder).filter(|open| open.alive()).cloned()) {
        *lock(&open.used) = Instant::now();
        return Ok(open);
    }
    if pool(|pool| pool.stopped) { return Err("Ewer Browser is shutting down.".into()); }
    let connection = Connection::start(command())?;
    // Registered before initializing, so that a shutdown or a Stop can close it.
    pool(|pool| pool.open.insert(folder.to_owned(), Arc::clone(&connection)));
    if let Err(failure) = initialize(&connection) {
        discard(&connection);
        return Err(failure);
    }
    if pool(|pool| pool.stopped) {
        discard(&connection);
        return Err("Ewer Browser is shutting down.".into());
    }
    if !pool(|pool| std::mem::replace(&mut pool.reaping, true)) {
        thread::spawn(reap);
    }
    Ok(connection)
}

/// Close a connection and forget it.
pub fn discard(connection: &Arc<Connection>) {
    pool(|pool| pool.open.retain(|_, open| !Arc::ptr_eq(open, connection)));
    connection.close();
}

/// Close every connection that no turn is using, so that the next one reads settings again.
pub fn reset() {
    let idle: Vec<_> = pool(|pool| pool.open.values().cloned().collect());
    for connection in idle {
        // A running turn holds the lock.
        if connection.busy.try_lock().is_ok() { discard(&connection); }
    }
}

/// Close everything: the host is ending.
pub fn shutdown() {
    let open: Vec<_> = pool(|pool| {
        pool.stopped = true;
        pool.open.drain().map(|(_, connection)| connection).collect()
    });
    for connection in open { connection.close(); }
}

fn reap() {
    loop {
        thread::sleep(Duration::from_secs(30));
        let open: Vec<_> = pool(|pool| pool.open.values().cloned().collect());
        for connection in open {
            let idle = !connection.alive()
                || (lock(&connection.used).elapsed() > IDLE && connection.busy.try_lock().is_ok());
            if idle { discard(&connection); }
        }
    }
}
