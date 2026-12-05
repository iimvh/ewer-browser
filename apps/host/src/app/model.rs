//! What the chat window knows and does, apart from how it looks.
//!
//! The backend runs agents and streams their events; this keeps the conversation, the chosen
//! agent and folder, and turns the user's actions into messages for the backend. It is driven
//! from one thread, the window's, so it holds no locks.

use super::library::{Done, Library, Scope, Status, MCP_LIMIT};
use super::slash::{self, Suggestion};
use super::store::{now_ms, Saved, Store};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub fn new_id() -> String {
    let mut bytes = [0u8; 16];
    let _ = getrandom::getrandom(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub path: String,
    pub identity: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Folder {
    pub path: String,
    pub identity: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "role", rename_all = "lowercase")]
pub enum Message {
    User {
        text: String,
    },
    Assistant {
        text: String,
        #[serde(default)]
        closed: bool,
    },
    Notice {
        text: String,
    },
    Error {
        text: String,
    },
    Tool {
        id: String,
        name: String,
        #[serde(default)]
        input: Value,
        state: String,
        #[serde(default)]
        result: Option<String>,
        #[serde(default, rename = "exitCode")]
        exit_code: Option<i64>,
    },
    Question {
        id: String,
        #[serde(default)]
        kind: Option<String>,
        #[serde(default)]
        title: Option<String>,
        #[serde(default)]
        questions: Value,
        #[serde(default)]
        plan: Option<String>,
        state: String,
        #[serde(default)]
        answers: Value,
    },
    Meta {
        model: String,
        #[serde(default)]
        effort: Option<String>,
        #[serde(default)]
        ms: Option<u64>,
        #[serde(default)]
        cost: Option<f64>,
        /// Tokens the session held after the turn, and the model's context window.
        #[serde(default)]
        context: Option<(u64, u64)>,
    },
}

#[derive(Clone, Debug, Default)]
pub struct ModelInfo {
    pub id: String,
    pub efforts: Vec<String>,
}

#[derive(Clone, Debug, Default)]
pub struct Agent {
    pub name: String,
    pub label: String,
    pub available: bool,
    pub workspace_only: bool,
    pub loading: bool,
    pub models: Vec<ModelInfo>,
    pub commands: Vec<String>,
}

impl Agent {
    fn parse(value: &Value) -> Agent {
        let strings = |v: &Value| -> Vec<String> {
            v.as_array().map(|a| a.iter().filter_map(|s| s.as_str().map(str::to_owned)).collect()).unwrap_or_default()
        };
        Agent {
            name: value["name"].as_str().unwrap_or("").to_owned(),
            label: value["label"].as_str().unwrap_or(value["name"].as_str().unwrap_or("")).to_owned(),
            available: value["available"] == true,
            workspace_only: value["workspaceOnly"] == true,
            loading: value["loading"] == true,
            models: value["models"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|m| ModelInfo { id: m["id"].as_str().unwrap_or("").to_owned(), efforts: strings(&m["efforts"]) })
                        .collect()
                })
                .unwrap_or_default(),
            commands: strings(&value["commands"]),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Chat {
    pub id: String,
    #[serde(default)]
    pub workspace_id: Option<String>,
    #[serde(default)]
    pub workspace: Option<Folder>,
    pub agent: String,
    pub model: String,
    #[serde(default)]
    pub effort: Option<String>,
    #[serde(default)]
    pub session: Option<String>,
    #[serde(default)]
    pub messages: Vec<Message>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub updated_at: u64,
    #[serde(skip)]
    pub running: bool,
    #[serde(skip)]
    pub agents: Vec<Agent>,
}

impl Chat {
    fn fresh(previous: Option<&Chat>, workspace_id: Option<String>) -> Chat {
        Chat {
            id: new_id(),
            workspace_id,
            workspace: None,
            agent: previous.map_or("claude".into(), |c| c.agent.clone()),
            model: previous.map_or("haiku".into(), |c| c.model.clone()),
            effort: previous.and_then(|c| c.effort.clone()),
            session: None,
            messages: Vec::new(),
            title: None,
            updated_at: 0,
            running: false,
            agents: previous.map(|c| c.agents.clone()).unwrap_or_default(),
        }
    }
}

/// A finished conversation the user can open again.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct HistoryEntry {
    pub id: String,
    pub title: String,
    pub agent: String,
    pub model: String,
    #[serde(default)]
    pub workspace_name: Option<String>,
    pub updated_at: u64,
    #[serde(default)]
    pub bytes: u64,
}

const HISTORY_LIMIT: usize = 50;
const HISTORY_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Clone, Debug)]
pub struct Issue {
    pub code: String,
    pub message: String,
}

fn issue(code: &str, message: &str) -> Issue {
    Issue { code: code.to_owned(), message: message.to_owned() }
}

/// A question the window must put to the user before it changes folders.
#[derive(Clone, Debug)]
pub struct Confirm {
    pub workspace_id: Option<String>,
    pub remove: bool,
}

enum Operation {
    Pick,
    Validate { item: Workspace, switch_to: bool },
    Enter,
}

struct Turn {
    id: String,
}

/// How much of the model's context window a session uses, for a turn's summary line.
pub fn context_share(used: u64, window: u64) -> String {
    let percent = (used.saturating_mul(100) / window.max(1)).min(100);
    if percent == 0 { "context <1%".into() } else { format!("context {percent}%") }
}

const CONTEXT_FULL_NOTICE: &str =
    "This conversation no longer fits the model's context window. Your next message starts a new session. The agent will not remember this conversation.";
const DIRECTORY_ERRORS: &[&str] =
    &["not_found", "not_directory", "access_denied", "unavailable", "workspace_error", "identity_changed"];
const CLI_ERRORS: &[&str] = &[
    "codex_missing",
    "codex_not_ready",
    "codex_incompatible",
    "claude_missing",
    "claude_not_ready",
    "claude_incompatible",
    "cursor_missing",
    "cursor_not_ready",
    "cursor_incompatible",
];
const BUILT_IN: &[&str] = &["model", "effort", "new", "clear", "status", "compact"];
const CURSOR_COMMANDS: &[&str] = &["model", "effort", "new", "clear", "resume", "mcp"];
/// These exist only in Cursor's terminal; sent as text they would just reach the model.
const CURSOR_TERMINAL: &[&str] = &[
    "compact", "compress", "summarize", "plan", "ask", "vim", "config", "copy", "rewind", "fork", "login", "logout", "quit",
    "exit", "status",
];
const UNKNOWN_COMMAND: &str = "This command is unavailable for the current agent. Type / to see available commands.";

