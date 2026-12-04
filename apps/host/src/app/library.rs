//! Skills and MCP servers the agent can use, read from this computer by the backend.
//!
//! This is the state behind the Skills and MCP servers pages and the `/` menu. Claude and Codex
//! start only the servers the user switched on here; the switch is kept as the fingerprint of the
//! definition that was reviewed, so a changed definition is never started silently. Cursor keeps
//! its own switches, so for Cursor this only reads and sets them.

use super::model::new_id;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

/// The most servers one message can use. The backend refuses more.
pub const MCP_LIMIT: usize = 16;
const PARALLEL_PROBES: usize = 4;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Probe {
    /// `checking`, `connected`, `failed` or `unchecked`.
    pub state: String,
    pub tools: Vec<String>,
    pub message: String,
}

#[derive(Clone, Debug, Default)]
pub struct Server {
    pub id: String,
    pub scope: String,
    pub name: String,
    pub summary: String,
    pub detail: String,
    pub fingerprint: String,
    pub supported: bool,
    pub reason: Option<String>,
    pub source: String,
    /// Cursor's own report: `ready`, `loading`, `needs_auth`, `error`, `disabled`, ...
    pub state: Option<String>,
    pub enabled: bool,
    /// Cursor has been asked to switch this server and has not answered.
    pub pending: bool,
    /// The definition is not the one the user turned on.
    pub changed: bool,
    pub probe: Option<Probe>,
}

#[derive(Clone, Debug)]
pub struct Skill {
    pub id: String,
    pub scope: String,
    pub name: String,
    pub description: String,
    pub path: String,
}

#[derive(Clone, Debug)]
pub struct Problem {
    pub scope: String,
    pub kind: String,
    pub path: String,
    pub message: String,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Status {
    Idle,
    Loading,
    Ready,
    Failed(String),
}

#[derive(Clone, Debug, PartialEq)]
pub enum Workspace {
    None,
    Ok,
    Error(String),
}

/// What the library depends on: the agent and the folder of the current chat.
#[derive(Clone, Debug, Default)]
pub struct Scope {
    pub agent: String,
    pub workspace_id: Option<String>,
    /// Path and identity of the selected folder.
    pub workspace: Option<(String, String)>,
    /// Identity of the folder the chat was started in, even if it is no longer saved.
    pub identity: Option<String>,
    /// The chat names a folder that is no longer saved.
    pub missing: bool,
}

impl Scope {
    fn reference(&self) -> Value {
        self.workspace.as_ref().map_or(Value::Null, |(path, identity)| json!({"path":path,"identity":identity}))
    }
}

/// What a backend answer finished, so the model can react.
#[derive(Debug, PartialEq)]
pub enum Done {
    Nothing,
    Listed,
    /// Cursor changed a server, and the backend closed it so that it reads the change.
    Toggled,
}

enum Request {
    List { generation: u64 },
    Probe { generation: u64, key: String, id: String, fingerprint: String },
    Toggle { generation: u64, id: String },
}

pub struct Library {
    pub status: Status,
    pub agent: String,
    pub workspace_id: Option<String>,
    pub workspace: Workspace,
    pub sources: Value,
    pub problems: Vec<Problem>,
    pub servers: Vec<Server>,
    pub skills: Vec<Skill>,
    pub notice: Option<String>,
    /// `agent|folder identity|server id` → fingerprint of the definition the user turned on.
    pub consent: BTreeMap<String, String>,
    /// The consent changed and must be saved.
    pub changed: bool,
    generation: u64,
    requests: HashMap<String, Request>,
    queued: Vec<String>,
    running: HashSet<String>,
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or("").to_owned()
}

fn server(value: &Value) -> Server {
    Server {
        id: text(&value["id"]),
        scope: text(&value["scope"]),
        name: text(&value["name"]),
        summary: text(&value["summary"]),
        detail: text(&value["detail"]),
        fingerprint: text(&value["fingerprint"]),
        supported: value["supported"] == true,
        reason: value["reason"].as_str().map(str::to_owned),
        source: text(&value["source"]),
        state: value["state"].as_str().map(str::to_owned),
        enabled: value["enabled"] == true,
        ..Server::default()
    }
}

impl Library {
    pub fn new(consent: BTreeMap<String, String>) -> Library {
        Library {
            status: Status::Idle,
            agent: String::new(),
            workspace_id: None,
            workspace: Workspace::None,
            sources: Value::Null,
            problems: Vec::new(),
            servers: Vec::new(),
            skills: Vec::new(),
            notice: None,
            consent,
            changed: false,
            generation: 0,
            requests: HashMap::new(),
            queued: Vec::new(),
            running: HashSet::new(),
        }
    }

