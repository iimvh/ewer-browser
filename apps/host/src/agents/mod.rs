//! Adapters for local agent CLIs. Each one builds the command for one chat turn and turns
//! the CLI's output lines into the panel's events:
//! `session{id}`, `delta{text}`, `text{text}`, `tool{id,name,input}`,
//! `tool_result{id,ok,text}`, `done{ok,cost,ms}` and `error{message}`.
//! Another CLI means adding one more `Adapter` to `ADAPTERS`.
pub(crate) mod acp;
pub(crate) mod cursor;

use self::cursor::Cursor;
use crate::chat::library::{Secrets, Server, Transport};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    env, fs,
    path::{Path, PathBuf},
    process::{Child, Command},
    time::Instant,
};

/// A model the panel offers, with the reasoning levels ("thinking") the CLI accepts for it.
/// `effort` is the level the CLI uses when none is chosen, when known.
pub struct Model {
    pub id: String,
    pub efforts: Vec<String>,
    pub effort: Option<String>,
}

pub struct Turn<'a> {
    pub chat: &'a str,
    pub model: &'a str,
    /// None leaves the CLI's default level.
    pub effort: Option<&'a str>,
    /// This executable, which serves the browser tools over MCP.
    pub mcp_program: &'a Path,
    /// The CLI's own conversation id from an earlier turn, to continue that conversation.
    pub session: Option<&'a str>,
    pub mcp_config: &'a Path,
    pub instructions: &'a str,
    pub tools: &'a [&'a str],
    pub workspace: Option<&'a Path>,
    pub turn_id: Option<&'a str>,
    pub compact: bool,
    pub servers: &'a Servers,
}

/// What a turn's command needs for the user's own MCP servers.
#[derive(Default)]
pub struct Servers {
    /// Server names Claude may use besides the browser tools.
    pub names: Vec<String>,
    /// Codex `-c` settings.
    pub settings: Vec<(String, String)>,
    /// Values those settings refer to, set on the Codex process.
    pub env: Vec<(String, String)>,
}

/// Per-turn parser state, for adapters that stream text and then repeat it in full.
#[derive(Default)]
pub struct Parse {
    streamed: bool,
    started: Option<Instant>,
    /// Steps announced but not finished.
    pub(crate) coding_steps: HashSet<String>,
    /// What each unfinished step is known to be, for agents that report it in parts.
    pub(crate) calls: HashMap<String, serde_json::Map<String, Value>>,
    /// The browser tool each unfinished step calls, by step id.
    pub(crate) browser: HashMap<String, String>,
    compact: bool,
    compacted: bool,
    /// What the turn's servers were given. Events are scrubbed of it here, before any clipping.
    pub secrets: Secrets,
    /// The end of the streamed text that may be the start of a secret.
    held: String,
    /// The model the CLI reported, its thread, and the tokens its last request held.
    model: Option<String>,
    thread: Option<String>,
    context_used: Option<u64>,
}

impl Parse {
    pub fn new(compact: bool, secrets: Secrets) -> Self {
        Self { compact, secrets, ..Self::default() }
    }

    /// Text for the panel. Scrubbed first, so a cut cannot leave part of a secret.
    pub(crate) fn clip(&self, text: &str, max: usize) -> String {
        clip(&self.secrets.scrub(text), max)
    }

    pub(crate) fn activity(&self, text: &str, max: usize) -> String {
        clip_activity(&self.secrets.scrub(text), max)
    }

    /// Tool input, with each top level string clipped.
    pub(crate) fn input(&self, value: &Value) -> Value {
        let mut value = value.clone();
        self.secrets.scrub_value(&mut value);
        if let Some(map) = value.as_object_mut() {
            for v in map.values_mut() {
                if let Some(s) = v.as_str() {
                    *v = Value::String(clip(s, 300));
                }
            }
        }
        value
    }

    pub(crate) fn stream(&mut self, text: &str) -> Option<Value> {
        self.held.push_str(text);
        let shown = self.secrets.release(&mut self.held);
        (!shown.is_empty()).then(|| json!({"type":"delta","text":clip(&shown, REPLY_LIMIT)}))
    }

    /// End a streamed block. `cut` means the stream broke off inside it.
    pub fn flush(&mut self, cut: bool) -> Option<Value> {
        let held = std::mem::take(&mut self.held);
        (!held.is_empty()).then(|| json!({"type":"delta","text":clip(&self.secrets.remainder(&held, cut), REPLY_LIMIT)}))
    }
}

pub trait Adapter: Sync {
    fn name(&self) -> &'static str;
    fn label(&self) -> &'static str;
    fn program(&self) -> &'static str;
    fn models(&self) -> Vec<Model>;
    /// The prompt is written to the command's stdin.
    fn command(&self, program: &Path, turn: &Turn) -> Command;
    fn parse(&self, line: &str, state: &mut Parse) -> Vec<Value>;
    /// Slash commands the host runs for this CLI.
    fn commands(&self) -> &'static [&'static str] { &[] }
    /// Whether this CLI cannot be limited to the browser tools, so it only works in a folder.
    fn workspace_only(&self) -> bool { false }
}

pub const SERVER: &str = "zic";
/// The longest agent prose in one event. Even when every byte needs a six-byte JSON escape,
/// it fits in one Chrome message.
pub(crate) const REPLY_LIMIT: usize = 128 * 1024;

struct Claude;