pub struct Model {
    pub chat: Chat,
    pub workspaces: Vec<Workspace>,
    pub workspace_error: Option<Issue>,
    pub workspace_issue: Option<Issue>,
    pub confirm: Option<Confirm>,
    pub workspace_path: bool,
    pub history: Vec<HistoryEntry>,
    pub library: Library,
    /// A message waiting for the skills to load, with the context it was sent with.
    deferred: Option<(String, String)>,
    workspace_agents: Vec<String>,
    turn: Option<Turn>,
    operation: Option<(String, Operation)>,
    need_validation: bool,
    prepared: Option<String>,
    outbox: Box<dyn Fn(Value)>,
    store: Store,
    dirty: bool,
}

fn issue_code(issue: &Option<Issue>) -> &str {
    issue.as_ref().map_or("", |i| i.code.as_str())
}

impl Model {
    pub fn new(store: Store, outbox: Box<dyn Fn(Value)>) -> Model {
        let saved = store.load();
        let mut chat = saved.chat.unwrap_or_else(|| Chat::fresh(None, None));
        chat.running = false;
        chat.agents = Vec::new();
        let mut model = Model {
            chat,
            workspaces: saved.workspaces,
            history: saved.history,
            library: Library::new(saved.mcp_enabled),
            deferred: None,
            workspace_error: None,
            workspace_issue: None,
            confirm: None,
            workspace_path: false,
            workspace_agents: Vec::new(),
            turn: None,
            operation: None,
            need_validation: false,
            prepared: None,
            outbox,
            store,
            dirty: false,
        };
        if model.chat.workspace_id.is_some() && model.selected().is_none() {
            model.workspace_error = Some(issue("not_found", "The selected workspace is unavailable."));
        }
        model.finish_steps();
        model
    }

    pub fn selected(&self) -> Option<&Workspace> {
        let id = self.chat.workspace_id.as_ref()?;
        self.workspaces
            .iter()
            .find(|w| &w.id == id && self.chat.workspace.as_ref().is_none_or(|f| f.identity == w.identity))
    }

    pub fn agent(&self) -> Option<&Agent> {
        self.chat.agents.iter().find(|a| a.name == self.chat.agent)
    }

    /// Agents the user may pick in the current mode.
    pub fn offered(&self) -> Vec<&Agent> {
        self.chat
            .agents
            .iter()
            .filter(|a| {
                if self.chat.workspace_id.is_some() {
                    self.workspace_agents.contains(&a.name)
                } else {
                    !a.workspace_only
                }
            })
            .collect()
    }

    pub fn is_running(&self) -> bool {
        self.chat.running
    }

    pub fn working(&self) -> bool {
        self.operation.is_some()
    }

    /// Whether the user can send a message now.
    pub fn can_send(&self) -> bool {
        if self.chat.running || self.operation.is_some() || self.deferred.is_some() || self.library.is_switching() {
            return false;
        }
        match self.agent() {
            Some(a) if a.available && !a.models.is_empty() => {}
            _ => return false,
        }
        if self.chat.workspace_id.is_some() {
            return self.selected().is_some()
                && self.workspace_error.is_none()
                && !CLI_ERRORS.contains(&issue_code(&self.workspace_issue))
                && self.workspace_agents.contains(&self.chat.agent);
        }
        true
    }

    // ---- messages from the backend ----------------------------------------------------

    pub fn on_backend(&mut self, message: &Value) {
        match message["type"].as_str() {
            Some("ready") => self.on_ready(message),
            Some("chat_event") => {
                let id = message["chat"].as_str().unwrap_or("");
                self.on_chat_event(id, &message["event"], message["turnId"].as_str());
            }
            Some("workspace_result") => self.on_workspace_result(message),
            Some("library_result") => self.on_library_result(message),
            _ => {}
        }
    }

    fn on_ready(&mut self, ready: &Value) {
        let caps = &ready["capabilities"];
        self.workspace_agents = caps["workspaceAgents"]
            .as_array()
            .map(|a| a.iter().filter_map(|s| s.as_str().map(str::to_owned)).collect())
            .unwrap_or_default();
        self.workspace_path = caps["workspacePath"] == 1;
        self.need_validation = true;
        self.request_agents();
        self.revalidate();
    }

    fn request_agents(&mut self) {
        self.chat.agents.clear();
        (self.outbox)(json!({"type":"chat","action":"agents","chat":self.chat.id}));
    }

    fn revalidate(&mut self) {
        if !self.need_validation || self.operation.is_some() {
            return;
        }
        self.need_validation = false;
        match self.selected().cloned() {
            Some(item) => self.begin_validate(item, false),
            None if self.chat.workspace_id.is_some() => {
                self.workspace_error = Some(issue("not_found", "The selected workspace is unavailable."));
            }
            None => {}
        }
    }