    fn key(scope: &Scope, id: &str) -> String {
        let identity = if id.starts_with("workspace:") { scope.identity.as_deref().unwrap_or("") } else { "" };
        format!("{}|{}|{}", scope.agent, identity, id)
    }

    /// Whether what was read is for this agent and folder.
    pub fn is_current(&self, scope: &Scope) -> bool {
        self.status != Status::Idle && self.agent == scope.agent && self.workspace_id == scope.workspace_id
    }

    pub fn is_ready(&self, scope: &Scope) -> bool {
        self.is_current(scope) && self.status == Status::Ready
    }

    /// Read the library once for the agent and folder, until something makes it stale.
    pub fn ensure(&mut self, scope: &Scope, send: &dyn Fn(Value)) {
        if self.status != Status::Idle && !self.is_current(scope) {
            self.invalidate();
        }
        if self.status == Status::Idle {
            self.refresh(scope, send);
        }
    }

    /// What was read no longer matches the disk. It is read again when it is next needed.
    pub fn invalidate(&mut self) {
        self.generation += 1;
        self.status = Status::Idle;
        self.queued.clear();
    }

    pub fn refresh(&mut self, scope: &Scope, send: &dyn Fn(Value)) {
        if self.status == Status::Loading && self.is_current(scope) {
            return;
        }
        self.invalidate();
        self.status = Status::Loading;
        self.agent = scope.agent.clone();
        self.workspace_id = scope.workspace_id.clone();
        self.workspace = match (scope.missing, &scope.workspace) {
            (true, _) => Workspace::Error("The selected workspace is unavailable.".into()),
            (false, Some(_)) => Workspace::Ok,
            (false, None) => Workspace::None,
        };
        self.sources = Value::Null;
        self.problems.clear();
        self.servers.clear();
        self.skills.clear();
        self.notice = None;
        let id = new_id();
        self.requests.insert(id.clone(), Request::List { generation: self.generation });
        send(json!({"type":"library","action":"list","requestId":id,"agent":scope.agent,"workspace":scope.reference()}));
    }

