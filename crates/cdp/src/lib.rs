//! Chrome DevTools Protocol client.
//!
//! `Browser::launch` starts Chrome with a profile folder of its own and a debugging port that
//! Chrome picks, then speaks the protocol over one WebSocket. Commands for a tab carry its
//! session id (`flatten` mode), so one connection serves every tab.

mod ws;

use serde_json::{json, Map, Value};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc::{self, Receiver, RecvTimeoutError, Sender},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

pub use ws::Result;

/// A protocol event. `session` is empty for browser-level events.
#[derive(Clone, Debug)]
pub struct Event {
    pub session: String,
    pub method: String,
    pub params: Value,
}

type Pending = Arc<Mutex<HashMap<u64, Sender<std::result::Result<Value, String>>>>>;
type Listeners = Arc<Mutex<Vec<Sender<Event>>>>;

pub struct Browser {
    writer: Mutex<ws::Writer>,
    next: AtomicU64,
    pending: Pending,
    listeners: Listeners,
    child: Mutex<Option<Child>>,
    /// Closing this ends Chrome and everything it started.
    job: Mutex<Option<Job>>,
    /// Chrome has no window of ours, so nothing here can disturb a person.
    headless: bool,
}

impl Browser {
    /// Start Chrome on `profile` and connect to it. `headless` runs without a window.
    pub fn launch(chrome: &Path, profile: &Path, headless: bool) -> Result<Arc<Browser>> {
        fs::create_dir_all(profile)?;
        let marker = profile.join("DevToolsActivePort");
        let _ = fs::remove_file(&marker);
        let mut command = Command::new(chrome);
        command
            .arg(format!("--user-data-dir={}", profile.display()))
            .args(["--remote-debugging-port=0", "--remote-allow-origins=http://127.0.0.1"])
            .args(["--no-first-run", "--no-default-browser-check", "about:blank"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        if headless {
            command.arg("--headless=new");
        }
        let mut child = command.spawn().map_err(|e| format!("Cannot start Chrome at {}: {e}", chrome.display()))?;
        // Chrome must not outlive this program, however it ends.
        let job = bind_lifetime(&child);
        let (port, path) = match wait_for_port(&marker, &mut child) {
            Ok(found) => found,
            Err(e) => {
                let _ = child.kill();
                return Err(e);
            }
        };
        let browser = Self::connect_to(port, &path, headless)?;
        *browser.child.lock().unwrap() = Some(child);
        *browser.job.lock().unwrap() = job;
        Ok(browser)
    }

    /// Connect to a Chrome that is already listening on `port`.
    pub fn connect(port: u16) -> Result<Arc<Browser>> {
        let (path, _) = http_get(port, "/json/version")
            .and_then(|body| {
                let url = serde_json::from_str::<Value>(&body)?["webSocketDebuggerUrl"]
                    .as_str()
                    .ok_or("DevTools did not report a WebSocket address")?
                    .to_owned();
                let path = url.split_once(&format!(":{port}")).map(|(_, p)| p.to_owned()).ok_or("Unexpected DevTools address")?;
                Ok((path, ()))
            })?;
        Self::connect_to(port, &path, false)
    }

    fn connect_to(port: u16, path: &str, headless: bool) -> Result<Arc<Browser>> {
        let (mut reader, writer) = ws::connect(port, path)?;
        let pending: Pending = Arc::default();
        let listeners: Listeners = Arc::default();
        let browser = Arc::new(Browser {
            writer: Mutex::new(writer),
            next: AtomicU64::new(1),
            pending: Arc::clone(&pending),
            listeners: Arc::clone(&listeners),
            child: Mutex::new(None),
            job: Mutex::new(None),
            headless,
        });
        thread::spawn(move || {
            while let Ok(Some(text)) = reader.next() {
                let Ok(message) = serde_json::from_str::<Value>(&text) else { continue };
                if let Some(id) = message["id"].as_u64() {
                    let reply = match message.get("error") {
                        Some(error) => Err(error["message"].as_str().unwrap_or("DevTools error").to_owned()),
                        None => Ok(message["result"].clone()),
                    };
                    if let Some(waiting) = pending.lock().unwrap().remove(&id) {
                        let _ = waiting.send(reply);
                    }
                } else if let Some(method) = message["method"].as_str() {
                    let event = Event {
                        session: message["sessionId"].as_str().unwrap_or("").to_owned(),
                        method: method.to_owned(),
                        params: message["params"].clone(),
                    };
                    listeners.lock().unwrap().retain(|l| l.send(event.clone()).is_ok());
                }
            }
            // The connection ended. Wake every caller instead of leaving it to time out.
            for (_, waiting) in pending.lock().unwrap().drain() {
                let _ = waiting.send(Err("Chrome closed the connection.".to_owned()));
            }
        });
        Ok(browser)
    }

    /// Whether this program started Chrome without a window.
    pub fn headless(&self) -> bool {
        self.headless
    }

    /// Events from every session, in arrival order. Drop the receiver to unsubscribe.
    pub fn events(&self) -> Receiver<Event> {
        let (tx, rx) = mpsc::channel();
        self.listeners.lock().unwrap().push(tx);
        rx
    }

    /// Send a command and wait for its reply. `session` is empty for browser-level commands.
    pub fn call(&self, session: &str, method: &str, params: Value, limit: Duration) -> std::result::Result<Value, String> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        self.pending.lock().unwrap().insert(id, tx);
        let mut message = Map::new();
        message.insert("id".into(), json!(id));
        message.insert("method".into(), json!(method));
        message.insert("params".into(), params);
        if !session.is_empty() {
            message.insert("sessionId".into(), json!(session));
        }
        if let Err(e) = self.writer.lock().unwrap().send(&Value::Object(message).to_string()) {
            self.pending.lock().unwrap().remove(&id);
            return Err(format!("Chrome is not reachable: {e}"));
        }
        match rx.recv_timeout(limit) {
            Ok(reply) => reply,
            Err(RecvTimeoutError::Timeout) => {
                self.pending.lock().unwrap().remove(&id);
                Err(format!("{method} timed out"))
            }
            Err(RecvTimeoutError::Disconnected) => Err("Chrome closed the connection.".to_owned()),
        }
    }

    /// Attach to a page target and return its session id.
    pub fn attach(&self, target: &str) -> std::result::Result<String, String> {
        let reply = self.call("", "Target.attachToTarget", json!({"targetId":target,"flatten":true}), Duration::from_secs(10))?;
        reply["sessionId"].as_str().map(str::to_owned).ok_or_else(|| "Chrome returned no session".to_owned())
    }

    /// Ask Chrome to close, then make sure the process is gone.
    pub fn close(&self) {
        let _ = self.call("", "Browser.close", json!({}), Duration::from_secs(3));
        self.writer.lock().unwrap().shutdown();
        if let Some(mut child) = self.child.lock().unwrap().take() {
            let deadline = Instant::now() + Duration::from_secs(3);
            while Instant::now() < deadline {
                if matches!(child.try_wait(), Ok(Some(_))) {
                    return;
                }
                thread::sleep(Duration::from_millis(50));
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn wait_for_port(marker: &Path, child: &mut Child) -> Result<(u16, String)> {
    let deadline = Instant::now() + Duration::from_secs(20);
    while Instant::now() < deadline {
        if let Ok(Some(status)) = child.try_wait() {
            return Err(format!("Chrome exited at startup ({status}). Another Chrome may already use this profile.").into());
        }
        if let Ok(text) = fs::read_to_string(marker) {
            let mut lines = text.lines();
            if let (Some(port), Some(path)) = (lines.next().and_then(|p| p.trim().parse().ok()), lines.next()) {
                return Ok((port, path.trim().to_owned()));
            }
        }
        thread::sleep(Duration::from_millis(50));
    }
    Err("Chrome did not open a DevTools port in time.".into())
}

fn http_get(port: u16, path: &str) -> Result<String> {
    use std::io::{Read, Write};
    let mut stream = std::net::TcpStream::connect(("127.0.0.1", port))?;
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    write!(stream, "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n")?;
    let mut body = String::new();
    stream.read_to_string(&mut body)?;
    body.split_once("\r\n\r\n").map(|(_, b)| b.to_owned()).ok_or_else(|| "Malformed DevTools reply".into())
}

/// Find an installed Chrome. `EWER_BROWSER_CHROME` overrides the search.
pub fn find_chrome() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("EWER_BROWSER_CHROME") {
        return Some(PathBuf::from(path));
    }
    let mut candidates: Vec<PathBuf> = Vec::new();
    if cfg!(windows) {
        for var in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
            if let Some(root) = std::env::var_os(var) {
                candidates.push(Path::new(&root).join("Google/Chrome/Application/chrome.exe"));
            }
        }
    } else {
        for name in ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"] {
            candidates.extend(std::env::var_os("PATH").into_iter().flat_map(|p| std::env::split_paths(&p).map(|d| d.join(name)).collect::<Vec<_>>()));
        }
        candidates.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome".into());
    }
    candidates.into_iter().find(|p| p.is_file())
}

/// A Windows job that kills its processes when its last handle closes, which includes this
/// program being killed. Elsewhere there is nothing to hold. The second handle is the port on
/// which Windows reports each process that joins.
#[cfg(windows)]
pub struct Job(windows::Win32::Foundation::HANDLE, windows::Win32::Foundation::HANDLE);
#[cfg(windows)]
unsafe impl Send for Job {}
#[cfg(windows)]
impl Drop for Job {
    fn drop(&mut self) {
        // Closing the port ends the thread that waits on it.
        unsafe {
            let _ = windows::Win32::Foundation::CloseHandle(self.0);
            let _ = windows::Win32::Foundation::CloseHandle(self.1);
        }
    }
}

/// Windows runs a process without a window in front slowly after a few seconds (EcoQoS), and so
/// it ran Chrome's renderers: scripts took three times as long on a CPU with efficiency cores.
/// Chrome here does the user's browsing, so each of its processes is asked to run at full speed
/// as it joins the job. Chrome's own switches against backgrounding do not reach this.
#[cfg(windows)]
fn run_joining_processes_at_full_speed(port: windows::Win32::Foundation::HANDLE) {
    use windows::Win32::{
        Foundation::{CloseHandle, HANDLE},
        System::{
            Threading::{
                OpenProcess, ProcessPowerThrottling, SetProcessInformation, PROCESS_POWER_THROTTLING_CURRENT_VERSION,
                PROCESS_POWER_THROTTLING_EXECUTION_SPEED, PROCESS_POWER_THROTTLING_STATE, PROCESS_SET_INFORMATION,
            },
            IO::{GetQueuedCompletionStatus, OVERLAPPED},
        },
    };
    /// winnt.h: a process joined the job.
    const JOB_OBJECT_MSG_NEW_PROCESS: u32 = 6;
    struct Port(HANDLE);
    unsafe impl Send for Port {}
    let port = Port(port);
    std::thread::spawn(move || {
        let port = port;
        let state = PROCESS_POWER_THROTTLING_STATE {
            Version: PROCESS_POWER_THROTTLING_CURRENT_VERSION,
            ControlMask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED,
            StateMask: 0,
        };
        loop {
            let (mut message, mut key, mut detail) = (0u32, 0usize, std::ptr::null_mut::<OVERLAPPED>());
            // SAFETY: the port stays open until `Job` drops, and then this call fails and the loop ends.
            if unsafe { GetQueuedCompletionStatus(port.0, &mut message, &mut key, &mut detail, u32::MAX) }.is_err() {
                return;
            }
            if message != JOB_OBJECT_MSG_NEW_PROCESS {
                continue;
            }
            // For this message the "overlapped" pointer carries the process id.
            let pid = detail as usize as u32;
            // SAFETY: a handle opened here and closed below, and a correctly sized structure.
            unsafe {
                if let Ok(process) = OpenProcess(PROCESS_SET_INFORMATION, false, pid) {
                    let _ = SetProcessInformation(
                        process,
                        ProcessPowerThrottling,
                        std::ptr::from_ref(&state).cast(),
                        std::mem::size_of::<PROCESS_POWER_THROTTLING_STATE>() as u32,
                    );
                    let _ = CloseHandle(process);
                }
            }
        }
    });
}

#[cfg(not(windows))]
pub struct Job;

#[cfg(windows)]
fn bind_lifetime(child: &Child) -> Option<Job> {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::{
        Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE},
        System::{
            JobObjects::{
                AssignProcessToJobObject, CreateJobObjectW, JobObjectAssociateCompletionPortInformation,
                JobObjectExtendedLimitInformation, SetInformationJobObject, JOBOBJECT_ASSOCIATE_COMPLETION_PORT,
                JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
            },
            IO::CreateIoCompletionPort,
        },
    };
    unsafe {
        let job = CreateJobObjectW(None, None).ok()?;
        let Ok(port) = CreateIoCompletionPort(INVALID_HANDLE_VALUE, None, 0, 1) else {
            let _ = CloseHandle(job);
            return None;
        };
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let set = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const _,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        // Before the first process joins, so that it is reported too.
        let reports = JOBOBJECT_ASSOCIATE_COMPLETION_PORT { CompletionKey: std::ptr::null_mut(), CompletionPort: port };
        let reported = SetInformationJobObject(
            job,
            JobObjectAssociateCompletionPortInformation,
            &reports as *const _ as *const _,
            std::mem::size_of::<JOBOBJECT_ASSOCIATE_COMPLETION_PORT>() as u32,
        );
        if reported.is_ok() {
            run_joining_processes_at_full_speed(port);
        }
        let assigned = set.and_then(|()| AssignProcessToJobObject(job, HANDLE(child.as_raw_handle())));
        match assigned {
            Ok(()) => Some(Job(job, port)),
            Err(_) => {
                let _ = CloseHandle(job);
                let _ = CloseHandle(port);
                None
            }
        }
    }
}

#[cfg(not(windows))]
fn bind_lifetime(_: &Child) -> Option<Job> {
    None
}