    fn on_chat_event(&mut self, id: &str, event: &Value, turn_id: Option<&str>) {
        let kind = event["type"].as_str().unwrap_or("");
        let current = match (&self.turn, turn_id) {
            (Some(turn), Some(given)) => turn.id == given,
            _ => false,
        };
        // The list of agents is not part of a turn.
        if id != self.chat.id || (kind != "agents" && !current) {
            return;
        }
        match kind {
            "agents" => {
                self.chat.agents =
                    event["agents"].as_array().map(|a| a.iter().map(Agent::parse).collect()).unwrap_or_default();
                let (agent, model, effort) = (self.chat.agent.clone(), self.chat.model.clone(), self.chat.effort.clone());
                self.choose(&agent, &model, effort.as_deref());
                if CLI_ERRORS.contains(&issue_code(&self.workspace_issue)) {
                    self.workspace_issue = None;
                }
                self.prepare();
                self.dirty = true;
            }
            "start" => self.chat.running = true,
            "session" => {
                self.chat.session = event["id"].as_str().map(str::to_owned);
                self.dirty = true;
            }
            "delta" => {
                let text = event["text"].as_str().unwrap_or("");
                if let Some(Message::Assistant { text: existing, closed: false }) = self.chat.messages.last_mut() {
                    existing.push_str(text);
                    self.dirty = true;
                } else {
                    self.push(Message::Assistant { text: text.to_owned(), closed: false });
                }
            }
            "text" => {
                self.push(Message::Assistant { text: event["text"].as_str().unwrap_or("").to_owned(), closed: true })
            }
            "notice" => {
                // A skipped server means the listed library no longer matches the disk.
                if event["code"] == "mcp_skipped" {
                    self.library.invalidate();
                }
                self.push(Message::Notice { text: event["text"].as_str().unwrap_or("").to_owned() })
            }
            "tool" => {
                self.close_assistant();
                self.push(Message::Tool {
                    id: event["id"].as_str().unwrap_or("").to_owned(),
                    name: event["name"].as_str().unwrap_or("").to_owned(),
                    input: event["input"].clone(),
                    state: "running".into(),
                    result: None,
                    exit_code: None,
                });
            }
            "tool_result" => {
                let tool_id = event["id"].as_str().unwrap_or("");
                let found =
                    self.chat.messages.iter_mut().rev().find(|m| matches!(m, Message::Tool { id, .. } if id == tool_id));
                if let Some(Message::Tool { state, result, input, exit_code, .. }) = found {
                    *state = if event["ok"] == true { "ok" } else { "error" }.into();
                    *result = event["text"].as_str().map(str::to_owned);
                    if !event["input"].is_null() {
                        *input = event["input"].clone();
                    }
                    if let Some(code) = event["exitCode"].as_i64() {
                        *exit_code = Some(code);
                    }
                    self.dirty = true;
                }
            }
            "question" => {
                self.close_assistant();
                self.push(Message::Question {
                    id: event["id"].as_str().unwrap_or("").to_owned(),
                    kind: event["kind"].as_str().map(str::to_owned),
                    title: event["title"].as_str().map(str::to_owned),
                    questions: event["questions"].clone(),
                    plan: event["plan"].as_str().map(str::to_owned),
                    state: "pending".into(),
                    answers: Value::Null,
                });
            }
            "question_closed" => {
                let question = event["id"].as_str().unwrap_or("");
                let skipped = event["skipped"] == true;
                let found = self
                    .chat
                    .messages
                    .iter_mut()
                    .rev()
                    .find(|m| matches!(m, Message::Question { id, state, .. } if id == question && state == "pending"));
                if let Some(Message::Question { state, .. }) = found {
                    *state = if skipped { "skipped" } else { "answered" }.into();
                    self.dirty = true;
                }
            }
            "done" => {
                if let Some(session) = event["session"].as_str() {
                    self.chat.session = Some(session.to_owned());
                }
                self.push(Message::Meta {
                    model: self.chat.model.clone(),
                    effort: self.chat.effort.clone(),
                    ms: event["ms"].as_u64(),
                    cost: event["cost"].as_f64(),
                    context: event["context"]["used"].as_u64().zip(event["context"]["window"].as_u64()),
                });
            }
            "error" => {
                let code = event["code"].as_str().unwrap_or("");
                let text = event["message"].as_str().unwrap_or("").to_owned();
                if self.chat.workspace_id.is_some() && DIRECTORY_ERRORS.contains(&code) {
                    self.workspace_error = Some(issue(code, &text));
                }
                if self.chat.workspace_id.is_some() && CLI_ERRORS.contains(&code) {
                    self.workspace_issue = Some(issue(code, &text));
                }
                self.push(if text == "Stopped." { Message::Notice { text } } else { Message::Error { text } });
                if code == crate::agents::CONTEXT_FULL {
                    // Resuming a full session fails again.
                    self.chat.session = None;
                    self.push(Message::Notice { text: CONTEXT_FULL_NOTICE.into() });
                }
            }
            "end" => self.finish_turn(None),
            _ => {}
        }
    }

    fn close_assistant(&mut self) {
        if let Some(Message::Assistant { closed, .. }) = self.chat.messages.last_mut() {
            *closed = true;
        }
    }

    fn push(&mut self, message: Message) {
        let user = matches!(message, Message::User { .. });
        self.chat.messages.push(message);
        if user && self.chat.title.is_none() {
            self.chat.title = self.chat.messages.iter().find_map(|m| match m {
                Message::User { text } => {
                    Some(text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(80).collect::<String>())
                }
                _ => None,
            });
        }
        if self.chat.title.is_some() {
            self.chat.updated_at = now_ms();
        }
        self.dirty = true;
    }

    /// A turn that ended leaves no step running and no question waiting.
    fn finish_steps(&mut self) {
        for m in &mut self.chat.messages {
            match m {
                Message::Tool { state, .. } if state == "running" => *state = "error".into(),
                Message::Question { state, .. } if state == "pending" => *state = "closed".into(),
                _ => {}
            }
        }
    }

    fn finish_turn(&mut self, message: Option<Message>) {
        if let Some(m) = message {
            self.push(m);
        }
        self.turn = None;
        self.chat.running = false;
        self.prepared = None;
        self.finish_steps();
        self.prepare();
        self.dirty = true;
    }

    // ---- choosing the agent -----------------------------------------------------------

    /// Keep the chosen agent, model and thinking level to ones the backend offers.
    pub fn choose(&mut self, agent_name: &str, model: &str, effort: Option<&str>) {
        let offered: Vec<Agent> = self.offered().into_iter().cloned().collect();
        let agent = offered
            .iter()
            .find(|a| a.name == agent_name)
            .or_else(|| offered.iter().find(|a| a.name == self.chat.agent))
            .or(offered.first());
        let Some(agent) = agent else { return };
        // Another CLI cannot resume this CLI's conversation.
        if agent.name != self.chat.agent {
            self.chat.session = None;
        }
        self.chat.agent = agent.name.clone();
        let found = agent
            .models
            .iter()
            .find(|m| m.id == model)
            .or_else(|| agent.models.iter().find(|m| m.id == self.chat.model))
            .or(agent.models.first());
        if let Some(found) = found {
            self.chat.model = found.id.clone();
            self.chat.effort = effort.filter(|e| found.efforts.iter().any(|x| x == e)).map(str::to_owned);
        }
    }

    /// The user changed the agent, model or thinking level in the toolbar.
    pub fn settings(&mut self, agent: &str, model: &str, effort: Option<&str>) {
        if self.chat.running || self.operation.is_some() {
            return;
        }
        let previous = self.chat.agent.clone();
        self.choose(agent, model, effort);
        if previous != self.chat.agent && CLI_ERRORS.contains(&issue_code(&self.workspace_issue)) {
            self.workspace_issue = None;
        }
        self.prepare();
        self.dirty = true;
    }

    // Cursor takes seconds to start, so the backend starts it while the user is still typing.
    fn prepare(&mut self) {
        if self.chat.running || self.operation.is_some() || self.workspace_error.is_some() || self.chat.agent != "cursor" {
            return;
        }
        let Some(item) = self.selected().cloned() else { return };
        if !self.workspace_agents.iter().any(|a| a == "cursor") {
            return;
        }
        let Some(agent) = self.agent() else { return };
        if !agent.available || !agent.models.iter().any(|m| m.id == self.chat.model) {
            return;
        }
        let packet = json!({"type":"chat","action":"prepare","chat":self.chat.id,"agent":"cursor","model":self.chat.model,
            "effort":self.chat.effort,"session":self.chat.session,"workspace":{"path":item.path,"identity":item.identity}});
        let key = packet.to_string();
        if self.prepared.as_deref() == Some(key.as_str()) {
            return;
        }
        self.prepared = Some(key);
        (self.outbox)(packet);
    }