    /// The backend's answer to a request made here.
    pub fn on_result(&mut self, packet: &Value, scope: &Scope, send: &dyn Fn(Value)) -> Done {
        let Some(request) = packet["requestId"].as_str().and_then(|id| self.requests.remove(id)) else {
            return Done::Nothing;
        };
        let ok = packet["status"] == "ok";
        let message = |fallback: &str| packet["error"]["message"].as_str().unwrap_or(fallback).to_owned();
        match request {
            Request::List { generation } if generation == self.generation => {
                if !ok {
                    self.status = Status::Failed(message("Could not load the library."));
                    return Done::Listed;
                }
                self.fill(&packet["library"], scope);
                self.drain(scope, send);
                Done::Listed
            }
            Request::Probe { generation, key, id, fingerprint } => {
                self.running.remove(&key);
                if generation == self.generation {
                    let result = ok.then(|| &packet["probe"]).filter(|p| !p.is_null());
                    let outdated = packet["error"]["code"] == "changed";
                    if let Some(server) = self.servers.iter_mut().find(|s| s.id == id && s.fingerprint == fingerprint) {
                        if server.enabled && server.probe.as_ref().is_some_and(|p| p.state == "checking") {
                            server.probe = Some(match result {
                                Some(p) => Probe {
                                    state: text(&p["state"]),
                                    tools: p["tools"].as_array().map(|a| a.iter().map(text).collect()).unwrap_or_default(),
                                    message: text(&p["message"]),
                                },
                                None => Probe { state: "failed".into(), tools: Vec::new(), message: message("Could not check the server.") },
                            });
                        }
                    }
                    // The definition changed on disk since it was listed.
                    if outdated {
                        self.invalidate();
                    }
                }
                self.drain(scope, send);
                Done::Nothing
            }
            Request::Toggle { generation, id } if generation == self.generation => {
                if ok {
                    // A switch that is still waiting keeps its own entry.
                    let mut next: Vec<Server> = packet["library"]["mcp"].as_array().map(|a| a.iter().map(server).collect()).unwrap_or_default();
                    for entry in &mut next {
                        if let Some(old) = self.servers.iter().find(|s| s.id == entry.id && s.pending && s.id != id) {
                            *entry = old.clone();
                        }
                    }
                    self.servers = next;
                } else {
                    if let Some(entry) = self.servers.iter_mut().find(|s| s.id == id) {
                        entry.pending = false;
                    }
                    self.notice = Some(message("Could not change the server."));
                }
                Done::Toggled
            }
            _ => Done::Nothing,
        }
    }

    fn fill(&mut self, library: &Value, scope: &Scope) {
        if !scope.missing {
            self.workspace = match library["workspace"]["status"].as_str() {
                Some("ok") => Workspace::Ok,
                Some("error") => Workspace::Error(
                    library["workspace"]["error"]["message"].as_str().unwrap_or("Could not read this folder.").to_owned(),
                ),
                _ => Workspace::None,
            };
        }
        self.sources = library["sources"].clone();
        self.problems = library["problems"]
            .as_array()
            .map(|a| {
                a.iter()
                    .map(|p| Problem { scope: text(&p["scope"]), kind: text(&p["kind"]), path: text(&p["path"]), message: text(&p["message"]) })
                    .collect()
            })
            .unwrap_or_default();
        self.skills = library["skills"]
            .as_array()
            .map(|a| {
                a.iter()
                    .map(|s| Skill {
                        id: text(&s["id"]),
                        scope: text(&s["scope"]),
                        name: text(&s["name"]),
                        description: text(&s["description"]),
                        path: text(&s["path"]),
                    })
                    .collect()
            })
            .unwrap_or_default();
        self.servers = library["mcp"].as_array().map(|a| a.iter().map(server).collect()).unwrap_or_default();
        self.status = Status::Ready;
        if scope.agent != "cursor" {
            self.drop_removed(scope);
            for index in 0..self.servers.len() {
                self.apply_consent(index, scope);
                self.queue_probe(index);
            }
        }
    }

    /// Consent for a server that a complete list no longer has is dropped. Claude's global file
    /// also holds workspace servers, so a problem there leaves both scopes incomplete.
    fn drop_removed(&mut self, scope: &Scope) {
        let failed = |library: &Library, name: &str| library.problems.iter().any(|p| p.kind == "mcp" && p.scope == name);
        let global = !failed(self, "global");
        let workspace = self.workspace == Workspace::Ok && global && !failed(self, "workspace");
        let gone: Vec<String> = self
            .stored_refs(scope)
            .into_iter()
            .filter(|(id, _)| {
                let complete = if id.starts_with("workspace:") { workspace } else { global };
                complete && !self.servers.iter().any(|s| &s.id == id)
            })
            .map(|(id, _)| Self::key(scope, &id))
            .collect();
        for key in gone {
            self.consent.remove(&key);
            self.changed = true;
        }
    }

    fn apply_consent(&mut self, index: usize, scope: &Scope) {
        let usable = scope.workspace.is_some() && self.workspace == Workspace::Ok;
        let server = &mut self.servers[index];
        let saved = self.consent.get(&Self::key(scope, &server.id));
        server.changed = saved.is_some_and(|f| *f != server.fingerprint);
        server.enabled = server.supported && saved == Some(&server.fingerprint) && (server.scope == "global" || usable);
    }

