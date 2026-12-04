pub(crate) mod auth;
pub(crate) mod wire;

use self::wire::Result;
use ewer_browser_engine::engine::Engine;
use ewer_cdp::{find_chrome, Browser};
use ewer_kernel::{Component, Context, Scope};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    env,
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Arc, Mutex,
    },
    time::Duration,
};

/// The browser the agents drive, and the channel that carries events to the user interface.
///
/// Chrome starts the first time a tool needs it, so the application opens at once and a
/// chat that never touches the browser never starts one.
///
/// A front end that runs the browser itself can set `EWER_BROWSER_DELEGATE`. Tool calls then
/// go to it as `{id, session, name, args, turnId}` events, and its `{id, result}` messages
/// answer them. The protocol tests use this to check agents' calls without a browser.
pub struct Chrome {
    delegate: bool,
    serial: AtomicU64,
    waiting: Mutex<HashMap<u64, mpsc::Sender<Value>>>,
    engine: Mutex<Option<Arc<Engine>>>,
    ui: mpsc::Sender<Value>,
    events: Mutex<Option<mpsc::Receiver<Value>>>,
}

fn profile() -> PathBuf {
    auth::data_dir().unwrap_or_else(|| env::temp_dir().join("EwerBrowser")).join("profile")
}

impl Chrome {
    fn new() -> Chrome {
        let (ui, events) = mpsc::channel();
        Chrome {
            delegate: env::var_os("EWER_BROWSER_DELEGATE").is_some(),
            serial: AtomicU64::new(1),
            waiting: Mutex::default(),
            engine: Mutex::new(None),
            ui,
            events: Mutex::new(Some(events)),
        }
    }

    /// The running engine, starting Chrome with the app's own profile if this is the first use.
    fn engine(&self) -> Result<Arc<Engine>> {
        let mut slot = self.engine.lock().unwrap();
        if let Some(engine) = slot.as_ref() {
            return Ok(Arc::clone(engine));
        }
        let chrome = find_chrome().ok_or("Google Chrome was not found. Install it, or set EWER_BROWSER_CHROME to its path.")?;
        let headless = env::var_os("EWER_BROWSER_HEADLESS").is_some();
        let browser = Browser::launch(&chrome, &profile(), headless)?;
        let engine = Engine::new(browser)?;
        *slot = Some(Arc::clone(&engine));
        Ok(engine)
    }

    pub fn call(&self, session: &str, name: &str, args: &Value) -> Result<Value> {
        self.call_for_turn(session, None, name, args)
    }

    pub fn call_for_turn(&self, session: &str, turn_id: Option<&str>, name: &str, args: &Value) -> Result<Value> {
        if self.delegate {
            return self.delegated(session, turn_id, name, args);
        }
        // Ending a session must not start a browser just to find nothing to end.
        if name == "disconnect" && self.engine.lock().unwrap().is_none() {
            return Ok(json!({"content":[{"type":"text","text":"Disconnected"}]}));
        }
        // Without a browser there are no tabs, and asking must not open one.
        if name == "list_tabs" && self.engine.lock().unwrap().is_none() {
            return Ok(json!({"content":[{"type":"text","text":"{\"tabs\":[]}"}]}));
        }
        Ok(self.engine()?.call(session, name, args))
    }

    fn delegated(&self, session: &str, turn_id: Option<&str>, name: &str, args: &Value) -> Result<Value> {
        let id = self.serial.fetch_add(1, Ordering::Relaxed);
        let (send, receive) = mpsc::channel();
        self.waiting.lock().unwrap().insert(id, send);
        let mut message = json!({"id":id,"session":session,"name":name,"args":args});
        if let Some(turn_id) = turn_id {
            message["turnId"] = json!(turn_id);
        }
        self.notify(message);
        let result = receive
            .recv_timeout(Duration::from_secs(45))
            .map_err(|e| format!("The browser did not answer ({e}); inspect the tab before retrying").into());
        self.waiting.lock().unwrap().remove(&id);
        result
    }

    /// The front end's answer to a delegated call.
    pub fn deliver(&self, response: &Value) {
        let Some(id) = response["id"].as_u64() else { return };
        let value = response.get("result").filter(|v| v.is_object()).cloned().unwrap_or_else(|| tool_error("Invalid browser reply"));
        if let Some(target) = self.waiting.lock().unwrap().remove(&id) {
            let _ = target.send(value);
        }
    }

    /// Send an event to the user interface, such as a chat stream event.
    pub fn notify(&self, event: Value) {
        let _ = self.ui.send(event);
    }

    /// The events for the user interface. Only the first caller gets them.
    pub fn take_events(&self) -> Option<mpsc::Receiver<Value>> {
        self.events.lock().unwrap().take()
    }

    /// What a chat's agent should be told about its tabs, once a browser is running.
    pub fn chat_context(&self, chat: &str) -> Option<String> {
        self.engine.lock().unwrap().as_ref().map(|engine| engine.context(&format!("chat-{chat}")))
    }

    /// A finished chat leaves its tabs open and forgets them.
    pub fn end_chat(&self, chat: &str) {
        if let Some(engine) = self.engine.lock().unwrap().as_ref() {
            engine.end_session(&format!("chat-{chat}"), false);
        }
    }

    /// Close the browser. Called when the application exits.
    pub fn shutdown(&self) {
        if let Some(engine) = self.engine.lock().unwrap().take() {
            engine.browser().close();
        }
    }
}

pub fn tool_error(message: impl ToString) -> Value {
    json!({"isError":true,"content":[{"type":"text","text":message.to_string()}]})
}

pub struct ChromeComponent;
impl Component for ChromeComponent {
    fn name(&self) -> &'static str {
        "chrome"
    }
    fn provides(&self) -> &'static [&'static str] {
        &["browser"]
    }
    fn start(&mut self, _: &Context<'_>, scope: &mut Scope) -> std::result::Result<(), String> {
        scope.provide("browser", Chrome::new())
    }
}
