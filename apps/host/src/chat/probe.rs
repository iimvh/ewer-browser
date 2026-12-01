//! Check that a stdio MCP server starts and lists its tools. Nothing the server prints is
//! echoed except tool names: its output can repeat the secrets its definition passes in.
use crate::{
    agents,
    chat::{self, library::{Server, Transport}},
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::{self, BufRead, BufReader, Read, Write},
    process::{Child, ChildStderr, ChildStdin, ChildStdout, Command, Stdio},
    sync::{
        mpsc::{self, Receiver, RecvTimeoutError},
        Arc, Condvar, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

const SLOTS: usize = 4;
const MAX_WAITING: usize = 32;
const DEADLINE: Duration = Duration::from_secs(30);
const OUTPUT_LIMIT: u64 = 4 * 1024 * 1024;
const MAX_TOOLS: usize = 256;
const MAX_PAGES: u64 = 16;

#[derive(Default)]
struct State {
    stopped: bool,
    active: usize,
    waiting: usize,
    serial: u64,
    running: HashMap<u64, Arc<Tree>>,
}

/// Limits how many servers run at once and ends them all when the host shuts down.
#[derive(Default)]
pub struct Pool {
    state: Mutex<State>,
    freed: Condvar,
}

impl Pool {
    fn acquire(&self) -> Option<Slot<'_>> {
        let mut state = self.state.lock().unwrap();
        if state.waiting >= MAX_WAITING { return None; }
        state.waiting += 1;
        while !state.stopped && state.active >= SLOTS {
            state = self.freed.wait(state).unwrap();
        }
        state.waiting -= 1;
        if state.stopped { return None; }
        state.active += 1;
        state.serial += 1;
        Some(Slot { pool: self, id: state.serial })
    }

    pub fn shutdown(&self) {
        let mut state = self.state.lock().unwrap();
        state.stopped = true;
        for tree in state.running.values() { tree.kill(); }
        self.freed.notify_all();
    }
}

struct Slot<'a> {
    pool: &'a Pool,
    id: u64,
}

impl Slot<'_> {
    fn spawn(&self, command: &mut Command) -> Result<(ChildStdin, ChildStdout, ChildStderr), &'static str> {
        // Spawn under the lock, so a shutdown cannot miss a process that is just starting.
        let mut state = self.pool.state.lock().unwrap();
        if state.stopped { return Err("Ewer Browser is shutting down."); }
        let mut child = command.spawn().map_err(|_| "Cannot start the server.")?;
        let pipes = (child.stdin.take().unwrap(), child.stdout.take().unwrap(), child.stderr.take().unwrap());
        state.running.insert(self.id, Arc::new(Tree::new(child)));
        Ok(pipes)
    }

    /// Whether the command succeeded, once it has exited.
    fn status(&self) -> Option<bool> {
        let tree = self.pool.state.lock().unwrap().running.get(&self.id).cloned()?;
        let status = tree.child.lock().unwrap().try_wait().ok()??;
        Some(status.success())
    }
}

/// Run a short command to its end, giving what it printed to standard output. The pool ends
/// it if it takes too long or the host shuts down.
pub fn output(pool: &Pool, command: &mut Command, limit: Duration) -> Result<(bool, String), &'static str> {
    let slot = pool.acquire().ok_or("Cannot run the command right now. Try again shortly.")?;
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    agents::detach(command);
    let deadline = Instant::now() + limit;
    let (input, output, mut errors) = slot.spawn(command)?;
    drop(input);
    thread::spawn(move || io::copy(&mut errors, &mut io::sink()));
    let (send, chunks) = mpsc::sync_channel::<Vec<u8>>(16);
    thread::spawn(move || {
        let mut output = output.take(OUTPUT_LIMIT);
        let mut chunk = [0; 4096];
        while let Ok(count @ 1..) = output.read(&mut chunk) {
            if send.send(chunk[..count].to_vec()).is_err() { break; }
        }
    });
    let mut bytes = Vec::new();
    // Read until the command has exited and its output is quiet: a process it left behind
    // may hold the pipe open.
    let mut status = None;
    loop {
        match chunks.recv_timeout(Duration::from_millis(100)) {
            Ok(chunk) => bytes.extend(chunk),
            Err(RecvTimeoutError::Timeout) if status.is_some() => break,
            Err(RecvTimeoutError::Timeout) => status = slot.status(),
            Err(RecvTimeoutError::Disconnected) => {
                while status.is_none() && Instant::now() < deadline {
                    status = slot.status();
                    thread::sleep(Duration::from_millis(20));
                }
                break;
            }
        }
        if Instant::now() >= deadline { break; }
    }
    match status {
        Some(success) => Ok((success, String::from_utf8_lossy(&bytes).into_owned())),
        None => Err("The command did not finish in time."),
    }
}