    fn queue_probe(&mut self, index: usize) {
        let server = &mut self.servers[index];
        if !server.enabled || server.probe.as_ref().is_some_and(|p| p.state == "checking") {
            return;
        }
        server.probe = Some(Probe { state: "checking".into(), ..Probe::default() });
        self.queued.push(server.id.clone());
    }

    /// Check queued servers, a few at a time.
    fn drain(&mut self, scope: &Scope, send: &dyn Fn(Value)) {
        let mut at = 0;
        while at < self.queued.len() && self.running.len() < PARALLEL_PROBES {
            let id = self.queued[at].clone();
            let Some(fingerprint) = self.servers.iter().find(|s| s.id == id).map(|s| s.fingerprint.clone()) else {
                self.queued.remove(at);
                continue;
            };
            let key = Self::key(scope, &id);
            if self.running.contains(&key) {
                at += 1;
                continue;
            }
            self.queued.remove(at);
            self.running.insert(key.clone());
            let request = new_id();
            send(json!({"type":"library","action":"probe","requestId":request,"agent":scope.agent,
                "workspace":scope.reference(),"id":id,"fingerprint":fingerprint}));
            self.requests.insert(request, Request::Probe { generation: self.generation, key, id, fingerprint });
        }
    }

    /// Check a server again after it failed.
    pub fn retry(&mut self, id: &str, scope: &Scope, send: &dyn Fn(Value)) {
        let Some(index) = self.servers.iter().position(|s| s.id == id) else { return };
        if self.servers[index].probe.as_ref().is_some_and(|p| p.state == "failed") {
            self.servers[index].probe = None;
            self.queue_probe(index);
            self.drain(scope, send);
        }
    }

    /// Switch a server on or off.
    pub fn toggle(&mut self, id: &str, fingerprint: &str, enabled: bool, scope: &Scope, send: &dyn Fn(Value)) {
        if self.status != Status::Ready || !self.is_current(scope) {
            return;
        }
        let index = self.servers.iter().position(|s| s.id == id);
        if scope.agent == "cursor" {
            // Turning one on needs the supported definition that was shown.
            let Some(index) = index else { return };
            let entry = &mut self.servers[index];
            if enabled && !(entry.supported && entry.fingerprint == fingerprint) || scope.workspace.is_none() || entry.pending {
                return;
            }
            entry.pending = true;
            self.notice = None;
            let request = new_id();
            send(json!({"type":"library","action":"toggle","requestId":request,"agent":"cursor","workspace":scope.reference(),
                "id":id,"fingerprint":entry.fingerprint,"enabled":enabled}));
            self.requests.insert(request, Request::Toggle { generation: self.generation, id: id.to_owned() });
            return;
        }
        let key = Self::key(scope, id);
        if enabled {
            let usable = index.is_some_and(|i| {
                let s = &self.servers[i];
                s.supported && s.fingerprint == fingerprint
                    && (s.scope == "global" || scope.workspace.is_some() && self.workspace == Workspace::Ok)
            });
            if !usable {
                return;
            }
            // A changed server keeps its place, so only a new one counts against the limit.
            if !self.consent.contains_key(&key) && self.stored_refs(scope).len() >= MCP_LIMIT {
                self.notice = Some(format!("{MCP_LIMIT} MCP servers are already on, the most one message can use. Turn one off first."));
                return;
            }
            self.consent.insert(key, fingerprint.to_owned());
        } else {
            self.consent.remove(&key);
        }
        self.changed = true;
        self.notice = None;
        if let Some(index) = index {
            self.apply_consent(index, scope);
            if self.servers[index].enabled {
                self.queue_probe(index);
                self.drain(scope, send);
            } else {
                let id = self.servers[index].id.clone();
                self.queued.retain(|q| *q != id);
                self.servers[index].probe = None;
            }
        }
    }

