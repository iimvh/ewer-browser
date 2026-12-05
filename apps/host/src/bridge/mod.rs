pub(crate) mod auth;
pub(crate) mod location;
pub(crate) mod tabs;
pub(crate) mod wire;

use self::wire::Result;
use ewer_browser_engine::{engine::Engine, servo::ServoBackend};
use ewer_cdp::{find_chrome, Browser};
use ewer_kernel::{Component, Context, Scope};
use ewer_servo_protocol::Request;
use tabs::Tabs;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    env,
    path::PathBuf,
    sync::{
        atomic::{AtomicIsize, AtomicU64, Ordering},
        mpsc, Arc, Mutex, Weak,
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
    /// The tabs of the browser, for the window to draw.
    tabs: Arc<Mutex<Tabs>>,
    servo: Mutex<Option<Arc<ServoBackend>>>,
    /// The window handle Servo's window is placed inside, once the application window exists.
    parent: AtomicIsize,
    /// Whether the browser is drawn inside the application window.
    embeds: bool,
    /// What the user does in the window, done one at a time off the drawing thread.
    actions: Mutex<Option<mpsc::Sender<Value>>>,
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
        let delegate = env::var_os("EWER_BROWSER_DELEGATE").is_some();
        let wanted = env::var("EWER_BROWSER_BACKEND").ok();
        let windowed = env::var_os("EWER_BROWSER_HEADLESS").is_none();
        let embeds = !delegate
            && windowed
            && cfg!(windows)
            && matches!(pick_engine(wanted.as_deref(), find_servo(), find_chrome()), Ok(Engines::Servo(_)));
        Chrome {
            delegate,
            tabs: Arc::default(),
            servo: Mutex::new(None),
            parent: AtomicIsize::new(0),
            embeds,
            actions: Mutex::new(None),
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
            Engines::Servo(exe) => {
                let profile = location::servo();
                let parent = self.parent.load(Ordering::SeqCst);
                let backend = if self.embeds && parent != 0 {
                    ServoBackend::embed(&exe, parent, Some(&profile))?
                } else {
                    ServoBackend::launch(&exe, headless, Some(&profile))?
                };
                let (tabs, ui) = (Arc::clone(&self.tabs), self.ui.clone());
                backend.watch(move |event| {
                    let mut tabs = tabs.lock().unwrap();
                    if tabs.apply(event) {
                        let _ = ui.send(tabs.json(None));
                    }
                });
                *self.servo.lock().unwrap() = Some(Arc::clone(&backend));
                Engine::with(backend)?
            }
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
        self.servo.lock().unwrap().take();
        if let Some(engine) = self.engine.lock().unwrap().take() {
            engine.shutdown();
        }
    }
}

impl Chrome {
    /// Whether the browser is drawn inside the application window, which then needs room for it.
    pub fn embeds(&self) -> bool {
        self.embeds
    }

    /// The application window the browser is placed inside.
    pub fn set_window(&self, handle: isize) {
        self.parent.store(handle, Ordering::SeqCst);
    }

    /// Something the user did in the window: `new_tab`, `focus`, `close`, `navigate`, `history`,
    /// `reload` or `place`. They are done in order on a thread of their own, and a run of
    /// `place` messages is reduced to the last one.
    pub fn act(self: &Arc<Self>, message: Value) {
        let mut slot = self.actions.lock().unwrap();
        let sender = slot.get_or_insert_with(|| {
            let (send, receive) = mpsc::channel::<Value>();
            let chrome: Weak<Chrome> = Arc::downgrade(self);
            std::thread::spawn(move || {
                while let Ok(first) = receive.recv() {
                    let mut batch = vec![first];
                    while let Ok(next) = receive.try_recv() {
                        let both_place = batch.last().is_some_and(|last| last["action"] == "place" && next["action"] == "place");
                        if both_place {
                            batch.pop();
                        }
                        batch.push(next);
                    }
                    let Some(chrome) = chrome.upgrade() else { return };
                    for message in batch {
                        if let Err(e) = chrome.run_action(&message) {
                            let tabs = chrome.tabs.lock().unwrap();
                            let _ = chrome.ui.send(tabs.json(Some(&e.to_string())));
                        }
                    }
                }
            });
            send
        });
        let _ = sender.send(message);
    }

    fn run_action(&self, message: &Value) -> Result<()> {
        let action = message["action"].as_str().unwrap_or("");
        let number = |key: &str| message[key].as_i64();
        let tab = || number("tab").and_then(|t| u32::try_from(t).ok()).ok_or("The action names no tab.");
        // Only a browser the user can see needs the window's own actions.
        if action == "place" && self.servo.lock().unwrap().is_none() {
            return Ok(());
        }
        self.engine()?;
        let servo = self.servo.lock().unwrap().clone().ok_or("This browser has no window of its own.")?;
        match action {
            "new_tab" => {
                let url = message["url"].as_str().filter(|u| !u.trim().is_empty()).map(tabs::address);
                servo.command(Request::Open { url })?;
            }
            "focus" => {
                let tab = tab()?;
                servo.command(Request::Focus { tab })?;
                let mut tabs = self.tabs.lock().unwrap();
                tabs.show(u64::from(tab));
                let _ = self.ui.send(tabs.json(None));
            }
            "close" => {
                servo.command(Request::Close { tab: tab()? })?;
            }
            "navigate" => {
                let url = tabs::address(message["url"].as_str().unwrap_or(""));
                servo.command(Request::Navigate { tab: tab()?, url })?;
            }
            "history" => {
                let delta = number("delta").unwrap_or(0).clamp(-1, 1) as i32;
                servo.command(Request::History { tab: tab()?, delta })?;
            }
            "reload" => {
                servo.command(Request::Reload { tab: tab()? })?;
            }
            "place" => {
                let at = |key: &str| number(key).unwrap_or(0);
                servo.command(Request::Place {
                    x: at("x") as i32,
                    y: at("y") as i32,
                    width: at("width").max(0) as u32,
                    height: at("height").max(0) as u32,
                })?;
            }
            other => return Err(format!("Unknown browser action {other}.").into()),
        }
        Ok(())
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