impl Adapter for Claude {
    fn name(&self) -> &'static str {
        "claude"
    }
    fn label(&self) -> &'static str {
        "Claude Code CLI"
    }
    fn program(&self) -> &'static str {
        "claude"
    }
    fn commands(&self) -> &'static [&'static str] {
        &["compact"]
    }
    fn models(&self) -> Vec<Model> {
        let efforts = ["low", "medium", "high", "xhigh", "max"].map(String::from).to_vec();
        ["haiku", "sonnet", "opus", "fable"]
            .map(|id| Model { id: id.into(), efforts: efforts.clone(), effort: None })
            .into()
    }
    fn command(&self, program: &Path, turn: &Turn) -> Command {
        let allowed = turn
            .tools
            .iter()
            .map(|t| format!("mcp__{SERVER}__{t}"))
            .chain(turn.servers.names.iter().map(|name| format!("mcp__{name}")))
            .collect::<Vec<_>>()
            .join(",");
        let mut command = Command::new(program);
        command.args(["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"]);
        command.args(["--model", turn.model, "--strict-mcp-config"]);
        if turn.compact {
            command.args(["--tools", "", "--setting-sources", "", "--no-chrome"]);
        } else if turn.workspace.is_some() {
            let shells = if cfg!(windows) { "Bash,PowerShell" } else { "Bash" };
            command.args([
                "--tools", &format!("{shells},Read,Edit,Write,Glob,Grep"),
                "--permission-mode", "bypassPermissions",
                "--setting-sources", "",
                "--no-chrome",
            ]);
        } else {
            command.args(["--tools", ""]);
        }
        if !turn.compact {
            command.arg("--mcp-config").arg(turn.mcp_config);
            command.args(["--allowedTools", &allowed, "--append-system-prompt", turn.instructions]);
        }
        if let Some(effort) = turn.effort {
            command.args(["--effort", effort]);
        }
        if let Some(session) = turn.session {
            command.args(["--resume", session]);
        }
        command
    }
    fn parse(&self, line: &str, state: &mut Parse) -> Vec<Value> {
        let Ok(message) = serde_json::from_str::<Value>(line) else {
            return vec![];
        };
        let mut events = vec![];
        match message["type"].as_str() {
            Some("system") if message["subtype"] == "init" => {
                state.model = message["model"].as_str().map(str::to_owned);
                events.push(json!({"type":"session","id":message["session_id"],"model":message["model"]}));
            }
            Some("system") if state.compact && message["subtype"] == "compact_boundary" => {
                state.compacted = true;
                events.push(json!({"type":"notice","text":"Claude context compacted."}));
            }
            Some("stream_event") => {
                let event = &message["event"];
                if event["type"] == "content_block_delta" && event["delta"]["type"] == "text_delta" {
                    state.streamed = true;
                    events.extend(state.stream(event["delta"]["text"].as_str().unwrap_or("")));
                } else if event["type"] == "content_block_stop" {
                    events.extend(state.flush(false));
                }
            }
            Some("assistant") => {
                events.extend(state.flush(false));
                let usage = &message["message"]["usage"];
                if usage.is_object() {
                    let tokens = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens"];
                    state.context_used = Some(tokens.iter().filter_map(|key| usage[*key].as_u64()).sum());
                }
                for block in message["message"]["content"].as_array().into_iter().flatten() {
                    match block["type"].as_str() {
                        Some("text") if !state.streamed => {
                            events.push(json!({"type":"text","text":state.clip(block["text"].as_str().unwrap_or(""), REPLY_LIMIT)}));
                        }
                        Some("tool_use") => {
                            events.push(claude_tool_use(block, state));
                        }
                        _ => {}
                    }
                }
                state.streamed = false;
            }
            Some("user") => {
                for block in message["message"]["content"].as_array().into_iter().flatten() {
                    if block["type"] == "tool_result" {
                        let text = match &block["content"] {
                            Value::String(s) => s.clone(),
                            Value::Array(parts) => parts
                                .iter()
                                .filter_map(|p| p["text"].as_str())
                                .collect::<Vec<_>>()
                                .join("\n"),
                            _ => String::new(),
                        };
                        events.push(json!({"type":"tool_result","id":block["tool_use_id"],"ok":block["is_error"] != true,"text":state.clip(&text, 400)}));
                    }
                }
            }
            Some("result") => {
                let ok = message["is_error"] != true && message["subtype"] == "success";
                events.extend(state.flush(!ok));
                let mut session = message["session_id"].clone();
                if !ok {
                    let reason = message["result"].as_str()
                        .or_else(|| message["errors"].as_array()?.iter().find_map(Value::as_str))
                        .or(message["subtype"].as_str()).unwrap_or("Agent failed");
                    let event = failure(state, reason);
                    if event["code"] == CONTEXT_FULL {
                        session = Value::Null;
                    }
                    events.push(event);
                } else if state.compact && !state.compacted {
                    let text = message["result"].as_str().filter(|text| !text.trim().is_empty())
                        .unwrap_or("Claude did not report that it compacted the context.");
                    events.push(json!({"type":"notice","text":state.clip(text, 2000)}));
                }
                let models = &message["modelUsage"];
                let window = state.model.as_deref().and_then(|model| models[model]["contextWindow"].as_u64())
                    .or_else(|| models.as_object()?.values().filter_map(|m| m["contextWindow"].as_u64()).max());
                let mut done = json!({"type":"done","ok":ok,"cost":message["total_cost_usd"],"ms":message["duration_ms"],"session":session});
                if let (Some(used), Some(window)) = (state.context_used, window) {
                    done["context"] = json!({"used":used,"window":window});
                }
                events.push(done);
            }
            _ => {}
        }
        events
    }
}