    /// The consent saved for this agent: global servers and the folder's own. It is sent as saved,
    /// so the backend reports a server that has changed or gone instead of it being left out.
    pub fn stored_refs(&self, scope: &Scope) -> Vec<(String, String)> {
        let folder = scope.workspace.as_ref().map(|w| w.1.as_str());
        self.consent
            .iter()
            .filter_map(|(key, fingerprint)| {
                let mut parts = key.splitn(3, '|');
                let (agent, identity, id) = (parts.next()?, parts.next()?, parts.next()?);
                let wanted = agent == scope.agent
                    && (id.starts_with("global:") && identity.is_empty()
                        || id.starts_with("workspace:") && folder == Some(identity));
                wanted.then(|| (id.to_owned(), fingerprint.clone()))
            })
            .collect()
    }

    /// Cursor has a switch waiting for its answer.
    pub fn is_switching(&self) -> bool {
        self.servers.iter().any(|s| s.pending)
    }

    /// The skill `/name` starts: the folder's own first, then the global one.
    pub fn find_skill(&self, name: &str, scope: &Scope) -> Option<&Skill> {
        if !self.is_ready(scope) {
            return None;
        }
        let mut matches = self.skills.iter().filter(|s| s.name == name);
        let folder = scope.workspace.is_some() && self.workspace == Workspace::Ok;
        let own = if folder { self.skills.iter().find(|s| s.name == name && s.scope == "workspace") } else { None };
        own.or_else(|| matches.find(|s| s.scope == "global"))
    }

    /// Skills `/` offers: one per name, the folder's first, never a name a command already uses.
    pub fn menu_skills(&self, scope: &Scope, taken: &[&str]) -> Vec<Skill> {
        if !self.is_ready(scope) {
            return Vec::new();
        }
        let folder = self.workspace == Workspace::Ok;
        let mut visible: Vec<&Skill> = self.skills.iter().filter(|s| s.scope == "global" || folder).collect();
        visible.sort_by_key(|s| s.scope == "global");
        let mut names = HashSet::new();
        visible
            .into_iter()
            .filter(|s| !taken.contains(&s.name.to_lowercase().as_str()) && names.insert(s.name.clone()))
            .cloned()
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, rc::Rc};

    fn scope(agent: &str) -> Scope {
        Scope {
            agent: agent.into(),
            workspace_id: Some("w1".into()),
            workspace: Some(("/code".into(), "id-1".into())),
            identity: Some("id-1".into()),
            missing: false,
        }
    }

    fn listing(servers: Value, skills: Value) -> Value {
        json!({"agent":"claude","workspace":{"status":"ok"},"sources":{},"problems":[],"mcp":servers,"skills":skills})
    }

    fn fingerprint(c: char) -> String {
        c.to_string().repeat(64)
    }

    fn entry(id: &str, scope: &str, c: char) -> Value {
        json!({"id":id,"scope":scope,"name":id.split(':').nth(1).unwrap(),"transport":"stdio","summary":"npx x","detail":"npx x",
            "fingerprint":fingerprint(c),"supported":true,"reason":null,"source":"~/.claude.json"})
    }

    struct Bench {
        library: Library,
        sent: Rc<RefCell<Vec<Value>>>,
        send: Box<dyn Fn(Value)>,
    }

    fn bench(consent: &[(&str, char)]) -> Bench {
        let sent = Rc::new(RefCell::new(Vec::new()));
        let log = Rc::clone(&sent);
        let consent = consent.iter().map(|(k, c)| ((*k).to_owned(), fingerprint(*c))).collect();
        Bench { library: Library::new(consent), sent, send: Box::new(move |v| log.borrow_mut().push(v)) }
    }

    impl Bench {
        fn answer(&mut self, scope: &Scope, index: usize, mut packet: Value) -> Done {
            let id = self.sent.borrow()[index]["requestId"].clone();
            packet["requestId"] = id;
            packet["status"] = packet.get("status").cloned().unwrap_or(json!("ok"));
            self.library.on_result(&packet, scope, &*self.send)
        }
    }

