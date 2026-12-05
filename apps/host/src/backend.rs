//! Everything behind the user interface: the browser, chats, workspaces, the library and the
//! local port agents connect to. A front end sends it messages and reads its events, whether
//! that is the application window or the stdio bus the tests use.

use crate::{
    bridge::{wire::Result, Chrome, ChromeComponent},
    chat::{self, library},
    client, listen, workspace, VERSION,
};
use ewer_kernel::Kernel;
use serde_json::{json, Value};
use std::{
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc::Receiver,
        Arc,
    },
    thread,
};

pub struct Backend {
    /// What the application can do, as the first message a front end receives.
    pub ready: Value,
    chrome: Arc<Chrome>,
    chats: Arc<chat::Chats>,
    workspaces: workspace::WorkspaceRequests,
    libraries: library::Requests,
    _kernel: Kernel,
}

impl Backend {
    pub fn start() -> Result<Backend> {
        let (key, listener) = listen()?;
        let key = Arc::new(key);
        let mut kernel = Kernel::new();
        kernel.install(ChromeComponent)?;
        kernel.install(chat::ChatComponent)?;
        let chrome = kernel.get::<Chrome>("browser").ok_or("Chrome bridge failed to initialize")?;
        let chats = kernel.get::<chat::Chats>("chat").ok_or("Chat service failed to initialize")?;
        let mut ready = json!({"type":"ready","version":VERSION,"capabilities":{
            "library":1,"workspace":1,"workspaceAgents":["claude","codex","cursor"]}});
        // A Linux desktop may have no folder dialog, so a typed path is accepted too.
        if cfg!(unix) {
            ready["capabilities"]["workspacePath"] = json!(1);
        }
        let workspaces = workspace::WorkspaceRequests::new(Arc::clone(&chrome));
        let libraries = library::Requests::new(Arc::clone(&chrome));
        let (server, running) = (Arc::clone(&chrome), Arc::clone(&chats));
        thread::spawn(move || {
            let clients = Arc::new(AtomicUsize::new(0));
            for stream in listener.incoming() {
                let Ok(stream) = stream else { break };
                if clients.load(Ordering::Relaxed) >= 64 {
                    continue;
                }
                clients.fetch_add(1, Ordering::Relaxed);
                let (clients, chrome, key, chats) =
                    (Arc::clone(&clients), Arc::clone(&server), Arc::clone(&key), Arc::clone(&running));
                thread::spawn(move || {
                    if let Err(e) = client(stream, &key, &chrome, &chats) {
                        eprintln!("Local client disconnected: {e}");
                    }
                    clients.fetch_sub(1, Ordering::Relaxed);
                });
            }
        });
        Ok(Backend { ready, chrome, chats, workspaces, libraries, _kernel: kernel })
    }

    /// The events for the front end. Only the first caller gets them.
    pub fn events(&self) -> Option<Receiver<Value>> {
        self.chrome.take_events()
    }

    /// Whether the browser is drawn inside the application window.
    pub fn embeds(&self) -> bool {
        self.chrome.embeds()
    }

    /// Tell the browser which window to place itself in.
    pub fn set_window(&self, handle: isize) {
        self.chrome.set_window(handle);
    }

    /// What a chat's agent is told about the tabs it controls.
    pub fn context(&self, chat: &str) -> String {
        self.chrome.chat_context(chat).unwrap_or_else(|| "You control no tabs yet; use open_tab.".to_owned())
    }

    /// One message from the front end.
    pub fn handle(&self, message: Value) {
        match message["type"].as_str() {
            Some("workspace") => self.workspaces.handle(&message),
            Some("library") => self.libraries.handle(message),
            Some("browser") if message["action"] == "end_chat" => {
                if let Some(chat) = chat::valid_id(&message["chat"], 64) {
                    self.chrome.end_chat(chat);
                }
            }
            Some("browser") => self.chrome.act(message),
            Some("chat") => {
                let mut message = message;
                // The agent hears which tabs it controls, unless the front end said so itself.
                if message["action"] == "send" && message.get("context").is_none() {
                    let context = chat::valid_id(&message["chat"], 64).and_then(|chat| self.chrome.chat_context(chat));
                    if let Some(context) = context {
                        message["context"] = json!(context);
                    }
                }
                self.chats.handle(&message);
            }
            None if message.get("id").is_some() => self.chrome.deliver(&message),
            _ => {}
        }
    }

    /// Agents and servers started for chats must not outlive the application.
    pub fn shutdown(&self) {
        self.chats.stop_all();
        self.libraries.stop_all();
        self.chrome.shutdown();
    }
}