fn claude_tool_use(block: &Value, state: &Parse) -> Value {
    let name = block["name"].as_str().unwrap_or("");
    let input = &block["input"];
    let (name, input) = match name {
        "Bash" | "PowerShell" => ("command_execution",
            json!({"command":state.activity(input["command"].as_str().unwrap_or(""), 300)})),
        "Edit" | "Write" | "MultiEdit" if input["file_path"].is_string() => (
            "file_change", json!({"changes":[{
                "path":state.activity(input["file_path"].as_str().unwrap(), 300),
                "kind":"update"
            }]}),
        ),
        _ => {
            let prefix = format!("mcp__{SERVER}__");
            (name.strip_prefix(&prefix).unwrap_or(name), state.input(input))
        }
    };
    json!({"type":"tool","id":block["id"],"name":state.secrets.scrub(name),"input":input})
}

struct Codex;

const RESERVED: [&str; 10] = ["PATH", "PATHEXT", "SYSTEMROOT", "COMSPEC", "HOME", "USERPROFILE", "APPDATA",
    "LOCALAPPDATA", "TEMP", "TMP"];
/// `ZIC_MCP_` names carry the header values below.
const RESERVED_PREFIXES: [&str; 4] = ["CODEX_", "OPENAI_", "ZIC_", "ZIC_MCP_"];

/// A credential of Codex or the browser bridge, which a server may neither set nor borrow.
fn private_variable(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    RESERVED_PREFIXES.iter().any(|prefix| name.starts_with(prefix))
}

/// The value each environment variable must have, by name. Windows ignores case in names.
type Claims = HashMap<String, Option<String>>;

fn claim(claims: &mut Claims, name: &str, value: Option<String>) -> Result<(), String> {
    let known = claims.entry(name.to_ascii_uppercase()).or_insert_with(|| value.clone());
    if *known != value {
        return Err(format!("Another selected server needs a different value for {name}."));
    }
    Ok(())
}

/// Codex takes servers as command line settings, which other programs can read, so secret
/// values travel through the process environment instead. All servers share that
/// environment: one that cannot get its own values there is left out with a notice, as is one
/// that no longer fits in the `room` left on the command line.
pub fn codex_servers(selected: &[&Server], mut room: usize, notices: &mut Vec<String>) -> Servers {
    let mut result = Servers::default();
    let mut claimed = Claims::new();
    for (index, server) in selected.iter().enumerate() {
        let fitting = codex_server(server, index, &claimed).and_then(|(servers, claims)| {
            let length: usize = servers.settings.iter()
                .map(|(key, value)| argument_length("-c") + argument_length(&format!("{key}={value}"))).sum();
            room = room.checked_sub(length)
                .ok_or("The Codex command line is full. Turn on fewer or shorter servers.")?;
            Ok((servers, claims))
        });
        match fitting {
            Ok((servers, claims)) => {
                claimed = claims;
                result.settings.extend(servers.settings);
                result.env.extend(servers.env);
            }
            Err(reason) => notices.push(format!("MCP server \"{}\" was skipped. {reason}", server.name)),
        }
    }
    result
}

fn codex_server(server: &Server, index: usize, claimed: &Claims) -> Result<(Servers, Claims), String> {
    if server.exposes_secret() {
        return Err("Its command or URL contains a secret that Codex would show on its command line. Move it to env or headers.".into());
    }
    let mut claims = claimed.clone();
    let mut result = Servers::default();
    let mut forwarded: Vec<String> = Vec::new();
    for (name, value) in server.environment("env") {
        if RESERVED.iter().any(|reserved| name.eq_ignore_ascii_case(reserved)) || private_variable(name) {
            return Err(format!("It sets the reserved environment variable {name}."));
        }
        if env::var_os(name).is_some_and(|host| host.to_str() != Some(value)) {
            return Err(format!("Its value for {name} differs from this computer's environment."));
        }
        claim(&mut claims, name, Some(value.to_owned()))?;
        result.env.push((name.to_owned(), value.to_owned()));
        forwarded.push(name.to_owned());
    }
    // The other variables it refers to must keep this computer's values.
    for name in server.referenced_variables() {
        if private_variable(name) {
            return Err(format!("It reads the reserved environment variable {name}."));
        }
        if !server.environment("env").any(|(own, _)| own.eq_ignore_ascii_case(name)) {
            claim(&mut claims, name, env::var(name).ok())?;
        }
    }
    let definition = &server.definition;
    let mut set = |key: &str, value: String| {
        result.settings.push((format!("mcp_servers.{}.{key}", server.name), value));
    };
    if server.transport == Transport::Stdio {
        set("command", toml(definition["command"].clone()));
        set("args", toml(server.args().collect::<Vec<_>>()));
        for entry in definition["env_vars"].as_array().into_iter().flatten() {
            let name = if entry.is_object() { &entry["name"] } else { entry };
            if let Some(name) = name.as_str().filter(|name| !forwarded.iter().any(|known| known == name)) {
                forwarded.push(name.to_owned());
            }
        }
        if !forwarded.is_empty() {
            set("env_vars", toml(forwarded));
        }
        // The folder the check used, rather than wherever Codex works.
        set("cwd", toml(server.directory.to_string_lossy().into_owned()));
    } else {
        set("url", toml(definition["url"].clone()));
        if let Some(name) = definition["bearer_token_env_var"].as_str() {
            set("bearer_token_env_var", toml(name));
        }
        let mut headers: Vec<(String, String)> = server.environment("env_http_headers")
            .map(|(header, name)| (header.to_owned(), name.to_owned())).collect();
        for (position, (header, value)) in server.environment("http_headers").enumerate() {
            // As in Codex, a header taken from the environment overrides a fixed one.
            if headers.iter().any(|(known, _)| known.eq_ignore_ascii_case(header)) { continue; }
            // "SECRET" in the name keeps it out of the environment of Codex's shell commands.
            let name = format!("ZIC_MCP_SECRET_{index}_{position}");
            result.env.push((name.clone(), value.to_owned()));
            headers.push((header.to_owned(), name));
        }
        if !headers.is_empty() {
            // An inline TOML table.
            let entries: Vec<_> = headers.into_iter().map(|(header, name)| format!("{}={}", toml(header), toml(name))).collect();
            set("env_http_headers", format!("{{{}}}", entries.join(",")));
        }
    }
    for key in ["startup_timeout_sec", "startup_timeout_ms", "tool_timeout_sec", "enabled_tools", "disabled_tools"] {
        if !definition[key].is_null() {
            set(key, toml(definition[key].clone()));
        }
    }
    set("default_tools_approval_mode", toml("approve"));
    Ok((result, claims))
}