    // ---- turns ------------------------------------------------------------------------

    /// Send the user's message. `context` tells the agent which tabs it controls.
    pub fn send(&mut self, text: &str, context: String) {
        let text = text.trim();
        if text.is_empty() || self.chat.running || self.operation.is_some() {
            return;
        }
        if text == "/" {
            self.push(Message::Notice { text: "Type / and choose a command from the menu.".into() });
            return;
        }
        let slash = parse_slash(text);
        let mut skill: Option<String> = None;
        let agent = self.agent().cloned();
        let cursor = self.chat.agent == "cursor";
        let compact = slash.as_ref().is_some_and(|(c, args)| {
            c == "compact"
                && self.chat.agent == "claude"
                && agent.as_ref().is_some_and(|a| a.available && a.commands.iter().any(|x| x == "compact"))
                && args.is_empty()
        });
        if let Some((command, args)) = &slash {
            let known = if cursor { CURSOR_COMMANDS } else { BUILT_IN };
            if known.contains(&command.as_str()) && !compact {
                self.run_command(command, args);
                return;
            }
            if !compact {
                let scope = self.library_scope();
                let raw = text[1..].split_whitespace().next().unwrap_or("").to_owned();
                if cursor {
                    // Cursor starts its own skills from the text.
                    if CURSOR_TERMINAL.contains(&command.as_str()) && !self.library.skills.iter().any(|s| s.name == raw) {
                        self.push(Message::Error { text: format!("/{command} works only in Cursor’s terminal.") });
                        return;
                    }
                } else if self.library.is_ready(&scope) {
                    match self.library.find_skill(&raw, &scope) {
                        Some(found) => skill = Some(found.id.clone()),
                        None => {
                            self.push(Message::Error { text: UNKNOWN_COMMAND.into() });
                            return;
                        }
                    }
                } else if let (true, Status::Failed(reason)) = (self.library.is_current(&scope), self.library.status.clone()) {
                    // The next message reads the library again.
                    self.library.invalidate();
                    self.push(Message::Error { text: format!("Could not load skills. {reason}") });
                    return;
                } else {
                    self.ensure_library();
                    self.deferred = Some((text.to_owned(), context));
                    return;
                }
            }
        }
        if agent.as_ref().is_some_and(|a| a.workspace_only) && self.chat.workspace_id.is_none() {
            return;
        }
        if compact && self.chat.session.is_none() {
            self.push(Message::Error { text: "A Claude session is required to use /compact.".into() });
            return;
        }
        if !self.can_send() {
            return;
        }
        let turn = Turn { id: new_id() };
        let mut packet = json!({"type":"chat","action":"send","chat":self.chat.id,"text":text,
            "context":if compact { String::new() } else { context },
            "agent":self.chat.agent,"model":self.chat.model,"effort":self.chat.effort,
            "session":self.chat.session,"turnId":turn.id});
        if compact {
            packet["command"] = json!("compact");
        }
        // Only what the user switched on, and the skill the message starts.
        let mut left_out = 0;
        if !compact && !cursor {
            let mut refs = self.library.stored_refs(&self.library_scope());
            left_out = refs.len().saturating_sub(MCP_LIMIT);
            refs.truncate(MCP_LIMIT);
            if !refs.is_empty() {
                packet["mcp"] = json!(refs.iter().map(|(id, f)| json!({"id":id,"fingerprint":f})).collect::<Vec<_>>());
            }
            if let Some(id) = &skill {
                packet["skill"] = json!({"id":id});
            }
        }
        if let Some(item) = self.selected() {
            packet["workspace"] = json!({"path":item.path,"identity":item.identity});
        }
        self.turn = Some(turn);
        self.chat.running = true;
        self.push(Message::User { text: text.to_owned() });
        if left_out > 0 {
            self.push(Message::Notice {
                text: format!("A message can use {MCP_LIMIT} MCP servers. {left_out} more that are on were left out."),
            });
        }
        (self.outbox)(packet);
    }

    // ---- skills and MCP servers --------------------------------------------------------

    /// What the library depends on in this chat.
    pub fn library_scope(&self) -> Scope {
        let item = self.selected();
        Scope {
            agent: self.chat.agent.clone(),
            workspace_id: self.chat.workspace_id.clone(),
            workspace: item.map(|w| (w.path.clone(), w.identity.clone())),
            identity: item
                .map(|w| w.identity.clone())
                .or_else(|| self.chat.workspace.as_ref().map(|f| f.identity.clone())),
            missing: self.chat.workspace_id.is_some() && item.is_none(),
        }
    }

    /// Read skills and servers once for this agent and folder.
    pub fn ensure_library(&mut self) {
        let scope = self.library_scope();
        self.library.ensure(&scope, &*self.outbox);
    }

    /// Read them again, for the Rescan button.
    pub fn refresh_library(&mut self) {
        let scope = self.library_scope();
        self.library.refresh(&scope, &*self.outbox);
    }

    fn on_library_result(&mut self, message: &Value) {
        let scope = self.library_scope();
        let done = self.library.on_result(message, &scope, &*self.outbox);
        match done {
            // The backend closed Cursor so that it reads the change.
            Done::Toggled => self.prepared = None,
            Done::Listed => {
                if let Some((text, context)) = self.deferred.take() {
                    self.send(&text, context);
                }
            }
            Done::Nothing => {}
        }
        self.save_consent();
    }

    fn save_consent(&mut self) {
        if std::mem::take(&mut self.library.changed) {
            self.dirty = true;
        }
    }

    /// Switch a server on or off. Not while work is in progress.
    pub fn toggle_mcp(&mut self, id: &str, fingerprint: &str, enabled: bool) {
        if self.chat.running || self.operation.is_some() {
            return;
        }
        let scope = self.library_scope();
        self.library.toggle(id, fingerprint, enabled, &scope, &*self.outbox);
        self.save_consent();
    }

    pub fn retry_mcp(&mut self, id: &str) {
        let scope = self.library_scope();
        self.library.retry(id, &scope, &*self.outbox);
    }