impl Drop for Slot<'_> {
    fn drop(&mut self) {
        let tree = self.pool.state.lock().unwrap().running.remove(&self.id);
        if let Some(tree) = tree { tree.kill(); }
        self.pool.state.lock().unwrap().active -= 1;
        self.pool.freed.notify_one();
    }
}

/// A server and everything it starts. The job also covers children whose parent has exited,
/// and Windows ends it if the host itself is killed.
struct Tree {
    child: Mutex<Child>,
    #[cfg(windows)]
    job: Option<job::Job>,
}

impl Tree {
    fn new(child: Child) -> Self {
        Self {
            #[cfg(windows)]
            job: job::Job::holding(&child),
            child: Mutex::new(child),
        }
    }

    fn kill(&self) {
        let mut child = self.child.lock().unwrap();
        // Also reaches a child started before the process joined the job.
        agents::kill_tree(&mut child);
        // What outlived its parent stays in the group.
        #[cfg(unix)]
        agents::kill_group(child.id());
        #[cfg(windows)]
        if let Some(job) = &self.job { job.terminate(); }
        let _ = child.wait();
    }
}

#[cfg(windows)]
mod job {
    use std::{
        ffi::c_void,
        os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
        process::Child,
    };

    #[repr(C)]
    #[derive(Default)]
    struct BasicLimits {
        process_time: i64,
        job_time: i64,
        flags: u32,
        minimum_working_set: usize,
        maximum_working_set: usize,
        active_processes: u32,
        affinity: usize,
        priority: u32,
        scheduling: u32,
    }

    #[repr(C)]
    #[derive(Default)]
    struct ExtendedLimits {
        basic: BasicLimits,
        io: [u64; 6],
        process_memory: usize,
        job_memory: usize,
        peak_process_memory: usize,
        peak_job_memory: usize,
    }

    const EXTENDED_LIMITS: i32 = 9;
    const KILL_ON_CLOSE: u32 = 0x2000;

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(attributes: *const c_void, name: *const u16) -> *mut c_void;
        fn SetInformationJobObject(job: *mut c_void, class: i32, information: *const c_void, length: u32) -> i32;
        fn AssignProcessToJobObject(job: *mut c_void, process: *mut c_void) -> i32;
        fn TerminateJobObject(job: *mut c_void, code: u32) -> i32;
    }

    pub struct Job(OwnedHandle);

    impl Job {
        pub fn holding(child: &Child) -> Option<Self> {
            // SAFETY: the new handle is checked and then owned, the structure matches
            // JOBOBJECT_EXTENDED_LIMIT_INFORMATION, and the child handle stays open.
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() { return None; }
                let job = Self(OwnedHandle::from_raw_handle(handle));
                let mut limits = ExtendedLimits::default();
                limits.basic.flags = KILL_ON_CLOSE;
                let set = SetInformationJobObject(handle, EXTENDED_LIMITS,
                    (&limits as *const ExtendedLimits).cast(), std::mem::size_of::<ExtendedLimits>() as u32);
                (set != 0 && AssignProcessToJobObject(handle, child.as_raw_handle()) != 0).then_some(job)
            }
        }

        pub fn terminate(&self) {
            // SAFETY: the handle is owned by this value.
            unsafe { TerminateJobObject(self.0.as_raw_handle(), 1) };
        }
    }
}