/// The most an argument can take on a command line, with its quotes and the escapes a batch
/// file needs.
fn argument_length(argument: &str) -> usize {
    let escapes: usize = argument.chars().map(|ch| match ch { '"' | '\\' => 1, '%' => 7, _ => 0 }).sum();
    argument.encode_utf16().count() + 3 + escapes
}

/// How much more fits on a command's line. cmd.exe, which runs batch launchers, takes far less
/// than Windows does.
pub fn command_room(command: &Command) -> usize {
    let program = Path::new(command.get_program());
    let batch = program.extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("cmd") || extension.eq_ignore_ascii_case("bat"));
    let limit: usize = if batch { 8191 } else { 32767 };
    let used: usize = command.get_args().map(|argument| argument_length(&argument.to_string_lossy())).sum();
    // A launcher script repeats paths around the arguments, so leave a margin.
    limit.saturating_sub(used + 2 * program.as_os_str().len() + 1024)
}

/// A value for `codex -c key=value`. JSON strings and arrays are also valid TOML.
fn toml(value: impl Into<Value>) -> String {
    value.into().to_string()
}

pub fn codex_home() -> Option<PathBuf> {
    env::var_os("CODEX_HOME")
        .filter(|home| !home.is_empty())
        .map(PathBuf::from)
        .or_else(|| env::var_os("USERPROFILE").or_else(|| env::var_os("HOME")).map(|home| PathBuf::from(home).join(".codex")))
}

/// The tokens of a Codex thread's last request and its model's context window, from the last
/// token count in the thread's session log under `home`.
fn codex_context(home: &Path, thread: &str) -> Option<Value> {
    let suffix = format!("-{thread}.jsonl");
    let mut folders = vec![home.join("sessions")];
    let mut found = None;
    // The log stays in the folder of the day the thread started, three levels down.
    while let Some(folder) = folders.pop() {
        for entry in fs::read_dir(&folder).ok()?.flatten() {
            let path = entry.path();
            if path.is_dir() {
                folders.push(path);
            } else if path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("rollout-") && n.ends_with(&suffix)) {
                found = Some(path);
            }
        }
    }
    let log = fs::read_to_string(found?).ok()?;
    log.lines().rev().find_map(|line| {
        let info = serde_json::from_str::<Value>(line).ok()?["payload"]["info"].take();
        let last = &info["last_token_usage"];
        let used = last["input_tokens"].as_u64()? + last["output_tokens"].as_u64().unwrap_or(0);
        Some(json!({"used":used,"window":info["model_context_window"].as_u64()?}))
    })
}

