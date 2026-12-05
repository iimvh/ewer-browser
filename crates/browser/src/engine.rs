//! The browser tools as an agent sees them: sessions that own tabs, and a result for each call.

use crate::{
    actions::Output,
    page::http_url,
    tab::{sleep, Res, Tab},
};
use ewer_cdp::{Browser, Event};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, Weak},
    thread,
    time::{Duration, Instant},
};

const MAX_TABS: usize = 32;
const LIMIT: Duration = Duration::from_secs(15);

#[derive(Default)]
struct Owned {
    /// Handles of the tabs, which are Chrome's target ids.
    tabs: Vec<String>,
    focused: Option<String>,
    /// Tabs the page opened since the agent last heard.
    opened: Vec<(String, String)>,
}

pub struct Session {
    pub label: String,
    owned: Mutex<Owned>,
    /// One tool at a time per session, in arrival order.
    queue: Mutex<()>,
}

pub struct Engine {
    cdp: Arc<Browser>,
    tabs: Mutex<HashMap<String, Arc<Tab>>>,
    sessions: Mutex<HashMap<String, Arc<Session>>>,
    sequence: Mutex<usize>,
}

impl Engine {
    pub fn new(cdp: Arc<Browser>) -> Res<Arc<Engine>> {
        let engine = Arc::new(Engine {
            cdp: Arc::clone(&cdp),
            tabs: Mutex::default(),
            sessions: Mutex::default(),
            sequence: Mutex::new(0),
        });
        let events = cdp.events();
        cdp.call("", "Target.setDiscoverTargets", json!({"discover":true}), LIMIT)?;
        let weak: Weak<Engine> = Arc::downgrade(&engine);
        thread::spawn(move || {
            for event in events {
                let Some(engine) = weak.upgrade() else { break };
                engine.on_event(&event);
            }
        });
        Ok(engine)
    }

    pub fn browser(&self) -> &Arc<Browser> {
        &self.cdp
    }

    fn on_event(self: &Arc<Self>, event: &Event) {
        if !event.session.is_empty() {
            let tab = self.tabs.lock().unwrap().values().find(|t| t.session == event.session).cloned();
            if let Some(tab) = tab {
                tab.on_event(event);
            }
            return;
        }
        let info = &event.params["targetInfo"];
        match event.method.as_str() {
            "Target.targetDestroyed" => {
                let id = event.params["targetId"].as_str().unwrap_or("");
                if let Some(tab) = self.tabs.lock().unwrap().remove(id) {
                    tab.abort();
                }
                for session in self.sessions.lock().unwrap().values() {
                    let mut owned = session.owned.lock().unwrap();
                    owned.tabs.retain(|t| t != id);
                    if owned.focused.as_deref() == Some(id) {
                        owned.focused = None;
                    }
                }
            }
            // A link with target=_blank opens a tab; hand it to the agent that was acting.
            "Target.targetCreated" if info["type"] == "page" => {
                let (Some(id), Some(opener)) = (info["targetId"].as_str(), info["openerId"].as_str()) else { return };
                let session = self.sessions.lock().unwrap().values().find(|s| s.owned.lock().unwrap().tabs.iter().any(|t| t == opener)).cloned();
                let Some(session) = session else { return };
                if session.owned.lock().unwrap().tabs.len() >= MAX_TABS {
                    return;
                }
                let (engine, id, url) = (Arc::clone(self), id.to_owned(), info["url"].as_str().unwrap_or("").to_owned());
                thread::spawn(move || {
                    if let Ok(tab) = Tab::attach(&engine.cdp, &id) {
                        engine.tabs.lock().unwrap().insert(id.clone(), tab);
                        let mut owned = session.owned.lock().unwrap();
                        owned.tabs.push(id.clone());
                        owned.opened.push((id, url));
                    }
                });
            }
            _ => {}
        }
    }

    fn session(&self, id: &str) -> Arc<Session> {
        let mut sessions = self.sessions.lock().unwrap();
        if let Some(s) = sessions.get(id) {
            return Arc::clone(s);
        }
        let label = if id.starts_with("chat-") {
            "Chat".to_owned()
        } else {
            let mut n = self.sequence.lock().unwrap();
            *n += 1;
            format!("Agent {n}")
        };
        let s = Arc::new(Session { label, owned: Mutex::default(), queue: Mutex::new(()) });
        sessions.insert(id.to_owned(), Arc::clone(&s));
        s
    }

