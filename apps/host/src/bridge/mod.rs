pub(crate) mod auth;
pub(crate) mod wire;

use self::wire::{native_frame, Result};
use ewer_kernel::{Component, Context, Scope};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{self, Write},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::Duration,
};

type Replies = Arc<Mutex<HashMap<u64, mpsc::Sender<Value>>>>;

enum Outbound {
    Call(u64, Value),
    Event(Value),
}

pub struct Chrome {
    serial: AtomicU64,
    commands: mpsc::SyncSender<Outbound>,
    pending: Replies,
}
impl Chrome {
    pub fn call(&self, session: &str, name: &str, args: &Value) -> Result<Value> {
        self.call_for_turn(session, None, name, args)
    }
    pub fn call_for_turn(&self, session: &str, turn_id: Option<&str>, name: &str, args: &Value) -> Result<Value> {
        let id = self.serial.fetch_add(1, Ordering::Relaxed);
        let (send, receive) = mpsc::channel();
        self.pending.lock().unwrap().insert(id, send);
        let mut message = json!({ "id":id, "session":session, "name":name, "args":args });
        if let Some(turn_id) = turn_id {
            message["turnId"] = json!(turn_id);
        }
        let result = match self.commands.try_send(Outbound::Call(id, message)) {
            Ok(()) => receive.recv_timeout(Duration::from_secs(45)).map_err(|e| {
                format!("Chrome operation did not complete ({e}); inspect the tab before retrying")
                    .into()
            }),
            Err(_) => Err("Chrome connection is unavailable or busy".into()),
        };
        self.pending.lock().unwrap().remove(&id);
        result
    }
    /// Send an unsolicited message to the extension, such as a chat stream event.
    pub fn notify(&self, event: Value) {
        let _ = self.commands.send(Outbound::Event(event));
    }
    pub fn deliver(&self, response: Value) -> Result<()> {
        let id = response
            .get("id")
            .and_then(Value::as_u64)
            .ok_or("Missing native reply id")?;
        if let Some(target) = self.pending.lock().unwrap().remove(&id) {
            let value = response
                .get("result")
                .filter(|v| v.is_object())
                .cloned()
                .unwrap_or_else(|| tool_error("Invalid Chrome reply"));
            let _ = target.send(value);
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
        "chrome-native"
    }
    fn provides(&self) -> &'static [&'static str] {
        &["browser"]
    }
    fn start(&mut self, _: &Context<'_>, scope: &mut Scope) -> std::result::Result<(), String> {
        let (commands, receive) = mpsc::sync_channel::<Outbound>(256);
        let pending: Replies = Arc::default();
        let replies = Arc::clone(&pending);
        thread::spawn(move || {
            for outbound in receive {
                let message = match outbound {
                    Outbound::Call(id, _) if !replies.lock().unwrap().contains_key(&id) => continue,
                    Outbound::Call(_, message) | Outbound::Event(message) => message,
                };
                let frame = match native_frame(&message) {
                    Ok(frame) => frame,
                    // Only this message is lost. Its caller, if any, stops waiting.
                    Err(error) => {
                        eprintln!("Dropped a message to Chrome: {error}");
                        if let Some(id) = message["id"].as_u64() {
                            replies.lock().unwrap().remove(&id);
                        }
                        continue;
                    }
                };
                let mut output = io::stdout().lock();
                if let Err(error) = output.write_all(&frame).and_then(|()| output.flush()) {
                    eprintln!("Chrome native output failed: {error}");
                    replies.lock().unwrap().clear();
                    break;
                }
            }
        });
        scope.provide(
            "browser",
            Chrome {
                serial: AtomicU64::new(1),
                commands,
                pending,
            },
        )
    }
}
