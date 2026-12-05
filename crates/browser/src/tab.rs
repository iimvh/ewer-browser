//! One tab under control: its protocol session, what is known about the current document,
//! and the waiting rules that let an action finish exactly when the page does.

use crate::{
    outline::{Layout, Line, Registry},
    scripts,
    snapshot::Previous,
};
use ewer_cdp::{Browser, Event};
use serde_json::{json, Value};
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
const COMMAND_LIMIT: Duration = Duration::from_secs(30);
pub const TOO_LARGE: &str = "This page is too large to read in time. Use screenshot to look at it.";
const STOPPED: &str = "Browser control stopped.";

pub fn sleep(ms: u64) {
    thread::sleep(Duration::from_millis(ms));
}

#[derive(Default)]
pub struct State {
    pub registry: Registry,
    pub layout: Layout,
    /// Execution context of the isolated world for the current document.
    pub world: Option<i64>,
    pub last: Option<Previous>,
    pub outline: Option<Cached>,
    /// Counts committed documents, so work that outlives its document can notice.
    pub committed: u64,
    pub pending: Option<Instant>,
    pub inflight: HashMap<String, Flight>,
    pub main_frame: String,
    pub dialog: Option<Value>,
    pub running: bool,
    pub discarding: bool,
    pub kept: bool,
    pub notes: Vec<String>,
}

pub struct Cached {
    pub world: Option<i64>,
    pub stamp: f64,
    pub lines: Vec<Line>,
}

/// A fetch or XHR the page started and Chrome has not reported finished.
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
    pub cdp: Arc<Browser>,
    pub target: String,
    pub session: String,
    pub state: Mutex<State>,
    aborted: AtomicBool,
}

impl Tab {
    /// Attach to `target` and switch on the domains the waiting rules rely on.
    pub fn attach(cdp: &Arc<Browser>, target: &str) -> Res<Arc<Tab>> {
        let session = cdp.attach(target)?;
        let tab = Arc::new(Tab {
            cdp: Arc::clone(cdp),
            target: target.to_owned(),
            session,
            state: Mutex::default(),
            aborted: AtomicBool::new(false),
        });
        let setup = || -> Res<()> {
            tab.command("Emulation.setFocusEmulationEnabled", json!({"enabled":true}))?;
            tab.command("Page.enable", json!({}))?;
            tab.command("Network.enable", json!({"maxPostDataSize":0}))?;
            let tree = tab.command("Page.getFrameTree", json!({}))?;
            tab.state().main_frame = tree["frameTree"]["frame"]["id"].as_str().unwrap_or("").to_owned();
            Ok(())
        };
        setup().map_err(|e| {
            let _ = cdp.call("", "Target.detachFromTarget", json!({"sessionId":tab.session}), Duration::from_secs(2));
            e
        })?;
        Ok(tab)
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
        if self.aborted() {
            Err(STOPPED.into())
        } else {
            Ok(())
        }
    }

    pub fn command(&self, method: &str, params: Value) -> Res<Value> {
        self.check()?;
        self.cdp.call(&self.session, method, params, COMMAND_LIMIT).map_err(|e| {
            if !e.ends_with("timed out") {
                return e;
            }
            match method {
                "Accessibility.getFullAXTree" | "DOMSnapshot.captureSnapshot" => TOO_LARGE.to_owned(),
                "Page.navigate" => "The website did not respond in time.".to_owned(),
                _ => "Chrome did not answer. The page may be busy or showing a dialog.".to_owned(),
            }
        })
    }