    /// What the agent is told about the tabs it controls in `session_id`.
    pub fn context(&self, session_id: &str) -> String {
        let session = self.sessions.lock().unwrap().get(session_id).cloned();
        let handles = session.map(|s| s.owned.lock().unwrap().tabs.clone()).unwrap_or_default();
        if handles.is_empty() {
            return "You control no tabs yet; use open_tab.".to_owned();
        }
        let infos = self
            .cdp
            .call("", "Target.getTargets", json!({}), LIMIT)
            .ok()
            .and_then(|t| t["targetInfos"].as_array().cloned())
            .unwrap_or_default();
        let lines: Vec<String> = handles
            .iter()
            .filter_map(|h| {
                let info = infos.iter().find(|i| i["targetId"] == h.as_str())?;
                Some(format!(
                    "- tab {}: {} {}",
                    json!(h),
                    json!(info["title"].as_str().unwrap_or("")),
                    json!(info["url"].as_str().unwrap_or(""))
                ))
            })
            .collect();
        format!("Tabs you control in this chat:
{}", lines.join("
"))
    }

    /// End a session. A chat leaves its tabs open, an agent's tabs are closed.
    pub fn end_session(&self, id: &str, close_tabs: bool) {
        let Some(session) = self.sessions.lock().unwrap().remove(id) else { return };
        let ids = std::mem::take(&mut session.owned.lock().unwrap().tabs);
        for target in ids {
            if let Some(tab) = self.tabs.lock().unwrap().remove(&target) {
                tab.abort();
                let _ = self.cdp.call("", "Target.detachFromTarget", json!({"sessionId":tab.session}), Duration::from_secs(2));
            }
            if close_tabs {
                let _ = self.cdp.call("", "Target.closeTarget", json!({"targetId":target}), Duration::from_secs(3));
            }
        }
    }

    /// Run one tool. The result is what the MCP `tools/call` reply carries.
    pub fn call(&self, session_id: &str, name: &str, args: &Value) -> Value {
        if name == "disconnect" {
            self.end_session(session_id, !session_id.starts_with("chat-"));
            return content(vec![Output::Text("Disconnected".into())], false);
        }
        let session = self.session(session_id);
        let _turn = session.queue.lock().unwrap();
        match self.run(&session, name, args) {
            Ok(outputs) => content(outputs, false),
            Err(e) => content(vec![Output::Text(e)], true),
        }
    }

    fn tab_for(&self, session: &Session, handle: &str) -> Res<Arc<Tab>> {
        let owned = session.owned.lock().unwrap();
        if !owned.tabs.iter().any(|t| t == handle) {
            return Err("Unknown tab for this agent connection.".into());
        }
        self.tabs.lock().unwrap().get(handle).cloned().ok_or_else(|| "Unknown tab for this agent connection.".into())
    }

    fn run(&self, session: &Session, name: &str, args: &Value) -> Res<Vec<Output>> {
        match name {
            "open_tab" => return self.open(session, args).map(|t| vec![Output::Text(t)]),
            "list_tabs" => return self.list(session).map(|t| vec![Output::Text(t)]),
            _ => {}
        }
        let handle = args["tab"].as_str().unwrap_or("");
        let tab = self.tab_for(session, handle)?;
        if name == "close_tab" {
            return self.close(session, &tab).map(|t| vec![Output::Text(t)]);
        }
        session.owned.lock().unwrap().focused = Some(handle.to_owned());
        let mut out = vec![tab.act(name, args)?];
        let opened = std::mem::take(&mut session.owned.lock().unwrap().opened);
        if !opened.is_empty() {
            let notes: Vec<String> = opened.iter().map(|(h, u)| format!("New tab opened by the page: {h} {u}")).collect();
            if let Some(Output::Text(body)) = out.first_mut() {
                *body = format!("{}\n{body}", notes.join("\n"));
            }
        }
        Ok(out)
    }

    fn open(&self, session: &Session, args: &Value) -> Res<String> {
        let url = http_url(args["url"].as_str().unwrap_or(""))?;
        if session.owned.lock().unwrap().tabs.len() >= MAX_TABS {
            return Err(format!("This agent already has {MAX_TABS} open tabs."));
        }
        // In a window of the person's own, the tab opens behind the one they are using. Headless
        // Chrome draws only the front tab of a window and gives a hidden one no frames, so a
        // screenshot of it stalls or fails. With no person to disturb, each tab gets its own window.
        let placement = if self.cdp.headless() { json!({"newWindow":true}) } else { json!({"background":true}) };
        let mut target = json!({"url":"about:blank"});
        target.as_object_mut().unwrap().extend(placement.as_object().unwrap().clone());
        let created = self.cdp.call("", "Target.createTarget", target, LIMIT)?;
        let target = created["targetId"].as_str().ok_or("Chrome did not create a tab")?.to_owned();
        let fail = |e: String| {
            let _ = self.cdp.call("", "Target.closeTarget", json!({"targetId":target}), Duration::from_secs(3));
            self.tabs.lock().unwrap().remove(&target);
            e
        };
        let tab = Tab::attach(&self.cdp, &target).map_err(fail)?;
        self.tabs.lock().unwrap().insert(target.clone(), Arc::clone(&tab));
        {
            let mut owned = session.owned.lock().unwrap();
            owned.tabs.push(target.clone());
            owned.focused = Some(target.clone());
        }
        // The tab navigates under control, so it is already listening if the page opens a dialog.
        let page = {
            tab.state().running = true;
            let page = tab.open_page(&url);
            tab.state().running = false;
            page
        };
        match page {
            Ok(page) => Ok(format!("{}\n{page}", json!({"tab":target,"group":session.label}))),
            Err(e) => {
                session.owned.lock().unwrap().tabs.retain(|t| *t != target);
                Err(fail(e))
            }
        }
    }

    fn list(&self, session: &Session) -> Res<String> {
        let (handles, focused) = {
            let owned = session.owned.lock().unwrap();
            (owned.tabs.clone(), owned.focused.clone())
        };
        let targets = self.cdp.call("", "Target.getTargets", json!({}), LIMIT)?;
        let infos = targets["targetInfos"].as_array().cloned().unwrap_or_default();
        let tabs: Vec<Value> = handles
            .iter()
            .map(|h| {
                let info = infos.iter().find(|i| i["targetId"] == h.as_str());
                let mut tab = json!({"tab":h,"url":info.map(|i| i["url"].clone()),"title":info.map(|i| i["title"].clone())});
                if focused.as_deref() == Some(h) {
                    tab["active"] = json!(true);
                }
                tab
            })
            .collect();
        Ok(json!({"tabs":tabs}).to_string())
    }

    // Unsaved input is discarded in a tab the agent opened, so the leave-page warning is accepted.
    fn close(&self, session: &Session, tab: &Arc<Tab>) -> Res<String> {
        {
            let mut state = tab.state();
            state.notes.clear();
            state.running = true;
            state.discarding = true;
            state.kept = false;
        }
        let _ = self.cdp.call(&tab.session, "Page.close", json!({}), Duration::from_secs(5));
        let deadline = Instant::now() + Duration::from_secs(30);
        let result = loop {
            let alive = self
                .cdp
                .call("", "Target.getTargets", json!({}), LIMIT)
                .map(|t| t["targetInfos"].as_array().is_some_and(|a| a.iter().any(|i| i["targetId"] == tab.target.as_str())))
                .unwrap_or(false);
            if !alive {
                break Ok("Tab closed".to_owned());
            }
            let (kept, notes) = {
                let state = tab.state();
                (state.kept, state.notes.clone())
            };
            if kept {
                let mut parts = vec!["The tab stayed open.".to_owned()];
                parts.extend(notes);
                break Err(parts.join(" "));
            }
            if Instant::now() > deadline {
                break Ok("The page is busy, so the tab has not closed yet.".to_owned());
            }
            sleep(50);
        };
        {
            let mut state = tab.state();
            state.running = false;
            state.discarding = false;
        }
        if result.as_deref() == Ok("Tab closed") {
            let mut owned = session.owned.lock().unwrap();
            owned.tabs.retain(|t| *t != tab.target);
            self.tabs.lock().unwrap().remove(&tab.target);
        }
        result
    }
}

fn content(outputs: Vec<Output>, error: bool) -> Value {
    let items: Vec<Value> = outputs
        .into_iter()
        .map(|o| match o {
            Output::Text(text) => json!({"type":"text","text":text}),
            Output::Image(data) => json!({"type":"image","mimeType":"image/jpeg","data":data}),
        })
        .collect();
    let mut result = json!({"content":items});
    if error {
        result["isError"] = json!(true);
    }
    result
}
