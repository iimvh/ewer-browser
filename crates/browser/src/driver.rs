//! The seam between the tools and an engine. Everything above it (waiting rules, outlines, reports)
//! is the same for Chrome and Servo; everything below it speaks one engine's protocol.

use crate::{keys::Key, outline::Layout, tab::{Res, Tab}};
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum MouseKind {
    Move,
    Press,
    Release,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Button {
    Left,
    Right,
}

/// One mouse event at a point in CSS pixels of the viewport.
pub struct Mouse {
    pub kind: MouseKind,
    pub x: f64,
    pub y: f64,
    pub button: Button,
    /// 1 for a click, 2 for the second click of a double click.
    pub count: u32,
    /// Alt 1, Control 2, Meta 4, Shift 8, as in `keys`.
    pub modifiers: u32,
}

/// What an engine reports about a tab, in the terms the waiting rules use.
pub enum Signal {
    /// `{"type": "alert" | "confirm" | "prompt" | "beforeunload", "message": ...}`.
    DialogOpened(Value),
    DialogClosed,
    /// The main frame started loading or was asked to navigate.
    Loading,
    /// The main frame stopped loading.
    Stopped,
    /// A new document replaced the old one.
    Committed,
    RequestStarted(String),
    /// A response or a piece of its body arrived.
    RequestHeard(String),
    RequestDone(String),
}

/// One tab's engine. Calls block until the engine answers; a stopped tab refuses them.
pub trait Driver: Send + Sync {
    /// Call the JavaScript function `function` with JSON `args` and return its JSON result.
    fn evaluate(&self, function: &str, args: &[Value]) -> Res<Value>;
    /// Run a cosmetic expression, such as the control frame, if the page can take it now.
    fn decorate(&self, expression: &str);
    /// Wait in the page, with `page_work.js`, until the work it scheduled since `elapsed` ago has
    /// run and its DOM stopped changing. `Ok(false)` when `limit` passed first.
    fn wait_idle(&self, elapsed: Duration, limit: Duration) -> Res<bool>;
    /// A handle to the element `node` (an outline uid without its `e`) for `call_on`.
    fn resolve(&self, node: i64) -> Res<String>;
    /// Call `function` with `this` bound to the element behind `handle`.
    fn call_on(&self, handle: &str, function: &str, args: &[Value]) -> Res<Value>;
    fn release(&self, handle: &str);
    fn scroll_into_view(&self, node: i64) -> Res<()>;
    fn focus(&self, node: i64) -> Res<()>;
    fn mouse(&self, event: &Mouse) -> Res<()>;
    fn key(&self, key: &Key) -> Res<()>;
    fn insert_text(&self, text: &str) -> Res<()>;
    /// The page's accessibility nodes in Chrome's AX shape, with the layout facts the outline uses.
    fn page_model(&self) -> Res<(Vec<Value>, Layout)>;
    /// Wait until the tab holds a committed web page.
    fn committed(&self) -> Res<()>;
    /// Load `url` and return once the new document has committed.
    fn navigate(&self, url: &str) -> Res<()>;
    /// `direction` is "back" or "forward".
    fn history(&self, direction: &str) -> Res<()>;
    /// The viewport as base64 JPEG.
    fn screenshot(&self) -> Res<String>;
    /// Run `open`, which should make the page ask for a file, and give it `path`. Returns when the
    /// file was set.
    fn upload(&self, path: &str, open: &mut dyn FnMut() -> Res<()>) -> Res<Instant>;
    /// Answer the open dialog without waiting, even while the tab is stopping.
    fn answer_dialog(&self, accept: bool);
}

pub struct TabInfo {
    pub title: String,
    pub url: String,
}

/// Tab changes the engine did not ask for.
pub enum Notice {
    Gone(String),
    /// A page opened a tab, as a link with target=_blank does.
    Created { id: String, opener: String, url: String },
}

pub type Sink = Box<dyn Fn(Notice) + Send + Sync>;

/// A browser: where tabs come from and go.
pub trait Backend: Send + Sync {
    /// Start delivering notices. Called once, by the engine.
    fn listen(self: Arc<Self>, sink: Sink) -> Res<()>;
    /// A new blank tab under control.
    fn open(&self) -> Res<Arc<Tab>>;
    /// Take control of a tab a page opened.
    fn adopt(&self, id: &str) -> Res<Arc<Tab>>;
    /// Title and URL of every tab, by id.
    fn describe(&self) -> Res<HashMap<String, TabInfo>>;
    /// Ask the page to close, as the user closing it would. A leave-page warning may keep it open.
    fn request_close(&self, tab: &Tab);
    fn alive(&self, id: &str) -> bool;
    /// Stop controlling `tab`, closing it when `close` is set.
    fn release(&self, tab: &Tab, close: bool);
    /// Close a tab now, without asking the page.
    fn discard(&self, id: &str);
    fn shutdown(&self);
}