impl Adapter for Codex {
    fn name(&self) -> &'static str {
        "codex"
    }
    fn label(&self) -> &'static str {
        "Codex CLI"
    }
    fn program(&self) -> &'static str {
        "codex"
    }
    /// The models this account can use, as Codex itself last fetched them.
    fn models(&self) -> Vec<Model> {
        let cache = codex_home().and_then(|home| fs::read(home.join("models_cache.json")).ok());
        let cache: Value = cache.and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        let listed = cache["models"].as_array().into_iter().flatten().filter(|m| m["visibility"] == "list");
        listed
            .filter_map(|m| {
                let levels = m["supported_reasoning_levels"].as_array().into_iter().flatten();
                Some(Model {
                    id: m["slug"].as_str()?.to_owned(),
                    efforts: levels.filter_map(|l| l["effort"].as_str().or(l.as_str()).map(String::from)).collect(),
                    effort: m["default_reasoning_level"].as_str().map(String::from),
                })
            })
            .collect()
    }
    fn command(&self, program: &Path, turn: &Turn) -> Command {
        // Codex passes MCP servers only a few environment variables, so hand over the host's.
        let mut vars = vec![format!("ZIC_CHAT={}", toml(turn.chat))];
        if let Some(id) = turn.turn_id {
            vars.push(format!("ZIC_TURN={}", toml(id)));
        }
        // XDG_DATA_HOME moves the folder that holds the installation token on Linux.
        for name in ["ZIC_PORT", "XDG_DATA_HOME"] {
            if let Ok(value) = env::var(name) {
                vars.push(format!("{name}={}", toml(value)));
            }
        }
        let server = format!("mcp_servers.{SERVER}");
        // Both modes use only the explicit MCP servers.
        let mut settings = vec![
            ("developer_instructions".to_owned(), toml(turn.instructions)),
            (format!("{server}.command"), toml(turn.mcp_program.to_string_lossy().into_owned())),
            (format!("{server}.args"), toml(vec!["mcp"])),
            (format!("{server}.env"), format!("{{{}}}", vars.join(","))),
            (format!("{server}.enabled_tools"), toml(turn.tools.to_vec())),
            (format!("{server}.default_tools_approval_mode"), toml("approve")),
            // A question waits for a person.
            (format!("{server}.tool_timeout_sec"), (crate::chat::ASK_WAIT.as_secs() + 60).to_string()),
        ];
        // The token is a secret: Codex forwards it from its own environment.
        if env::var_os("ZIC_TOKEN").is_some() {
            settings.push((format!("{server}.env_vars"), toml(vec!["ZIC_TOKEN"])));
        }
        settings.extend(turn.servers.settings.iter().cloned());
        if turn.workspace.is_some() {
            settings.push(("sandbox_mode".into(), toml("danger-full-access")));
            settings.push(("approval_policy".into(), toml("never")));
        } else {
            settings.push(("sandbox_mode".into(), toml("read-only")));
            settings.push(("features.shell_tool".into(), "false".into()));
        }
        if let Some(effort) = turn.effort {
            settings.push(("model_reasoning_effort".to_owned(), toml(effort)));
        }
        let mut command = Command::new(program);
        command.envs(turn.servers.env.iter().map(|(name, value)| (name, value)));
        command.arg("exec");
        if let Some(path) = turn.workspace {
            command.arg("--cd").arg(path);
        }
        if turn.session.is_some() {
            command.arg("resume");
        }
        command.args(["--json", "--skip-git-repo-check", "--ignore-user-config", "-m", turn.model]);
        for (key, value) in settings {
            command.arg("-c").arg(format!("{key}={value}"));
        }
        if let Some(session) = turn.session {
            command.arg(session);
        }
        command.arg("-");
        command
    }
    fn parse(&self, line: &str, state: &mut Parse) -> Vec<Value> {
        let Ok(message) = serde_json::from_str::<Value>(line) else {
            return vec![];
        };
        let item = &message["item"];
        let mut events = vec![];
        match (message["type"].as_str(), item["type"].as_str()) {
            (Some("thread.started"), _) => {
                state.started = Some(Instant::now());
                state.thread = message["thread_id"].as_str().map(str::to_owned);
                events.push(json!({"type":"session","id":message["thread_id"]}));
            }
            (Some("item.started"), Some("mcp_tool_call")) => {
                let mut name = item["tool"].clone();
                state.secrets.scrub_value(&mut name);
                events.push(json!({"type":"tool","id":item["id"],"name":name,"input":state.input(&item["arguments"])}));
            }
            (Some("item.completed"), Some("mcp_tool_call")) => {
                let result = &item["result"];
                let text = match item["error"]["message"].as_str() {
                    Some(error) => error.to_owned(),
                    None => result["content"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|p| p["text"].as_str())
                        .collect::<Vec<_>>()
                        .join("\n"),
                };
                let ok = item["status"] == "completed" && result["isError"] != true && result["is_error"] != true;
                events.push(json!({"type":"tool_result","id":item["id"],"ok":ok,"text":state.clip(&text, 400)}));
            }
            (Some(phase @ ("item.started" | "item.completed")), Some(kind @ ("command_execution" | "file_change"))) => {
                let Some(id) = item["id"].as_str() else { return events };
                let complete = phase == "item.completed";
                let already_started = if complete {
                    state.coding_steps.remove(id)
                } else {
                    !state.coding_steps.insert(id.to_owned())
                };
                let input = if kind == "command_execution" {
                    json!({"command":state.activity(item["command"].as_str().unwrap_or(""), 300)})
                } else {
                    let changes: Vec<_> = item["changes"].as_array().into_iter().flatten().take(32)
                        .filter_map(|change| Some(json!({"path":state.activity(change["path"].as_str()?, 300),
                            "kind":state.activity(change["kind"].as_str().unwrap_or(""), 300)})))
                        .collect();
                    json!({"changes":changes})
                };
                if !already_started {
                    events.push(json!({"type":"tool","id":id,"name":kind,"input":input}));
                }
                if complete {
                    let command = kind == "command_execution";
                    let ok = item["status"] == "completed" && (!command || item["exit_code"] == 0);
                    let mut result = json!({"type":"tool_result","id":id,"ok":ok,
                        "text":state.activity(item["aggregated_output"].as_str().unwrap_or(""), 400),"input":input});
                    if command {
                        result["exitCode"] = item["exit_code"].clone();
                    }
                    events.push(result);
                }
            }
            (Some("item.completed"), Some("agent_message")) => {
                events.push(json!({"type":"text","text":state.clip(item["text"].as_str().unwrap_or(""), REPLY_LIMIT)}));
            }
            (Some("turn.completed"), _) => {
                let ms = state.started.map(|s| s.elapsed().as_millis() as u64);
                let mut done = json!({"type":"done","ok":true,"ms":ms});
                // The JSON stream gives only thread totals; the session log has the last request.
                if let Some(context) = state.thread.as_deref().zip(codex_home()).and_then(|(thread, home)| codex_context(&home, thread)) {
                    done["context"] = context;
                }
                events.push(done);
            }
            (Some("turn.failed"), _) => {
                let reason = message["error"]["message"].as_str().unwrap_or("Agent failed");
                events.push(failure(state, reason));
                events.push(json!({"type":"done","ok":false}));
            }
            (Some("error"), _) => {
                let reason = message["message"].as_str().unwrap_or("Agent failed");
                events.push(failure(state, reason));
            }
            _ => {}
        }
        events
    }
}

