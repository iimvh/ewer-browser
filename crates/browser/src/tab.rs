//! One tab under control: its protocol session, what is known about the current document,
//! and the waiting rules that let an action finish exactly when the page does.

use crate::{
    driver::{Driver, Signal},
    outline::{Layout, Line, Registry},
    scripts,
    snapshot::Previous,
};
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, MutexGuard,
    },
    thread,
    time::{Duration, Instant},
};

pub type Res<T> = Result<T, String>;

/// Below the host's 45 s deadline, so the agent hears why instead of timing out.
pub const COMMAND_LIMIT: Duration = Duration::from_secs(30);
pub const TOO_LARGE: &str = "This page is too large to read in time. Use screenshot to look at it.";
const STOPPED: &str = "Browser control stopped.";

pub fn check(aborted: &AtomicBool) -> Res<()> {
    if aborted.load(Ordering::SeqCst) {
        Err(STOPPED.into())
    } else {
        Ok(())
    }
}

pub fn sleep(ms: u64) {
    thread::sleep(Duration::from_millis(ms));
}

#[derive(Default)]
pub struct State {
    pub registry: Registry,
    pub layout: Layout,
    pub last: Option<Previous>,
    pub outline: Option<Cached>,
    /// Counts committed documents, so work that outlives its document can notice.
    pub committed: u64,
    pub pending: Option<Instant>,
    pub inflight: HashMap<String, Flight>,
    pub dialog: Option<Value>,
    pub running: bool,
    pub discarding: bool,
    pub kept: bool,
    pub notes: Vec<String>,
}

pub struct Cached {
    /// The `committed` count of the document it was read from.
    pub document: u64,
    pub stamp: f64,
    pub lines: Vec<Line>,
}

/// A fetch or XHR the page started and the engine has not reported finished.
pub struct Flight {
    pub started: Instant,
    /// When its response or last piece of body arrived.
    pub heard: Option<Instant>,
}

impl Flight {
    fn new() -> Flight {
        Flight { started: Instant::now(), heard: None }
    }

    /// Chrome reports a request finished only when the page reads its body. A fire-and-forget `fetch`
    /// never does, so a response that has gone quiet counts as done. A body still arriving, as in a
    /// stream, keeps the request busy until the longer limit.
    fn busy(&self, since: Instant) -> bool {
        self.started >= since
            && self.started.elapsed() < Duration::from_secs(5)
            && !self.heard.is_some_and(|heard| heard.elapsed() > Duration::from_millis(300))
    }
}

pub struct Tab {
    /// The engine's handle for the tab, which the agent sees.
    pub id: String,
    pub driver: Arc<dyn Driver>,
    pub state: Mutex<State>,
    aborted: Arc<AtomicBool>,
}

impl Tab {
    /// `aborted` is shared with `driver`, which refuses calls once it is set.
    pub fn new(id: &str, driver: Arc<dyn Driver>, aborted: Arc<AtomicBool>) -> Arc<Tab> {
        Arc::new(Tab { id: id.to_owned(), driver, state: Mutex::default(), aborted })
    }