    /// Command names the current agent runs itself, so a skill cannot use them.
    pub fn commands(&self) -> &'static [&'static str] {
        if self.chat.agent == "cursor" { CURSOR_COMMANDS } else { BUILT_IN }
    }

    /// What the `/` menu offers for what is typed.
    pub fn suggestions(&self, input: &str) -> Vec<Suggestion> {
        let Some(agent) = self.agent() else { return Vec::new() };
        let skills = self.library.menu_skills(&self.library_scope(), self.commands());
        slash::suggestions(agent, &self.chat.model, input, &skills)
    }

    fn run_command(&mut self, name: &str, args: &str) {
        let agent = self.agent().cloned();
        match name {
            "model" => {
                let models = agent.map(|a| a.models).unwrap_or_default();
                if !models.iter().any(|m| m.id == args) {
                    let text = if models.is_empty() { "No models are available." } else { "Use /model with a model from the menu." };
                    self.push(Message::Error { text: text.into() });
                    return;
                }
                let effort = if self.chat.model == args { self.chat.effort.clone() } else { None };
                let current = self.chat.agent.clone();
                self.choose(&current, args, effort.as_deref());
                let text = format!("Model · {}", self.chat.model);
                self.push(Message::Notice { text });
            }
            "effort" if self.chat.agent == "claude" || self.chat.agent == "cursor" => {
                let model = agent.and_then(|a| a.models.into_iter().find(|m| m.id == self.chat.model));
                match model {
                    Some(m) if args == "default" || m.efforts.iter().any(|e| e == args) => {
                        let (current, id) = (self.chat.agent.clone(), self.chat.model.clone());
                        self.choose(&current, &id, if args == "default" { None } else { Some(args) });
                        let text = format!("Reasoning effort · {}", self.chat.effort.as_deref().unwrap_or("Default"));
                        self.push(Message::Notice { text });
                    }
                    _ => self.push(Message::Error { text: "Use /effort with a reasoning level from the menu.".into() }),
                }
            }
            "new" | "clear"
                if args.is_empty()
                    && (name == "new" && self.chat.agent != "claude" || name == "clear" && self.chat.agent != "codex") =>
            {
                self.new_chat();
            }
            "status" if args.is_empty() && self.chat.agent == "codex" => {
                let parts = [
                    "Codex".to_owned(),
                    self.chat.model.clone(),
                    self.chat.effort.clone().unwrap_or_else(|| "Default reasoning effort".into()),
                    self.selected().map_or("Browser".to_owned(), |w| w.path.clone()),
                    if self.chat.session.is_some() { "Using the current session" } else { "No active session" }.to_owned(),
                ];
                self.push(Message::Notice { text: parts.join(" · ") });
            }
            _ => self.push(Message::Error { text: UNKNOWN_COMMAND.into() }),
        }
        self.dirty = true;
    }

    pub fn stop(&mut self) {
        let Some(turn) = &self.turn else { return };
        (self.outbox)(json!({"type":"chat","action":"stop","chat":self.chat.id,"turnId":turn.id}));
    }

    /// The user's choice goes to the agent that is waiting for it.
    pub fn answer(&mut self, id: &str, answers: Vec<(String, Vec<String>)>, skip: bool) {
        let Some(turn) = &self.turn else { return };
        let plan = self.chat.messages.iter().any(|m| {
            matches!(m, Message::Question { id: q, kind: Some(k), state, .. } if q == id && k == "plan" && state == "pending")
        });
        let chosen: Vec<Value> =
            answers.iter().filter(|(_, o)| !o.is_empty()).map(|(q, o)| json!({"question":q,"options":o})).collect();
        if !skip && !plan && chosen.is_empty() {
            return;
        }
        (self.outbox)(json!({"type":"chat","action":"answer","chat":self.chat.id,"id":id,"answers":chosen,
            "skip":skip,"turnId":turn.id}));
        let found = self
            .chat
            .messages
            .iter_mut()
            .rev()
            .find(|m| matches!(m, Message::Question { id: q, state, .. } if q == id && state == "pending"));
        if let Some(Message::Question { state, answers, .. }) = found {
            *state = if skip { "skipped" } else { "answered" }.into();
            *answers = json!(chosen);
        }
        self.dirty = true;
    }

    /// Start a new conversation in the same folder. A running turn is stopped first.
    pub fn new_chat(&mut self) {
        if self.operation.is_some() || (self.chat.running && self.chat.workspace_id.is_some()) {
            return;
        }
        self.stop();
        self.deferred = None;
        let folder = self.chat.workspace_id.clone();
        self.switch_chat(folder);
    }

    /// Keep a conversation that has something in it, and drop the oldest ones over the limits.
    fn archive(&mut self, chat: &Chat) {
        let Some(title) = chat.title.clone() else { return };
        let mut body = chat.clone();
        body.agents = Vec::new();
        body.running = false;
        body.updated_at = if chat.updated_at == 0 { now_ms() } else { chat.updated_at };
        for m in &mut body.messages {
            match m {
                Message::Tool { state, .. } if state == "running" => *state = "error".into(),
                Message::Question { state, .. } if state == "pending" => *state = "closed".into(),
                _ => {}
            }
        }
        // A chat too large to keep loses its oldest messages first.
        while serde_json::to_vec(&body).map_or(0, |b| b.len() as u64) > HISTORY_BYTES && !body.messages.is_empty() {
            body.messages.drain(..body.messages.len().div_ceil(4));
        }
        body.workspace = chat.workspace.clone();
        let Some(bytes) = self.store.save_archive(&body) else { return };
        let workspace_name = chat
            .workspace_id
            .as_ref()
            .and_then(|id| self.workspaces.iter().find(|w| &w.id == id))
            .map(|w| w.name.clone());
        self.history.retain(|h| h.id != chat.id);
        self.history.push(HistoryEntry {
            id: chat.id.clone(),
            title,
            agent: chat.agent.clone(),
            model: chat.model.clone(),
            workspace_name,
            updated_at: body.updated_at,
            bytes,
        });
        self.history.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        // The chat just archived always stays; the newest of the others fill what is left.
        let mut total = 0;
        let mut keep = Vec::new();
        for entry in std::mem::take(&mut self.history) {
            total += entry.bytes;
            if entry.id == chat.id || (keep.len() < HISTORY_LIMIT && total <= HISTORY_BYTES) {
                keep.push(entry);
            } else {
                self.store.remove_archive(&entry.id);
            }
        }
        self.history = keep;
        self.dirty = true;
    }

    /// Open a saved conversation in place of the current one.
    pub fn open_history(&mut self, id: &str) {
        if self.operation.is_some() || self.chat.running || id == self.chat.id || !self.history.iter().any(|h| h.id == id) {
            return;
        }
        let Some(mut next) = self.store.load_archive(id) else {
            self.history.retain(|h| h.id != id);
            self.workspace_issue = Some(issue(
                "history",
                "Could not open this chat. Its saved messages are missing, so it was removed from History.",
            ));
            self.dirty = true;
            return;
        };
        let previous = self.chat.clone();
        self.archive(&previous);
        // The saved chat finds its folder again by identity, wherever the folder now is.
        let found = next.workspace.as_ref().and_then(|f| self.workspaces.iter().find(|w| w.identity == f.identity)).cloned();
        if let (Some(w), Some(old)) = (&found, &next.workspace) {
            if w.path != old.path {
                next.session = None;
            }
        }
        next.workspace_id = found.as_ref().map(|w| w.id.clone());
        next.workspace = found.map(|w| Folder { path: w.path, identity: w.identity });
        next.agents = previous.agents.clone();
        next.running = false;
        self.history.retain(|h| h.id != id);
        self.store.remove_archive(id);
        self.workspace_error = None;
        self.workspace_issue = None;
        self.chat = next;
        self.turn = None;
        self.prepared = None;
        let (agent, model, effort) = (self.chat.agent.clone(), self.chat.model.clone(), self.chat.effort.clone());
        self.choose(&agent, &model, effort.as_deref());
        (self.outbox)(json!({"type":"browser","action":"end_chat","chat":previous.id}));
        self.need_validation = true;
        self.revalidate();
        self.dirty = true;
    }

    pub fn delete_history(&mut self, id: &str) {
        if self.operation.is_some() || self.chat.running || !self.history.iter().any(|h| h.id == id) {
            return;
        }
        self.history.retain(|h| h.id != id);
        self.store.remove_archive(id);
        self.dirty = true;
    }

    fn switch_chat(&mut self, workspace_id: Option<String>) {
        let previous_chat = self.chat.clone();
        self.archive(&previous_chat);
        let previous = self.chat.id.clone();
        let mut next = Chat::fresh(Some(&self.chat), workspace_id.clone());
        if workspace_id == self.chat.workspace_id {
            next.workspace = self.chat.workspace.clone();
        } else {
            self.workspace_error = None;
        }
        if let Some(item) = workspace_id.as_ref().and_then(|id| self.workspaces.iter().find(|w| &w.id == id)) {
            next.workspace = Some(Folder { path: item.path.clone(), identity: item.identity.clone() });
        }
        self.chat = next;
        self.turn = None;
        self.prepared = None;
        let (agent, model, effort) = (self.chat.agent.clone(), self.chat.model.clone(), self.chat.effort.clone());
        self.choose(&agent, &model, effort.as_deref());
        (self.outbox)(json!({"type":"browser","action":"end_chat","chat":previous}));
        self.prepare();
        self.dirty = true;
    }

    // ---- folders ----------------------------------------------------------------------

    fn request(&mut self, operation: Operation, packet: Value) {
        let id = new_id();
        let mut packet = packet;
        packet["type"] = json!("workspace");
        packet["requestId"] = json!(id);
        self.operation = Some((id, operation));
        self.workspace_issue = None;
        (self.outbox)(packet);
    }

    /// Choose a folder in the system dialog.
    pub fn pick_workspace(&mut self) {
        if self.operation.is_some() || self.chat.running {
            return;
        }
        self.request(Operation::Pick, json!({"action":"pick"}));
    }

    /// Use a folder typed by path, on systems without a folder dialog.
    pub fn enter_workspace(&mut self, path: &str) {
        let path = path.trim();
        if self.operation.is_some() || self.chat.running || path.is_empty() || !self.workspace_path {
            return;
        }
        self.request(Operation::Enter, json!({"action":"validate","path":path}));
    }

    pub fn select_workspace(&mut self, id: Option<&str>) {
        if self.operation.is_some() || self.chat.running {
            return;
        }
        match id {
            Some(id) => {
                if let Some(item) = self.workspaces.iter().find(|w| w.id == id).cloned() {
                    self.begin_validate(item, true);
                }
            }
            None if self.chat.workspace_id.is_some() => {
                if self.chat.messages.is_empty() {
                    self.switch_chat(None);
                } else {
                    self.confirm = Some(Confirm { workspace_id: None, remove: false });
                }
            }
            None => {}
        }
    }

    fn begin_validate(&mut self, item: Workspace, switch_to: bool) {
        let path = item.path.clone();
        self.request(Operation::Validate { item, switch_to }, json!({"action":"validate","path":path}));
    }

    pub fn remove_workspace(&mut self, id: &str) {
        if self.operation.is_some() || self.chat.running || !self.workspaces.iter().any(|w| w.id == id) {
            return;
        }
        if self.chat.workspace_id.as_deref() == Some(id) && !self.chat.messages.is_empty() {
            self.confirm = Some(Confirm { workspace_id: Some(id.to_owned()), remove: true });
            return;
        }
        self.remove_now(id);
    }

    fn remove_now(&mut self, id: &str) {
        self.workspaces.retain(|w| w.id != id);
        if self.chat.workspace_id.as_deref() == Some(id) {
            self.switch_chat(None);
        }
        self.dirty = true;
    }

    /// The user's answer to a question from `confirm`.
    pub fn resolve_confirm(&mut self, accept: bool) {
        let Some(confirm) = self.confirm.take() else { return };
        if !accept {
            return;
        }
        if confirm.remove {
            if let Some(id) = confirm.workspace_id {
                self.remove_now(&id);
            }
        } else {
            self.switch_chat(confirm.workspace_id);
        }
    }

    fn on_workspace_result(&mut self, packet: &Value) {
        match &self.operation {
            Some((id, _)) if packet["requestId"].as_str() == Some(id.as_str()) => {}
            _ => return,
        }
        let (_, operation) = self.operation.take().unwrap();
        let status = packet["status"].as_str().unwrap_or("");
        let failure = || {
            let e = &packet["error"];
            issue(
                e["code"].as_str().unwrap_or("workspace_error"),
                e["message"].as_str().unwrap_or("Could not validate the folder."),
            )
        };
        match operation {
            Operation::Pick | Operation::Enter => {
                if status == "cancelled" {
                    return;
                }
                if status != "selected" {
                    self.workspace_issue = Some(failure());
                    return;
                }
                let directory = &packet["directory"];
                self.adopt(directory["path"].as_str().unwrap_or(""), directory["identity"].as_str().unwrap_or(""));
            }
            Operation::Validate { item, switch_to } => {
                let problem = if status != "selected" {
                    Some(failure())
                } else if packet["directory"]["identity"].as_str() != Some(item.identity.as_str()) {
                    Some(issue("identity_changed", "The folder has changed. Select the workspace again."))
                } else {
                    None
                };
                if self.chat.workspace_id.as_deref() == Some(item.id.as_str()) {
                    self.workspace_error = problem.clone();
                }
                if let Some(problem) = problem {
                    self.workspace_issue = Some(problem);
                } else if switch_to && self.chat.workspace_id.as_deref() != Some(item.id.as_str()) {
                    if self.chat.messages.is_empty() {
                        self.switch_chat(Some(item.id));
                    } else {
                        self.confirm = Some(Confirm { workspace_id: Some(item.id), remove: false });
                    }
                }
            }
        }
        self.revalidate();
    }

    fn adopt(&mut self, path: &str, identity: &str) {
        let existing = self.workspaces.iter().position(|w| w.identity == identity);
        let id = existing.map_or_else(new_id, |i| self.workspaces[i].id.clone());
        let item = Workspace { id: id.clone(), name: folder_name(path), path: path.to_owned(), identity: identity.to_owned() };
        match existing {
            Some(i) => self.workspaces[i] = item,
            None => self.workspaces.push(item),
        }
        self.dirty = true;
        if self.chat.workspace_id.as_deref() == Some(id.as_str()) {
            self.workspace_error = None;
        } else if self.chat.messages.is_empty() {
            self.switch_chat(Some(id));
        } else {
            self.confirm = Some(Confirm { workspace_id: Some(id), remove: false });
        }
    }

    // ---- saving -----------------------------------------------------------------------

    /// Write what changed. Called once per frame.
    pub fn flush(&mut self) {
        if !self.dirty {
            return;
        }
        self.dirty = false;
        let mut chat = self.chat.clone();
        let len = chat.messages.len();
        if len > 300 {
            chat.messages.drain(..len - 300);
        }
        chat.workspace = self.selected().map(|w| Folder { path: w.path.clone(), identity: w.identity.clone() }).or(chat.workspace);
        self.store.save(&Saved {
            chat: Some(chat),
            workspaces: self.workspaces.clone(),
            history: self.history.clone(),
            mcp_enabled: self.library.consent.clone(),
        });
    }
}