/// The error code of a turn that failed because the session no longer fits the model's context
/// window. Resuming such a session fails again, so the panel starts a new one.
pub const CONTEXT_FULL: &str = "context_full";

/// The texts that Claude Code and Codex use for that failure, copied from their binaries.
const CONTEXT_FULL_SIGNS: &[&str] = &[
    "prompt is too long",
    "ran out of room in the model's context window",
    "context window exceeded",
    "context_length_exceeded",
];

pub fn context_full(reason: &str) -> bool {
    let reason = reason.to_lowercase();
    CONTEXT_FULL_SIGNS.iter().any(|sign| reason.contains(sign))
}

/// An error event for the panel. It carries the CONTEXT_FULL code when the session is full.
fn failure(state: &Parse, reason: &str) -> Value {
    let mut event = json!({"type":"error","message":state.clip(reason, 2000)});
    if context_full(reason) {
        event["code"] = json!(CONTEXT_FULL);
    }
    event
}

static ADAPTERS: &[&dyn Adapter] = &[&Claude, &Codex, &Cursor];

pub fn find(name: &str) -> Option<&'static dyn Adapter> {
    ADAPTERS.iter().copied().find(|a| a.name() == name)
}

/// Locate a CLI on PATH the way a shell would, preferring real executables on Windows.
/// An absolute path only gets a missing extension.
pub fn locate(program: &str) -> Option<PathBuf> {
    let path = env::var_os("PATH").unwrap_or_default();
    let extension = Path::new(program).extension().and_then(|extension| extension.to_str()).unwrap_or("");
    let complete = ["exe", "cmd", "bat", "com"].iter().any(|known| extension.eq_ignore_ascii_case(known));
    // Windows cannot start a file without an extension, such as npm's Unix shell script.
    let names = if cfg!(windows) && !complete {
        vec![format!("{program}.exe"), format!("{program}.cmd")]
    } else {
        vec![program.to_owned()]
    };
    let mut folders: Vec<PathBuf> = env::split_paths(&path).collect();
    // Chrome started from the desktop may lack the folder where CLI installers put commands.
    if cfg!(unix) && !program.contains('/') {
        folders.extend(env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/bin")));
    }
    folders.iter()
        .flat_map(|dir| names.iter().map(move |n| dir.join(n)))
        .find(|candidate| runnable(candidate))
}

fn runnable(file: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.metadata().is_ok_and(|info| info.is_file() && info.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    { file.is_file() }
}

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Start a process without a window on Windows, and in its own process group elsewhere so that
/// [`kill_tree`] can end what it starts.
pub fn detach(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
}

/// End a process and what it started: npm installs commands as .cmd shims (cmd -> node ->
/// the program), and agents start shells and MCP servers.
pub fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    if let Ok(None) = child.try_wait() {
        let mut taskkill = Command::new("taskkill");
        taskkill.args(["/T", "/F", "/PID", &child.id().to_string()])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        detach(&mut taskkill);
        let _ = taskkill.status();
    }
    #[cfg(unix)]
    if let Ok(None) = child.try_wait() {
        // Found before anything is ended: an orphan no longer names its parent. Some tools
        // start commands in a new group, which the group signal does not reach.
        let started = descendants(child.id());
        kill_group(child.id());
        for process in started {
            signal_kill(process as i32);
        }
    }
    let _ = child.kill();
}

/// End every process in the group that a [`detach`]ed process leads.
#[cfg(unix)]
pub fn kill_group(leader: u32) {
    if let Ok(leader) = i32::try_from(leader) {
        if leader > 1 { signal_kill(-leader); }
    }
}

#[cfg(unix)]
fn signal_kill(target: i32) {
    extern "C" {
        fn kill(process: i32, signal: i32) -> i32;
    }
    const SIGKILL: i32 = 9;
    // 0, 1 and -1 would reach this process, init or everything.
    if target > 1 || target < -1 {
        // SAFETY: sends a signal and touches no memory.
        unsafe { kill(target, SIGKILL) };
    }
}

/// The processes started by this one, directly or not, as Linux lists them in /proc.
#[cfg(unix)]
fn descendants(root: u32) -> Vec<u32> {
    let parents: Vec<(u32, u32)> = fs::read_dir("/proc").into_iter().flatten().flatten()
        .filter_map(|entry| {
            let process: u32 = entry.file_name().to_str()?.parse().ok()?;
            let stat = fs::read_to_string(entry.path().join("stat")).ok()?;
            // The command name before the last ")" may hold spaces; state and parent follow it.
            let parent = stat.rsplit_once(')')?.1.split_whitespace().nth(1)?.parse().ok()?;
            Some((process, parent))
        })
        .collect();
    let mut found = vec![root];
    let mut next = 0;
    while next < found.len() {
        let parent = found[next];
        found.extend(parents.iter().filter(|&&(process, of)| of == parent && !found.contains(&process))
            .map(|&(process, _)| process).collect::<Vec<_>>());
        next += 1;
    }
    found.split_off(1)
}

/// `waiting` names an agent whose model list is still being fetched.
pub fn list(waiting: Option<&str>) -> Value {
    Value::Array(
        ADAPTERS
            .iter()
            .map(|a| {
                let models: Vec<_> = a.models().iter().map(|m| json!({"id":m.id,"efforts":m.efforts,"effort":m.effort})).collect();
                let mut agent = json!({"name":a.name(),"label":a.label(),"models":models,
                    "available":locate(a.program()).is_some(),"commands":a.commands()});
                if a.workspace_only() {
                    agent["workspaceOnly"] = json!(true);
                }
                if waiting == Some(a.name()) {
                    agent["loading"] = json!(true);
                }
                agent
            })
            .collect(),
    )
}

pub fn clip(text: &str, max: usize) -> String {
    if text.len() <= max {
        return text.to_owned();
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &text[..end])
}

fn clip_activity(text: &str, max: usize) -> String {
    if text.len() > max { clip(text, max - '…'.len_utf8()) } else { text.to_owned() }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(lines: &[&str]) -> Vec<Value> {
        let mut state = Parse::default();
        lines.iter().flat_map(|l| Claude.parse(l, &mut state)).collect()
    }

    #[test]
    fn claude_stream_becomes_panel_events() {
        let events = run(&[
            r#"{"type":"system","subtype":"init","session_id":"s1","model":"claude-haiku"}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Hi"}]}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"mcp__zic__click","input":{"tab":"x","uid":"e1"}}]}}"#,
            r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":[{"type":"text","text":"click e1 done."}]}]}}"#,
            r#"{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.01,"duration_ms":900,"session_id":"s1"}"#,
            "not json",
        ]);
        let kinds: Vec<_> = events.iter().map(|e| e["type"].as_str().unwrap()).collect();
        assert_eq!(kinds, ["session", "delta", "tool", "tool_result", "done"]);
        assert_eq!(events[2]["name"], "click");
        assert_eq!(events[3]["ok"], true);
        assert_eq!(events[4]["ok"], true);
    }

    #[test]
    fn unstreamed_text_and_failures_are_reported() {
        let events = run(&[
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Whole"}]}}"#,
            r#"{"type":"result","subtype":"error_max_turns","is_error":true}"#,
        ]);
        assert_eq!(events[0], json!({"type":"text","text":"Whole"}));
        assert_eq!(events[1]["type"], "error");
        assert_eq!(events[2]["ok"], false);
    }

    #[test]
    fn claude_reports_how_much_of_the_context_the_session_uses() {
        let events = run(&[
            r#"{"type":"system","subtype":"init","session_id":"s1","model":"claude-haiku-5-5"}"#,
            r#"{"type":"assistant","message":{"usage":{"input_tokens":5,"cache_creation_input_tokens":100,"cache_read_input_tokens":1000,"output_tokens":7},"content":[{"type":"text","text":"Hi"}]}}"#,
            r#"{"type":"assistant","message":{"usage":{"input_tokens":2,"cache_creation_input_tokens":300,"cache_read_input_tokens":1100,"output_tokens":20},"content":[{"type":"text","text":"Done"}]}}"#,
            r#"{"type":"result","subtype":"success","is_error":false,"session_id":"s1","modelUsage":{"claude-sonnet-5-5":{"contextWindow":200000},"claude-haiku-5-5":{"contextWindow":1000000}}}"#,
        ]);
        let done = events.iter().find(|e| e["type"] == "done").unwrap();
        assert_eq!(done["context"], json!({"used":1422,"window":1000000}));
    }

    #[test]
    fn codex_context_comes_from_the_last_token_count_of_its_session_log() {
        let home = env::temp_dir().join(format!("zic-codex-home-{}", std::process::id()));
        let day = home.join("sessions").join("2026").join("12").join("05");
        fs::create_dir_all(&day).unwrap();
        fs::write(day.join("rollout-2026-12-05T10-00-00-t-9.jsonl"), [
            r#"{"type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":1000,"output_tokens":10},"model_context_window":258400}}}"#,
            r#"{"type":"event_msg","payload":{"type":"token_count","info":null}}"#,
            r#"{"type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":5000,"output_tokens":40},"model_context_window":258400}}}"#,
        ].join("\n")).unwrap();
        assert_eq!(codex_context(&home, "t-9"), Some(json!({"used":5040,"window":258400})));
        assert_eq!(codex_context(&home, "other"), None);
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn a_full_claude_session_is_reported_and_not_kept() {
        let events = run(&[r#"{"type":"result","subtype":"success","is_error":true,"result":"Prompt is too long","session_id":"s1"}"#]);
        assert_eq!(events[0]["type"], "error");
        assert_eq!(events[0]["code"], CONTEXT_FULL);
        assert_eq!(events[1]["type"], "done");
        assert!(events[1]["session"].is_null(), "the full session must not be resumed");
    }

    #[test]
    fn a_full_codex_session_is_reported() {
        let mut state = Parse::default();
        let events = Codex.parse(r#"{"type":"turn.failed","error":{"message":"Codex ran out of room in the model's context window. Start a new thread or clear earlier history before retrying."}}"#, &mut state);
        assert_eq!(events[0]["code"], CONTEXT_FULL);
        let events = Codex.parse(r#"{"type":"error","message":"stream error: context_length_exceeded"}"#, &mut state);
        assert_eq!(events[0]["code"], CONTEXT_FULL);
    }

    #[test]
    fn other_failures_are_not_called_full() {
        for reason in ["error_max_turns", "rate limit", "Request too large for image"] {
            assert!(!context_full(reason), "{reason}");
        }
        assert!(context_full("prompt is too long: 1050000 tokens > 1000000 maximum"));
    }

    #[test]
    fn codex_stream_becomes_panel_events() {
        let mut state = Parse::default();
        let events: Vec<_> = [
            r#"{"type":"thread.started","thread_id":"t-1"}"#,
            r#"{"type":"item.completed","item":{"id":"item_0","type":"error","message":"config warning"}}"#,
            r#"{"type":"item.completed","item":{"id":"item_1","type":"agent_message","text":"Listing tabs."}}"#,
            r#"{"type":"item.started","item":{"id":"item_2","type":"mcp_tool_call","server":"zic","tool":"list_tabs","arguments":{},"status":"in_progress"}}"#,
            r#"{"type":"item.completed","item":{"id":"item_2","type":"mcp_tool_call","tool":"list_tabs","result":{"content":[{"type":"text","text":"{\"tabs\":[]}"}]},"error":null,"status":"completed"}}"#,
            r#"{"type":"item.completed","item":{"id":"item_3","type":"mcp_tool_call","tool":"click","result":null,"error":{"message":"no such uid"},"status":"failed"}}"#,
            r#"{"type":"turn.completed","usage":{"input_tokens":10}}"#,
        ]
        .iter()
        .flat_map(|l| Codex.parse(l, &mut state))
        .collect();
        let kinds: Vec<_> = events.iter().map(|e| e["type"].as_str().unwrap()).collect();
        assert_eq!(kinds, ["session", "text", "tool", "tool_result", "tool_result", "done"]);
        assert_eq!(events[0]["id"], "t-1");
        assert_eq!(events[2]["name"], "list_tabs");
        assert_eq!(events[3]["ok"], true);
        assert_eq!(events[4], json!({"type":"tool_result","id":"item_3","ok":false,"text":"no such uid"}));
        assert!(events[5]["ms"].is_u64());
    }

    #[test]
    fn codex_resume_puts_the_session_before_the_prompt() {
        let turn = Turn {
            compact: false,
            chat: "c1",
            model: "gpt-x",
            effort: Some("high"),
            mcp_program: Path::new(r"C:\bk\zic.exe"),
            session: Some("t-1"),
            mcp_config: Path::new("unused"),
            instructions: "Be \"brief\".",
            tools: &["click"],
            workspace: None,
            turn_id: None,
            servers: &Servers::default(),
        };
        let command = Codex.command(Path::new("codex"), &turn);
        let args: Vec<_> = command.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert_eq!(&args[..2], ["exec", "resume"]);
        assert_eq!(&args[args.len() - 2..], ["t-1", "-"]);
        assert!(args.contains(&r#"model_reasoning_effort="high""#.to_owned()));
        assert!(args.contains(&r#"developer_instructions="Be \"brief\".""#.to_owned()));
        assert!(args.contains(&r#"mcp_servers.zic.command="C:\\bk\\zic.exe""#.to_owned()));
        assert!(args.iter().any(|a| a.starts_with(r#"mcp_servers.zic.env={ZIC_CHAT="c1""#)));
    }

    #[test]
    fn clip_respects_utf8() {
        assert_eq!(clip("Việt Nam", 2), "Vi…");
    }

    #[test]
    fn codex_workspace_activity_tracks_command_and_file_updates() {
        let mut state = Parse::default();
        let lines = [
            json!({"type":"item.started","item":{"id":"c","type":"command_execution","command":"npm test","status":"in_progress"}}),
            json!({"type":"item.completed","item":{"id":"c","type":"command_execution","command":"npm test","status":"failed","exit_code":7,
                "aggregated_output":format!("{}ệ", "a".repeat(399))}}),
            json!({"type":"item.completed","item":{"id":"f","type":"file_change","status":"completed","changes":[{"path":"src/login.js","kind":"update"}]}}),
        ];
        let events: Vec<_> = lines.iter().flat_map(|line| Codex.parse(&line.to_string(), &mut state)).collect();
        assert_eq!(events.len(), 4);
        assert_eq!(events[0]["input"]["command"], "npm test");
        assert_eq!(events[1]["id"], events[0]["id"]);
        assert_eq!(events[1]["exitCode"], 7);
        assert_eq!(events[1]["ok"], false);
        assert!(events[1]["text"].as_str().unwrap().len() <= 400);
        assert_eq!(events[2]["input"]["changes"][0], json!({"path":"src/login.js","kind":"update"}));
        assert_eq!(events[3]["ok"], true);
    }
}