    /// Apply a protocol event for this tab to what we know about it.
    pub fn on_event(self: &Arc<Self>, event: &Event) {
        let params = &event.params;
        let mut state = self.state();
        let main = params["frameId"].as_str() == Some(state.main_frame.as_str());
        match event.method.as_str() {
            "Page.javascriptDialogOpening" => {
                state.dialog = Some(params.clone());
                // A dialog that opens between actions belongs to the user.
                if state.running {
                    self.answer_dialog(&mut state);
                }
            }
            "Page.javascriptDialogClosed" => state.dialog = None,
            "Page.frameRequestedNavigation" => {
                if main && params["disposition"] == "currentTab" {
                    state.pending = Some(Instant::now());
                }
            }
            "Page.frameStartedLoading" => {
                if main {
                    state.pending = Some(Instant::now());
                }
            }
            "Page.frameStoppedLoading" => {
                if main {
                    state.pending = None;
                }
            }
            "Page.frameNavigated" => {
                if params["frame"]["parentId"].is_null() {
                    state.main_frame = params["frame"]["id"].as_str().unwrap_or("").to_owned();
                    state.pending = None;
                    state.new_document();
                }
            }
            "Network.requestWillBeSent" => {
                if matches!(params["type"].as_str(), Some("XHR" | "Fetch" | "Document")) {
                    state.inflight.insert(params["requestId"].as_str().unwrap_or("").to_owned(), Flight::new());
                }
            }
            "Network.responseReceived" | "Network.dataReceived" => {
                if let Some(flight) = state.inflight.get_mut(params["requestId"].as_str().unwrap_or("")) {
                    flight.heard = Some(Instant::now());
                }
            }
            "Network.loadingFinished" | "Network.loadingFailed" => {
                state.inflight.remove(params["requestId"].as_str().unwrap_or(""));
            }
            _ => {}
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
        // Not through `command`: the dialog must be answered even while control is stopping.
        let (cdp, session) = (Arc::clone(&self.cdp), self.session.clone());
        thread::spawn(move || {
            let _ = cdp.call(&session, "Page.handleJavaScriptDialog", json!({"accept":accept}), Duration::from_secs(5));
        });
    }

    /// Run `expression` in the tab's isolated world.
    fn eval_in(&self, context: i64, expression: &str) -> Res<Value> {
        let reply = self.command(
            "Runtime.evaluate",
            json!({"contextId":context,"expression":expression,"returnByValue":true,"awaitPromise":true}),
        )?;
        unpack(&reply)
    }

    /// One isolated world per document: the overlay and mutation observer live in it, and
    /// page scripts cannot see or tamper with it.
    pub fn world(&self) -> Res<i64> {
        if let Some(world) = self.state().world {
            return Ok(world);
        }
        let version = self.state().committed;
        let tree = self.command("Page.getFrameTree", json!({}))?;
        let created = self.command(
            "Page.createIsolatedWorld",
            json!({"frameId":tree["frameTree"]["frame"]["id"],"worldName":"Ewer Browser"}),
        )?;
        let context = created["executionContextId"].as_i64().ok_or("Chrome returned no execution context")?;
        let mut state = self.state();
        if state.committed == version {
            state.world = Some(context);
        }
        Ok(context)
    }

    /// Call the JavaScript function `function` with JSON `args` in the isolated world.
    pub fn evaluate(&self, function: &str, args: &[Value]) -> Res<Value> {
        let arguments: Vec<String> = args.iter().map(Value::to_string).collect();
        let expression = format!("({function})({})", arguments.join(","));
        for attempt in 0.. {
            let context = self.world()?;
            match self.eval_in(context, &expression) {
                Ok(value) => return Ok(value),
                // The document was replaced since the world was created.
                Err(e) if attempt < 3 && e.to_lowercase().contains("context") => {
                    let mut state = self.state();
                    if state.world == Some(context) {
                        state.world = None;
                    }
                    drop(state);
                    sleep(50);
                }
                Err(e) => return Err(e),
            }
        }
        unreachable!()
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

    /// Wait until the page stops changing: navigation committed and parsed, no new fetch or XHR
    /// in flight, and no DOM mutation for a short quiet period.
    pub fn settle(&self, since: Instant) -> Res<()> {
        let hard_stop = Instant::now() + Duration::from_secs(12);
        let mut quiet_stop = Instant::now() + Duration::from_millis(2500);
        let mut seen = self.state().committed;
        sleep(40);
        while Instant::now() < hard_stop {
            self.check()?;
            {
                // A navigation that has not committed within 8 s is reported rather than awaited.
                let mut state = self.state();
                if state.pending.is_some_and(|p| p.elapsed() > Duration::from_secs(8)) {
                    state.pending = None;
                }
                if state.pending.is_some() {
                    drop(state);
                    sleep(50);
                    continue;
                }
                if state.committed != seen {
                    seen = state.committed;
                    quiet_stop = Instant::now() + Duration::from_millis(2500);
                }
            }
            let Ok(page) = self.evaluate(scripts::LOAD_STATE, &[]) else {
                sleep(60);
                continue;
            };
            let ready = page["ready"].as_bool().unwrap_or(false);
            let age = page["age"].as_f64().unwrap_or(-1.0);
            if age < 0.0 {
                let _ = self.evaluate(scripts::MUTATION_AGE, &[]);
            }
            let (busy, pending) = {
                let state = self.state();
                let busy = state.inflight.values().any(|flight| flight.busy(since));
                (busy, state.pending.is_some())
            };
            if std::env::var_os("EWER_TRACE_SETTLE").is_some() {
                eprintln!("settle +{}ms ready={ready} age={age:.0} busy={busy} pending={pending} inflight={}", since.elapsed().as_millis(), self.state().inflight.len());
            }
            if ready && age >= 180.0 && !busy && !pending {
                return Ok(());
            }
            if ready && Instant::now() > quiet_stop {
                return Ok(());
            }
            sleep(60);
        }
        Ok(())
    }
}

impl State {
    pub fn new_document(&mut self) {
        self.world = None;
        self.registry.nodes.clear();
        self.registry.names.clear();
        self.last = None;
        self.outline = None;
        self.layout = Layout::default();
        self.committed += 1;
    }
}

pub fn unpack(reply: &Value) -> Res<Value> {
    if let Some(details) = reply.get("exceptionDetails") {
        let description = details["exception"]["description"].as_str().and_then(|d| d.lines().next());
        return Err(description.or(details["text"].as_str()).unwrap_or("Script error").to_owned());
    }
    Ok(reply["result"]["value"].clone())
}