    #[test]
    fn listing_turns_on_only_what_the_user_approved_and_checks_it() {
        let scope = scope("claude");
        let mut b = bench(&[("claude||global:a", 'a'), ("claude|id-1|workspace:b", 'x')]);
        b.library.ensure(&scope, &*b.send);
        assert_eq!(b.sent.borrow()[0]["action"], "list");
        assert_eq!(b.library.status, Status::Loading);
        let servers = json!([entry("global:a", "global", 'a'), entry("workspace:b", "workspace", 'b'), entry("global:c", "global", 'c')]);
        let done = b.answer(&scope, 0, json!({"library":listing(servers, json!([]))}));
        assert_eq!(done, Done::Listed);
        let on: Vec<_> = b.library.servers.iter().map(|s| (s.id.as_str(), s.enabled, s.changed)).collect();
        // `b` was approved with another definition, so it stays off and is reported as changed.
        assert_eq!(on, [("global:a", true, false), ("workspace:b", false, true), ("global:c", false, false)]);
        let probes: Vec<_> = b.sent.borrow().iter().filter(|m| m["action"] == "probe").map(|m| m["id"].clone()).collect();
        assert_eq!(probes, [json!("global:a")]);
    }

    #[test]
    fn a_probe_answer_is_shown_and_a_failed_one_can_be_retried() {
        let scope = scope("claude");
        let mut b = bench(&[("claude||global:a", 'a')]);
        b.library.ensure(&scope, &*b.send);
        b.answer(&scope, 0, json!({"library":listing(json!([entry("global:a", "global", 'a')]), json!([]))}));
        assert_eq!(b.library.servers[0].probe.as_ref().unwrap().state, "checking");
        b.answer(&scope, 1, json!({"status":"error","error":{"code":"unavailable","message":"It did not start."}}));
        let probe = b.library.servers[0].probe.clone().unwrap();
        assert_eq!((probe.state.as_str(), probe.message.as_str()), ("failed", "It did not start."));
        b.library.retry("global:a", &scope, &*b.send);
        assert_eq!(b.sent.borrow().len(), 3);
        b.answer(&scope, 2, json!({"probe":{"id":"global:a","fingerprint":fingerprint('a'),"state":"connected","tools":["one","two"],"message":""}}));
        assert_eq!(b.library.servers[0].probe.as_ref().unwrap().tools, ["one", "two"]);
    }

    #[test]
    fn at_most_four_servers_are_checked_at_once() {
        let scope = scope("claude");
        let ids: Vec<String> = (0..6).map(|i| format!("global:s{i}")).collect();
        let consent: Vec<(String, char)> = ids.iter().map(|id| (format!("claude||{id}"), 'a')).collect();
        let pairs: Vec<(&str, char)> = consent.iter().map(|(k, c)| (k.as_str(), *c)).collect();
        let mut b = bench(&pairs);
        b.library.ensure(&scope, &*b.send);
        let servers: Vec<Value> = ids.iter().map(|id| entry(id, "global", 'a')).collect();
        b.answer(&scope, 0, json!({"library":listing(json!(servers), json!([]))}));
        let started = |b: &Bench| b.sent.borrow().iter().filter(|m| m["action"] == "probe").count();
        assert_eq!(started(&b), 4);
        b.answer(&scope, 1, json!({"probe":{"id":"global:s0","fingerprint":fingerprint('a'),"state":"connected","tools":[],"message":""}}));
        assert_eq!(started(&b), 5);
    }

