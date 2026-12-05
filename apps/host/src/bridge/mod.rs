pub(crate) mod auth;
pub(crate) mod location;
pub(crate) mod wire;

use self::wire::Result;
use ewer_browser_engine::{engine::Engine, servo::ServoBackend};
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

/// Which browser engine the agents drive.
#[derive(Debug, PartialEq)]
enum Engines {
    Servo(PathBuf),
    Chrome(PathBuf),
}

/// `EWER_BROWSER_BACKEND` names the engine (`servo` or `chrome`). Without it Servo is used when
/// ewer-servo is installed, since it is the engine Ewer is built around, and Chrome otherwise.
fn pick_engine(wanted: Option<&str>, servo: Option<PathBuf>, chrome: Option<PathBuf>) -> Result<Engines> {
    let no_servo = "ewer-servo was not found. Build it with `npm run build:servo`, or set EWER_SERVO to its path.";
    let no_chrome = "Google Chrome was not found. Install it, or set EWER_BROWSER_CHROME to its path.";
    match wanted {
        Some("servo") => Ok(Engines::Servo(servo.ok_or(no_servo)?)),
        Some("chrome") => Ok(Engines::Chrome(chrome.ok_or(no_chrome)?)),
        Some(other) => Err(format!("EWER_BROWSER_BACKEND is {other}, but it must be servo or chrome.").into()),
        None => match (servo, chrome) {
            (Some(servo), _) => Ok(Engines::Servo(servo)),
            (None, Some(chrome)) => Ok(Engines::Chrome(chrome)),
            (None, None) => Err(format!("{no_servo} {no_chrome}").into()),
        },
    }
}

/// ewer-servo from `EWER_SERVO`, next to this program, or in a development build.
fn find_servo() -> Option<PathBuf> {
    let name = if cfg!(windows) { "ewer-servo.exe" } else { "ewer-servo" };
    let mut places = vec![env::var_os("EWER_SERVO").map(PathBuf::from)];
    places.push(env::current_exe().ok().and_then(|exe| exe.parent().map(|dir| dir.join(name))));
    if cfg!(debug_assertions) {
        places.push(Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../servo/target/release").join(name)));
    }
    places.into_iter().flatten().find(|path| path.is_file())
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
        let headless = env::var_os("EWER_BROWSER_HEADLESS").is_some();
        let wanted = env::var("EWER_BROWSER_BACKEND").ok();
        let engine = match pick_engine(wanted.as_deref(), find_servo(), find_chrome())? {
            Engines::Servo(exe) => Engine::with(ServoBackend::launch(&exe, headless, Some(&location::servo()))?)?,
            Engines::Chrome(chrome) => Engine::new(Browser::launch(&chrome, &location::chrome(), headless)?)?,
        };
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
            engine.shutdown();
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn servo_is_used_when_it_is_installed_and_chrome_when_it_is_not() {
        let (servo, chrome) = (Some(PathBuf::from("servo")), Some(PathBuf::from("chrome")));
        assert_eq!(pick_engine(None, servo.clone(), chrome.clone()).unwrap(), Engines::Servo("servo".into()));
        assert_eq!(pick_engine(None, None, chrome.clone()).unwrap(), Engines::Chrome("chrome".into()));
        assert_eq!(pick_engine(Some("chrome"), servo.clone(), chrome.clone()).unwrap(), Engines::Chrome("chrome".into()));
        assert!(pick_engine(Some("servo"), None, chrome).is_err(), "a named engine was swapped for another");
        assert!(pick_engine(Some("firefox"), servo, None).is_err());
        assert!(pick_engine(None, None, None).is_err());
    }
}