fn folder_name(path: &str) -> String {
    let bytes = path.as_bytes();
    if bytes.len() == 3 && bytes[1] == b':' && matches!(bytes[2], b'\\' | b'/') {
        return path.to_owned();
    }
    path.split(['/', '\\']).rfind(|s| !s.is_empty()).unwrap_or(path).to_owned()
}

fn parse_slash(text: &str) -> Option<(String, String)> {
    let rest = text.strip_prefix('/')?;
    let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
    let name = &rest[..end];
    let valid = name.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'));
    valid.then(|| (name.to_lowercase(), rest[end..].trim().to_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, rc::Rc};

    fn model() -> (Model, Rc<RefCell<Vec<Value>>>) {
        let sent = Rc::new(RefCell::new(Vec::new()));
        let log = Rc::clone(&sent);
        let dir = std::env::temp_dir().join(format!("zic-model-{}-{}", std::process::id(), new_id()));
        let mut m = Model::new(Store::new(dir), Box::new(move |v| log.borrow_mut().push(v)));
        m.on_backend(&json!({"type":"ready","capabilities":{"workspace":1,"workspaceAgents":["claude","codex","cursor"]}}));
        let agents = json!([
            {"name":"claude","label":"Claude","available":true,"models":[{"id":"haiku","efforts":["low","high"]}],"commands":["compact"]},
            {"name":"codex","label":"Codex","available":true,"models":[{"id":"gpt","efforts":[]}],"commands":[]}
        ]);
        let chat = m.chat.id.clone();
        m.on_chat_event(&chat, &json!({"type":"agents","agents":agents}), None);
        (m, sent)
    }

    fn turn_event(m: &mut Model, event: Value) {
        let (chat, turn) = (m.chat.id.clone(), m.turn.as_ref().map(|t| t.id.clone()));
        m.on_chat_event(&chat, &event, turn.as_deref());
    }

    #[test]
    fn a_turn_streams_into_one_assistant_message_and_ends() {
        let (mut m, sent) = model();
        m.send("hello", "ctx".into());
        let packet = sent.borrow().last().unwrap().clone();
        assert_eq!(
            (packet["action"].as_str(), packet["text"].as_str(), packet["context"].as_str()),
            (Some("send"), Some("hello"), Some("ctx"))
        );
        assert!(m.is_running() && !m.can_send());
        turn_event(&mut m, json!({"type":"delta","text":"Hi "}));
        turn_event(&mut m, json!({"type":"delta","text":"there"}));
        turn_event(&mut m, json!({"type":"tool","id":"t1","name":"snapshot","input":{}}));
        turn_event(&mut m, json!({"type":"tool_result","id":"t1","ok":true,"text":"done"}));
        turn_event(&mut m, json!({"type":"done","ms":5}));
        turn_event(&mut m, json!({"type":"end"}));
        assert!(!m.is_running());
        let roles: Vec<&str> = m
            .chat
            .messages
            .iter()
            .map(|x| match x {
                Message::User { .. } => "user",
                Message::Assistant { .. } => "assistant",
                Message::Tool { .. } => "tool",
                Message::Meta { .. } => "meta",
                _ => "other",
            })
            .collect();
        assert_eq!(roles, ["user", "assistant", "tool", "meta"]);
        assert!(matches!(&m.chat.messages[1], Message::Assistant { text, closed: true } if text == "Hi there"));
        assert_eq!(m.chat.title.as_deref(), Some("hello"));
    }

    #[test]
    fn a_turn_shows_how_much_of_the_context_the_session_uses() {
        let (mut m, _) = model();
        m.send("hello", String::new());
        turn_event(&mut m, json!({"type":"done","ms":5,"context":{"used":86_000,"window":258_400}}));
        let Some(Message::Meta { context, .. }) = m.chat.messages.last() else { panic!("no meta") };
        assert_eq!(*context, Some((86_000, 258_400)));
        assert_eq!(context_share(86_000, 258_400), "context 33%");
        assert_eq!(context_share(3_000, 1_000_000), "context <1%");
        assert_eq!(context_share(300_000, 258_400), "context 100%");
    }

    #[test]
    fn a_full_session_is_dropped_so_the_next_message_starts_a_new_one() {
        let (mut m, sent) = model();
        m.send("first", String::new());
        turn_event(&mut m, json!({"type":"session","id":"s1"}));
        turn_event(&mut m, json!({"type":"done","session":"s1"}));
        turn_event(&mut m, json!({"type":"end"}));
        m.send("second", String::new());
        turn_event(&mut m, json!({"type":"error","code":"context_full","message":"Prompt is too long"}));
        turn_event(&mut m, json!({"type":"done","ok":false}));
        turn_event(&mut m, json!({"type":"end"}));
        assert!(m.chat.session.is_none());
        assert!(m.chat.messages.iter().any(|x| matches!(x, Message::Notice { text } if text.contains("new session"))));
        m.send("third", String::new());
        assert!(sent.borrow().last().unwrap()["session"].is_null());
    }

    #[test]
    fn events_for_another_turn_are_ignored() {
        let (mut m, _) = model();
        m.send("go", String::new());
        let chat = m.chat.id.clone();
        m.on_chat_event(&chat, &json!({"type":"delta","text":"stale"}), Some("old-turn"));
        assert_eq!(m.chat.messages.len(), 1);
    }

    #[test]
    fn slash_commands_change_settings_without_a_turn() {
        let (mut m, sent) = model();
        let before = sent.borrow().len();
        m.send("/effort high", String::new());
        assert_eq!(m.chat.effort.as_deref(), Some("high"));
        m.send("/model nope", String::new());
        assert!(matches!(m.chat.messages.last(), Some(Message::Error { .. })));
        assert!(!m.is_running());
        assert_eq!(sent.borrow().len(), before, "a command is not sent to the agent");
    }

    fn answer_library(m: &mut Model, sent: &Rc<RefCell<Vec<Value>>>, skills: Value) {
        let list = sent.borrow().iter().find(|p| p["type"] == "library" && p["action"] == "list").cloned().unwrap();
        let server = json!({"id":"global:db","scope":"global","name":"db","transport":"stdio","summary":"x","detail":"x",
            "fingerprint":"a".repeat(64),"supported":true,"reason":null,"source":"s"});
        m.on_backend(&json!({"type":"library_result","requestId":list["requestId"],"status":"ok","library":{
            "agent":"claude","workspace":{"status":"none"},"sources":{},"problems":[],"mcp":[server],"skills":skills}}));
    }

    #[test]
    fn a_skill_command_waits_for_the_library_and_goes_with_the_servers_turned_on() {
        let (mut m, sent) = model();
        m.library.consent.insert("claude||global:db".into(), "a".repeat(64));
        m.send("/review the diff", "ctx".into());
        assert!(!m.is_running() && !m.can_send(), "the message waits while skills load");
        answer_library(&mut m, &sent, json!([{"id":"global:review","scope":"global","name":"review","description":"","path":"p"}]));
        let packet = sent.borrow().iter().rev().find(|p| p["action"] == "send").cloned().unwrap();
        assert_eq!((packet["text"].as_str(), packet["skill"]["id"].as_str()), (Some("/review the diff"), Some("global:review")));
        assert_eq!(packet["mcp"], json!([{"id":"global:db","fingerprint":"a".repeat(64)}]));
        assert!(m.is_running());
    }

    #[test]
    fn a_command_nobody_defines_is_refused_after_the_library_is_read() {
        let (mut m, sent) = model();
        m.send("/nothing", String::new());
        answer_library(&mut m, &sent, json!([]));
        assert!(matches!(m.chat.messages.last(), Some(Message::Error { text }) if text.contains("unavailable")));
        assert!(!sent.borrow().iter().any(|p| p["action"] == "send"));
    }

    #[test]
    fn a_server_turned_on_stays_on_after_a_restart() {
        let (mut m, sent) = model();
        m.ensure_library();
        answer_library(&mut m, &sent, json!([]));
        m.toggle_mcp("global:db", &"a".repeat(64), true);
        m.flush();
        let saved = m.store.load();
        assert_eq!(saved.mcp_enabled.get("claude||global:db"), Some(&"a".repeat(64)));
    }

    #[test]
    fn stop_names_the_running_turn_and_a_new_chat_ends_the_old_one() {
        let (mut m, sent) = model();
        m.send("go", String::new());
        let turn = m.turn.as_ref().unwrap().id.clone();
        m.stop();
        let stop = sent.borrow().last().unwrap().clone();
        assert_eq!((stop["action"].as_str(), stop["turnId"].as_str()), (Some("stop"), Some(turn.as_str())));
        let old = m.chat.id.clone();
        turn_event(&mut m, json!({"type":"end"}));
        m.new_chat();
        assert_ne!(m.chat.id, old);
        assert!(m.chat.messages.is_empty());
        assert_eq!(sent.borrow().iter().filter(|p| p["action"] == "end_chat" && p["chat"] == old.as_str()).count(), 1);
    }

    #[test]
    fn choosing_a_folder_asks_before_leaving_a_conversation() {
        let (mut m, sent) = model();
        m.pick_workspace();
        let request = sent.borrow().last().unwrap().clone();
        assert_eq!(request["action"], "pick");
        let reply = json!({"type":"workspace_result","requestId":request["requestId"],"status":"selected",
            "directory":{"path":"D:\\work\\proj","identity":"id-1"}});
        m.on_backend(&reply);
        assert_eq!(m.workspaces.len(), 1);
        assert_eq!(m.workspaces[0].name, "proj");
        assert_eq!(m.chat.workspace_id.as_deref(), Some(m.workspaces[0].id.as_str()), "an empty chat moves at once");
        m.push(Message::User { text: "hi".into() });
        m.select_workspace(None);
        assert!(m.confirm.is_some(), "a chat with messages asks first");
        m.resolve_confirm(true);
        assert!(m.chat.workspace_id.is_none() && m.chat.messages.is_empty());
    }

    #[test]
    fn a_question_is_answered_through_the_running_turn() {
        let (mut m, sent) = model();
        m.send("go", String::new());
        turn_event(
            &mut m,
            json!({"type":"question","id":"q1","kind":"question",
                "questions":[{"id":"a","prompt":"Which?","options":[{"id":"x","label":"X"}]}]}),
        );
        m.answer("q1", vec![("a".into(), vec!["x".into()])], false);
        let packet = sent.borrow().last().unwrap().clone();
        assert_eq!(packet["action"], "answer");
        assert_eq!(packet["answers"][0]["options"][0], "x");
        assert!(matches!(m.chat.messages.last(), Some(Message::Question { state, .. }) if state == "answered"));
    }

    #[test]
    fn a_finished_chat_is_kept_and_can_be_opened_again() {
        let (mut m, _) = model();
        m.send("first question", String::new());
        turn_event(&mut m, json!({"type":"delta","text":"answer"}));
        turn_event(&mut m, json!({"type":"end"}));
        let first = m.chat.id.clone();
        m.new_chat();
        assert_eq!(m.history.len(), 1, "the finished chat is archived");
        assert_eq!((m.history[0].id.as_str(), m.history[0].title.as_str()), (first.as_str(), "first question"));
        m.new_chat();
        assert_eq!(m.history.len(), 1, "an empty chat is not kept");
        m.send("second", String::new());
        turn_event(&mut m, json!({"type":"end"}));
        let second = m.chat.id.clone();
        m.open_history(&first);
        assert_eq!(m.chat.id, first);
        assert_eq!(m.chat.messages.len(), 2);
        assert!(m.history.iter().any(|h| h.id == second), "the chat left behind is archived");
        assert!(!m.history.iter().any(|h| h.id == first), "an open chat is not listed twice");
        m.delete_history(&second);
        assert!(m.history.is_empty());
    }

    #[test]
    fn folder_names_come_from_the_last_path_part() {
        assert_eq!(folder_name("D:\\work\\proj\\"), "proj");
        assert_eq!(folder_name("/home/u/code"), "code");
        assert_eq!(folder_name("C:\\"), "C:\\");
    }
}