pub fn check(server: &Server, pool: &Pool) -> Value {
    if server.transport != Transport::Stdio {
        return server.probe_result("unchecked", Vec::new(), "Checked by the agent when it runs.");
    }
    let result = match pool.acquire() {
        Some(slot) => list_tools(server, &slot),
        None => Err("Cannot check the server right now. Try again shortly."),
    };
    match result {
        Ok(tools) => server.probe_result("connected", tools, ""),
        Err(message) => server.probe_result("failed", Vec::new(), message),
    }
}

fn list_tools(server: &Server, slot: &Slot<'_>) -> Result<Vec<String>, &'static str> {
    let directory = &server.directory;
    if server.scope == "global" {
        let _ = fs::create_dir_all(chat::workspace());
    }
    let program = server.launch["command"].as_str().unwrap_or("");
    // A path is relative to the server's directory. A bare name is searched on PATH.
    let program = if program.contains(['/', '\\']) {
        directory.join(program).to_string_lossy().into_owned()
    } else {
        program.to_owned()
    };
    let program = agents::locate(&program)
        .and_then(|path| std::path::absolute(path).ok())
        .ok_or("The command was not found.")?;
    let mut command = Command::new(program);
    command.args(server.args()).current_dir(directory).env_remove("EWER_BROWSER_TOKEN")
        .envs(server.environment("env"))
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    agents::detach(&mut command);
    let deadline = Instant::now() + DEADLINE;
    let (mut input, output, mut errors) = slot.spawn(&mut command)?;
    // Written on another thread: a server that does not read must not outlast the deadline.
    let (requests, queued) = mpsc::channel::<Value>();
    thread::spawn(move || {
        for message in queued {
            if writeln!(input, "{message}").and_then(|()| input.flush()).is_err() { break; }
        }
    });
    thread::spawn(move || io::copy(&mut errors, &mut io::sink()));
    let (send, lines) = mpsc::sync_channel(64);
    thread::spawn(move || {
        let mut output = BufReader::new(output.take(OUTPUT_LIMIT));
        loop {
            let mut line = Vec::new();
            match output.read_until(b'\n', &mut line) {
                Ok(0) | Err(_) => break,
                Ok(_) if send.send(line).is_err() => break,
                Ok(_) => {}
            }
        }
    });
    // A server that has already exited fails the read below with a clearer message.
    let write = |message: Value| {
        let _ = requests.send(message);
    };
    write(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18",
        "capabilities":{},"clientInfo":{"name":"ewer-browser","version":env!("CARGO_PKG_VERSION")}}}));
    response(&lines, 1, deadline)?;
    write(json!({"jsonrpc":"2.0","method":"notifications/initialized"}));
    let mut tools = Vec::new();
    let mut params = json!({});
    for id in 2..2 + MAX_PAGES {
        write(json!({"jsonrpc":"2.0","id":id,"method":"tools/list","params":params}));
        let result = response(&lines, id, deadline)?;
        let listed = result["tools"].as_array().ok_or("The server returned an invalid tool list.")?;
        tools.extend(listed.iter().filter_map(|tool| tool["name"].as_str())
            .take(MAX_TOOLS - tools.len())
            .map(|name| agents::clip(&server.secrets.redact(name), 128)));
        let Some(cursor) = result["nextCursor"].as_str().filter(|_| tools.len() < MAX_TOOLS) else { break };
        params = json!({"cursor":cursor});
    }
    Ok(tools)
}

fn response(lines: &Receiver<Vec<u8>>, id: u64, deadline: Instant) -> Result<Value, &'static str> {
    const LATE: &str = "The server did not answer within 30 seconds.";
    loop {
        // Checked first, because a flood of output would otherwise never time out.
        let left = deadline.checked_duration_since(Instant::now()).ok_or(LATE)?;
        let line = lines.recv_timeout(left).map_err(|error| match error {
            RecvTimeoutError::Timeout => LATE,
            RecvTimeoutError::Disconnected => "The server stopped or sent too much output before it answered.",
        })?;
        let Ok(mut message) = serde_json::from_slice::<Value>(&line) else { continue };
        if message["id"] != id || message.get("method").is_some() { continue; }
        if message.get("error").is_some() { return Err("The server returned an error."); }
        if !message["result"].is_object() { return Err("The server returned an invalid response."); }
        return Ok(message["result"].take());
    }
}
