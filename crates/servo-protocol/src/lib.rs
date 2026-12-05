//! Messages between the Ewer host and `ewer-servo`, the process that runs the Servo engine.
//!
//! The host writes one [`Envelope`] per line to the process's standard input. The process writes
//! one [`Output`] per line to its standard output: a [`Reply`] for each request, in any order, and
//! [`Event`]s as they happen. Only the process's main thread touches Servo, so nothing in a message
//! refers to engine state other than tab ids.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// A tab, numbered by `ewer-servo` from 1 and never reused within one process.
pub type TabId = u32;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Button {
    Left,
    Middle,
    Right,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MouseAction {
    Move,
    Down,
    Up,
}

/// Modifier keys held during an input event.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Modifiers {
    #[serde(default, skip_serializing_if = "is_false")]
    pub alt: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub ctrl: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub meta: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub shift: bool,
}

fn is_false(b: &bool) -> bool {
    !*b
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Request {
    /// Open a tab, blank when `url` is absent. Replies with `{"tab": TabId}`.
    Open { url: Option<String> },
    Close { tab: TabId },
    /// Make a tab the one shown in the window.
    Focus { tab: TabId },
    /// Start loading `url`. Replies once the load has started, not when it ends.
    Navigate { tab: TabId, url: String },
    /// Go back (`-1`) or forward (`1`) in the tab's history.
    History { tab: TabId, delta: i32 },
    Reload { tab: TabId },
    /// Replies with `{"url", "title", "loading", "back", "forward"}`.
    State { tab: TabId },
    /// Run `script` in the page and reply with its value as JSON.
    Evaluate { tab: TabId, script: String },
    /// A mouse event at viewport CSS pixels.
    Mouse {
        tab: TabId,
        action: MouseAction,
        x: f64,
        y: f64,
        #[serde(default = "left")]
        button: Button,
        #[serde(default)]
        modifiers: Modifiers,
    },
    Wheel { tab: TabId, x: f64, y: f64, dx: f64, dy: f64 },
    /// A key press and release. `key` is a DOM key value such as `Enter` or `a`.
    Key {
        tab: TabId,
        key: String,
        #[serde(default)]
        modifiers: Modifiers,
    },
    /// Type text into the focused element, as an input method would commit it.
    InsertText { tab: TabId, text: String },
    /// Replies with `{"jpeg": base64}` of the tab's viewport.
    Screenshot { tab: TabId },
    /// Answer the dialog the tab is showing.
    Dialog { tab: TabId, accept: bool, text: Option<String> },
    /// Put the window at `x`, `y` with the given size, in physical pixels inside its parent, and
    /// show it; a width or height of 0 hides it. Only for a window that was started inside
    /// another one with `--parent`.
    Place { x: i32, y: i32, width: u32, height: u32 },
    /// Close every tab and exit.
    Shutdown,
}

fn left() -> Button {
    Button::Left
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Envelope {
    pub id: u64,
    #[serde(flatten)]
    pub request: Request,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Reply {
    pub id: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ok: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl Reply {
    pub fn new(id: u64, result: Result<Value, String>) -> Reply {
        match result {
            Ok(v) => Reply { id, ok: Some(v), error: None },
            Err(e) => Reply { id, ok: None, error: Some(e) },
        }
    }

    pub fn into_result(self) -> Result<Value, String> {
        match (self.ok, self.error) {
            (_, Some(e)) => Err(e),
            (Some(v), None) => Ok(v),
            (None, None) => Ok(Value::Null),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DialogKind {
    Alert,
    Confirm,
    Prompt,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum Event {
    /// The process is ready for requests.
    Ready { version: String },
    /// The page in `opener` opened a tab of its own, for example through `target=_blank`.
    Opened { tab: TabId, opener: Option<TabId>, url: String },
    /// The user or the page closed a tab.
    Closed { tab: TabId },
    LoadStarted { tab: TabId },
    LoadComplete { tab: TabId, url: String, title: String },
    UrlChanged { tab: TabId, url: String },
    TitleChanged { tab: TabId, title: String },
    Dialog { tab: TabId, kind: DialogKind, message: String },
    /// The tab's dialog was answered.
    DialogClosed { tab: TabId },
    /// The tab's content process crashed.
    Crashed { tab: TabId, reason: String },
}

/// One line the process writes.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Output {
    Reply(Reply),
    Event(Event),
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn round<T: Serialize + for<'a> Deserialize<'a> + PartialEq + std::fmt::Debug>(value: T, text: &str) {
        assert_eq!(serde_json::to_string(&value).unwrap(), text);
        assert_eq!(serde_json::from_str::<T>(text).unwrap(), value);
    }

    #[test]
    fn requests_are_flat_lines() {
        round(
            Envelope { id: 7, request: Request::Navigate { tab: 2, url: "https://a.b/".into() } },
            r#"{"id":7,"type":"navigate","tab":2,"url":"https://a.b/"}"#,
        );
        round(Envelope { id: 1, request: Request::Shutdown }, r#"{"id":1,"type":"shutdown"}"#);
        round(
            Envelope { id: 2, request: Request::Place { x: 352, y: 84, width: 1088, height: 792 } },
            r#"{"id":2,"type":"place","x":352,"y":84,"width":1088,"height":792}"#,
        );
    }

    #[test]
    fn mouse_defaults_to_left_button_without_modifiers() {
        let e: Envelope = serde_json::from_str(r#"{"id":3,"type":"mouse","tab":1,"action":"down","x":4,"y":5}"#).unwrap();
        assert_eq!(
            e.request,
            Request::Mouse { tab: 1, action: MouseAction::Down, x: 4.0, y: 5.0, button: Button::Left, modifiers: Modifiers::default() }
        );
    }

    #[test]
    fn outputs_tell_replies_from_events() {
        let reply: Output = serde_json::from_str(r#"{"id":9,"ok":{"tab":1}}"#).unwrap();
        assert_eq!(reply, Output::Reply(Reply::new(9, Ok(json!({"tab":1})))));
        let failed: Output = serde_json::from_str(r#"{"id":9,"error":"gone"}"#).unwrap();
        assert_eq!(failed, Output::Reply(Reply::new(9, Err("gone".into()))));
        round(
            Output::Event(Event::LoadComplete { tab: 1, url: "u".into(), title: "t".into() }),
            r#"{"event":"load_complete","tab":1,"url":"u","title":"t"}"#,
        );
    }
}