    #[test]
    fn switching_a_server_is_saved_and_limited() {
        let scope = scope("claude");
        let mut b = bench(&[]);
        b.library.ensure(&scope, &*b.send);
        let servers: Vec<Value> = (0..17).map(|i| entry(&format!("global:s{i}"), "global", 'a')).collect();
        b.answer(&scope, 0, json!({"library":listing(json!(servers), json!([]))}));
        for i in 0..17 {
            b.library.toggle(&format!("global:s{i}"), &fingerprint('a'), true, &scope, &*b.send);
        }
        assert_eq!(b.library.stored_refs(&scope).len(), MCP_LIMIT);
        assert!(b.library.notice.as_deref().unwrap().contains("16 MCP servers"));
        assert!(b.library.changed);
        b.library.toggle("global:s0", "", false, &scope, &*b.send);
        assert_eq!(b.library.stored_refs(&scope).len(), 15);
        assert!(!b.library.servers[0].enabled && b.library.servers[0].probe.is_none());
        // A definition other than the one shown is refused.
        b.library.toggle("global:s16", &fingerprint('z'), true, &scope, &*b.send);
        assert!(!b.library.servers[16].enabled);
    }

    #[test]
    fn consent_for_a_server_that_is_gone_is_dropped_only_from_a_complete_list() {
        let scope = scope("claude");
        let mut b = bench(&[("claude||global:gone", 'a'), ("claude|id-1|workspace:gone", 'a')]);
        b.library.ensure(&scope, &*b.send);
        let mut packet = json!({"library":listing(json!([]), json!([]))});
        packet["library"]["problems"] = json!([{"scope":"workspace","kind":"mcp","path":"x","message":"unreadable"}]);
        b.answer(&scope, 0, packet);
        // The folder's file could not be read, so only the global entry is judged.
        assert_eq!(b.library.stored_refs(&scope), [("workspace:gone".to_owned(), fingerprint('a'))]);
    }

    #[test]
    fn cursor_switches_through_the_backend_and_waits_for_it() {
        let scope = scope("cursor");
        let mut b = bench(&[]);
        b.library.ensure(&scope, &*b.send);
        let mut one = entry("global:db", "global", 'a');
        one["state"] = json!("disabled");
        one["enabled"] = json!(false);
        b.answer(&scope, 0, json!({"library":listing(json!([one.clone()]), json!([]))}));
        b.library.toggle("global:db", &fingerprint('a'), true, &scope, &*b.send);
        assert!(b.library.is_switching());
        assert_eq!(b.sent.borrow()[1]["action"], "toggle");
        assert!(b.library.consent.is_empty(), "Cursor keeps its own switches");
        one["state"] = json!("ready");
        one["enabled"] = json!(true);
        let done = b.answer(&scope, 1, json!({"library":listing(json!([one]), json!([]))}));
        assert_eq!(done, Done::Toggled);
        assert!(!b.library.is_switching() && b.library.servers[0].enabled);
    }

    #[test]
    fn an_answer_for_an_earlier_folder_is_ignored() {
        let scope = scope("claude");
        let mut b = bench(&[]);
        b.library.ensure(&scope, &*b.send);
        let mut other = scope.clone();
        other.workspace_id = Some("w2".into());
        b.library.ensure(&other, &*b.send);
        assert_eq!(b.sent.borrow().len(), 2);
        let done = b.answer(&other, 0, json!({"library":listing(json!([entry("global:a", "global", 'a')]), json!([]))}));
        assert_eq!(done, Done::Nothing);
        assert!(b.library.servers.is_empty());
    }

    #[test]
    fn skills_prefer_the_folder_and_never_take_a_command_name() {
        let scope = scope("claude");
        let mut b = bench(&[]);
        b.library.ensure(&scope, &*b.send);
        let skills = json!([
            {"id":"global:review","scope":"global","name":"review","description":"global","path":"a"},
            {"id":"workspace:review","scope":"workspace","name":"review","description":"folder","path":"b"},
            {"id":"global:model","scope":"global","name":"model","description":"x","path":"c"},
        ]);
        b.answer(&scope, 0, json!({"library":listing(json!([]), skills)}));
        assert_eq!(b.library.find_skill("review", &scope).unwrap().id, "workspace:review");
        let menu = b.library.menu_skills(&scope, &["model"]);
        assert_eq!(menu.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["workspace:review"]);
        assert!(b.library.find_skill("nothing", &scope).is_none());
    }
}