    pub fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap()
    }

    pub fn abort(&self) {
        self.aborted.store(true, Ordering::SeqCst);
    }
    pub fn aborted(&self) -> bool {
        self.aborted.load(Ordering::SeqCst)
    }
    pub fn check(&self) -> Res<()> {
        check(&self.aborted)
    }

    /// Apply what the engine reported to what we know about the tab.
    pub fn signal(&self, signal: Signal) {
        let mut state = self.state();
        match signal {
            Signal::DialogOpened(dialog) => {
                state.dialog = Some(dialog);
                // A dialog that opens between actions belongs to the user.
                if state.running {
                    self.answer_dialog(&mut state);
                }
            }
            Signal::DialogClosed => state.dialog = None,
            Signal::Loading => state.pending = Some(Instant::now()),
            Signal::Stopped => state.pending = None,
            Signal::Committed => {
                state.pending = None;
                state.new_document();
            }
            Signal::RequestStarted(id) => {
                state.inflight.insert(id, Flight::new());
            }
            Signal::RequestHeard(id) => {
                if let Some(flight) = state.inflight.get_mut(&id) {
                    flight.heard = Some(Instant::now());
                }
            }
            Signal::RequestDone(id) => {
                state.inflight.remove(&id);
            }
        }
    }

    // A dialog freezes the page and every command sent to it, so the running action answers it.
    // OK on a confirm or prompt could pay, send or delete, so only an alert is accepted, and a
    // leave-page warning when the action is meant to discard the page.
    fn answer_dialog(&self, state: &mut State) {
        let dialog = state.dialog.clone().unwrap_or(Value::Null);
        let kind = dialog["type"].as_str().unwrap_or("");
        let text = dialog["message"].as_str().unwrap_or("");
        let accept = kind == "alert" || (kind == "beforeunload" && state.discarding);
        if kind == "beforeunload" && !accept {
            state.kept = true;
        }
        if !accept || kind == "alert" {
            let outcome = match kind {
                "alert" => "It was closed.",
                "confirm" => "It was answered Cancel. If the user wants to proceed, ask them to do this step themselves.",
                "prompt" => "It was dismissed. If it needs an answer, ask the user to do this step themselves.",
                _ => "The page stayed open because it has unsaved changes.",
            };
            let shown = if text.is_empty() {
                String::new()
            } else {
                format!(": {}", serde_json::to_string(&crate::outline::clean(text, 200)).unwrap_or_default())
            };
            state.notes.push(format!("The page opened a {kind} dialog{shown}. {outcome}"));
        }
        self.driver.answer_dialog(accept);
    }

    /// Call the JavaScript function `function` with JSON `args` in the page.
    pub fn evaluate(&self, function: &str, args: &[Value]) -> Res<Value> {
        self.check()?;
        self.driver.evaluate(function, args)
    }

    /// Wait for the first parsed document.
    pub fn ready(&self) -> Res<()> {
        let deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < deadline {
            match self.evaluate(scripts::READY, &[]) {
                Ok(Value::Bool(true)) => return Ok(()),
                Err(e) if self.aborted() => return Err(e),
                _ => {}
            }
            sleep(60);
        }
        Err("Page is still loading. Take another snapshot.".into())
    }

    /// Wait until the action's effects have landed: a navigation committed and parsed, and the
    /// work the page scheduled since `since` (timers, frames, messages, fetch, XHR) has run with
    /// the DOM no longer changing. The page counts that work itself, so a page with nothing
    /// left to do is done at once instead of after a fixed quiet period. A page still busy after
    /// 2.5 s on one document is reported as it stands.
    pub fn settle(&self, since: Instant) -> Res<()> {
        let hard_stop = Instant::now() + Duration::from_secs(12);
        while Instant::now() < hard_stop {
            self.check()?;
            let document = {
                // A navigation that has not committed within 8 s is reported rather than awaited.
                let mut state = self.state();
                if state.pending.is_some_and(|p| p.elapsed() > Duration::from_secs(8)) {
                    state.pending = None;
                }
                if state.pending.is_some() {
                    drop(state);
                    sleep(15);
                    continue;
                }
                state.committed
            };
            let limit = Duration::from_millis(2500).min(hard_stop.saturating_duration_since(Instant::now()));
            let idle = match self.driver.wait_idle(since.elapsed(), limit) {
                Ok(idle) => idle,
                // The document went away while the page waited, or cannot run scripts yet.
                Err(e) if self.aborted() => return Err(e),
                Err(_) => {
                    sleep(15);
                    continue;
                }
            };
            let (busy, pending, replaced) = {
                let state = self.state();
                let busy = state.inflight.values().any(|flight| flight.busy(since));
                (busy, state.pending.is_some(), state.committed != document)
            };
            if std::env::var_os("EWER_TRACE_SETTLE").is_some() {
                eprintln!("settle +{}ms idle={idle} busy={busy} pending={pending} replaced={replaced}", since.elapsed().as_millis());
            }
            if pending || replaced {
                continue;
            }
            if !idle && self.evaluate(scripts::READY, &[]) == Ok(Value::Bool(true)) {
                return Ok(());
            }
            if idle && !busy {
                return Ok(());
            }
            sleep(15);
        }
        Ok(())
    }
}

impl State {
    pub fn new_document(&mut self) {
        self.registry.nodes.clear();
        self.registry.names.clear();
        self.last = None;
        self.outline = None;
        self.layout = Layout::default();
        self.committed += 1;
    }
}
