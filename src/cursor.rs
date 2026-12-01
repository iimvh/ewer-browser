//! Cursor CLI. It has no flag that limits its tools or takes system instructions, so it works
//! only in a workspace, and the instructions open the first prompt of a chat. It keeps the
//! user's own configuration: its MCP servers, commands and skills. The browser tools arrive
//! as a plugin written for one turn.
use crate::agents::{self, Adapter, Model, Parse, Turn, REPLY_LIMIT, SERVER};
use crate::{auth, probe};
use serde_json::{json, Value};
use std::{
    env,
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
    time::{Duration, Instant},
};

/// The folder name of the turn's plugin.
pub const PLUGIN: &str = "ewer";
/// Listing models asks Cursor's service, so the answer is kept between turns.
const MODELS_KEPT: Duration = Duration::from_secs(600);
const MODELS_WAIT: Duration = Duration::from_secs(20);
/// `mcp list` starts every enabled server before it answers.
const MCP_WAIT: Duration = Duration::from_secs(40);
/// Thinking levels as they appear in model names, weakest first.
const EFFORTS: [&str; 7] = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
/// GPT-5.5 spells "xhigh" this way.
const EXTRA_HIGH: &str = "extra-high";

/// Models that differ only in thinking level, offered as one.
#[derive(Clone, Debug, PartialEq)]
struct Family {
    name: String,
    /// The model whose name has no level, if Cursor lists one.
    plain: Option<String>,
    /// Level and the model's full name, weakest first.
    levels: Vec<(String, String)>,
}

impl Family {
    fn default_level(&self) -> Option<&(String, String)> {
        ["medium", "high"].iter().find_map(|wanted| self.levels.iter().find(|(level, _)| level == wanted))
            .or_else(|| self.levels.first())
    }

    /// The full model name for a level; without one, the plain model or the default level.
    fn model(&self, effort: Option<&str>) -> Option<&str> {
        match effort {
            Some(effort) => self.levels.iter().find(|(level, _)| level == effort),
            None => match &self.plain {
                Some(plain) => return Some(plain),
                None => self.default_level(),
            },
        }.map(|(_, id)| id.as_str())
    }
}

/// Split a model name into its family and level. The level sits at the end, possibly before
/// "-thinking" or "-fast": `claude-opus-5-thinking-high-fast`, `claude-4.6-opus-max-thinking`.
fn split_level(id: &str) -> (String, Option<&str>) {
    let mut stem = id;
    let mut suffix = String::new();
    for tag in ["-fast", "-thinking"] {
        if let Some(rest) = stem.strip_suffix(tag) {
            stem = rest;
            suffix.insert_str(0, tag);
        }
    }
    if let Some(rest) = stem.strip_suffix(EXTRA_HIGH).and_then(|rest| rest.strip_suffix('-')) {
        return (format!("{rest}{suffix}"), Some(EXTRA_HIGH));
    }
    match stem.rsplit_once('-') {
        Some((rest, level)) if EFFORTS.contains(&level) => (format!("{rest}{suffix}"), Some(level)),
        _ => (id.to_owned(), None),
    }
}

/// The families in `cursor-agent models` output, in its order. Lines read `name - Label`.
fn families(output: &str) -> Vec<Family> {
    let mut found: Vec<Family> = Vec::new();
    for line in output.lines() {
        let Some((id, _)) = line.split_once(" - ") else { continue };
        let id = id.trim();
        if id.is_empty() || id.len() > 128 || !id.starts_with(|first: char| first.is_ascii_alphanumeric())
            || !id.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"-._".contains(&byte)) { continue; }
        let (name, level) = split_level(id);
        let index = found.iter().position(|family| family.name == name).unwrap_or_else(|| {
            found.push(Family { name, plain: None, levels: Vec::new() });
            found.len() - 1
        });
        match level {
            Some(level) => found[index].levels.push((level.to_owned(), id.to_owned())),
            None => found[index].plain = Some(id.to_owned()),
        }
    }
    for family in &mut found {
        family.levels.sort_by_key(|(level, _)| {
            let level = if level == EXTRA_HIGH { "xhigh" } else { level };
            EFFORTS.iter().position(|known| *known == level)
        });
    }
    found
}

static MODELS: Mutex<Option<(Instant, Vec<Family>)>> = Mutex::new(None);

fn listed() -> Vec<Family> {
    // Held while asking, so that turns starting together ask once.
    let mut kept = MODELS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some((at, models)) = kept.as_ref() {
        if at.elapsed() < MODELS_KEPT { return models.clone(); }
    }
    let Some(program) = agents::locate("cursor-agent") else { return Vec::new() };
    let mut command = command_in(&program, &crate::chat::workspace());
    command.arg("models");
    let models = probe::output(&probe::Pool::default(), &mut command, MODELS_WAIT)
        .ok().filter(|(success, _)| *success).map(|(_, text)| families(&plain(&text))).unwrap_or_default();
    // A failure is asked again next time.
    *kept = (!models.is_empty()).then(|| (Instant::now(), models.clone()));
    models
}

/// A Cursor command that does not open a browser to sign in or colour its output.
fn command_in(program: &Path, directory: &Path) -> Command {
    let _ = auth::private_dir(&crate::chat::workspace());
    let mut command = Command::new(program);
    command.current_dir(directory).env("NO_OPEN_BROWSER", "1").env("NO_COLOR", "1")
        .env_remove("EWER_BROWSER_TOKEN");
    command
}

/// Text without terminal escape sequences.
fn plain(text: &str) -> String {
    let mut result = String::new();
    let mut characters = text.chars();
    while let Some(ch) = characters.next() {
        if ch != '\u{1b}' {
            if ch != '\r' { result.push(ch); }
        } else if characters.next() == Some('[') {
            characters.by_ref().find(|ch| ch.is_ascii_alphabetic());
        }
    }
    result
}

/// Each server's name and state from `mcp list`, whose lines read `name: status`.
fn server_states(output: &str) -> Vec<(String, &'static str)> {
    output.lines().filter_map(|line| {
        // An error message may hold more colons.
        let (name, status) = line.trim().split_once(": ")?;
        let status = status.to_ascii_lowercase();
        let state = if status.starts_with("ready") || status.starts_with("connected") { "ready" }
            else if status.starts_with("disabled") { "disabled" }
            else if status.contains("needs approval") { "needs_approval" }
            else if status.contains("authentication") { "needs_auth" }
            else if status.starts_with("loading") { "loading" }
            else if status.starts_with("error") { "error" }
            else { return None };
        Some((name.to_owned(), state))
    }).collect()
}

/// What Cursor says about the MCP servers it sees from this folder.
pub fn mcp_states(directory: &Path, pool: &probe::Pool) -> Result<Vec<(String, &'static str)>, String> {
    run_mcp(directory, &["list"], pool).map(|output| server_states(&output))
}

/// Turn a server on or off for this folder, as Cursor itself records it.
pub fn mcp_toggle(directory: &Path, name: &str, enabled: bool, pool: &probe::Pool) -> Result<(), String> {
    // A name starting with a dash would be read as an option.
    if name.starts_with('-') { return Err("The server name is invalid.".into()); }
    // Cursor rewrites its lists of servers, so two switches must not run at once.
    static SWITCHING: Mutex<()> = Mutex::new(());
    let _one = SWITCHING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    run_mcp(directory, &[if enabled { "enable" } else { "disable" }, name], pool).map(drop)
}

fn run_mcp(directory: &Path, arguments: &[&str], pool: &probe::Pool) -> Result<String, String> {
    let program = agents::locate("cursor-agent").ok_or("Cursor CLI was not found on PATH.")?;
    let mut command = command_in(&program, directory);
    command.arg("mcp").args(arguments);
    match probe::output(pool, &mut command, MCP_WAIT) {
        Ok((true, output)) => Ok(plain(&output)),
        Ok((false, _)) => Err(format!("Cursor CLI could not {} MCP servers.", arguments[0])),
        Err(reason) => Err(reason.into()),
    }
}

/// Write the plugin that gives this turn the browser tools. Cursor passes an MCP server only
/// a few environment variables, so everything the browser server reads is named here.
pub fn write_plugin(folder: &Path, chat: &str, turn_id: Option<&str>, program: &Path) -> Result<(), String> {
    let manifest = folder.join(".cursor-plugin");
    auth::private_dir(&manifest).map_err(|e| format!("Cannot create {}: {e}", manifest.display()))?;
    let write = |path: PathBuf, value: Value| {
        auth::write_private(&path, value.to_string().as_bytes())
            .map_err(|e| format!("Cannot write {}: {e}", path.display()))
    };
    write(manifest.join("plugin.json"),
        json!({"name":PLUGIN,"version":env!("CARGO_PKG_VERSION"),"description":"Ewer Browser tools"}))?;
    let mut variables = serde_json::Map::new();
    variables.insert("EWER_BROWSER_CHAT".into(), json!(chat));
    if let Some(id) = turn_id {
        variables.insert("EWER_BROWSER_TURN".into(), json!(id));
    }
    // Where the installation token is, on either system.
    for name in ["EWER_BROWSER_PORT", "LOCALAPPDATA", "XDG_DATA_HOME", "SYSTEMROOT"] {
        if let Ok(value) = env::var(name) {
            variables.insert(name.into(), json!(value));
        }
    }
    // The token is a secret: Cursor fills it in from its own environment.
    if env::var_os("EWER_BROWSER_TOKEN").is_some() {
        variables.insert("EWER_BROWSER_TOKEN".into(), json!("${env:EWER_BROWSER_TOKEN}"));
    }
    write(folder.join("mcp.json"),
        json!({"mcpServers":{SERVER:{"command":program,"args":["mcp"],"env":variables}}}))
}

/// Cursor runs a command or skill for every `/name` that starts the prompt or follows a space.
/// A zero width space keeps text from a web page, such as a tab title, from doing that.
fn inert(text: &str) -> String {
    let mut result = String::with_capacity(text.len());
    let mut boundary = true;
    for ch in text.chars() {
        if ch == '/' && boundary { result.push('\u{200b}'); }
        boundary = ch.is_whitespace() || ch == '\u{feff}';
        result.push(ch);
    }
    result
}

pub struct Cursor;

impl Cursor {
    /// The prompt for one turn. The user's own text is passed as typed, so Cursor expands the
    /// commands and skills named in it.
    pub fn prompt(instructions: Option<&str>, context: &str, text: &str) -> String {
        let mut parts = Vec::new();
        if let Some(instructions) = instructions {
            parts.push(format!("[Instructions]\n{}", inert(instructions)));
        }
        if !context.is_empty() {
            parts.push(format!("[Browser]\n{}", inert(context)));
        }
        if parts.is_empty() { return text.to_owned(); }
        parts.push(format!("[User]\n{text}"));
        parts.join("\n\n")
    }
}

impl Adapter for Cursor {
    fn name(&self) -> &'static str {
        "cursor"
    }
    fn label(&self) -> &'static str {
        "Cursor CLI"
    }
    // The installer also adds `agent`, a name other programs may use.
    fn program(&self) -> &'static str {
        "cursor-agent"
    }
    fn workspace_only(&self) -> bool {
        true
    }
    fn models(&self) -> Vec<Model> {
        listed().iter().map(|family| Model {
            id: family.name.clone(),
            efforts: family.levels.iter().map(|(level, _)| level.clone()).collect(),
            effort: family.plain.is_none().then(|| family.default_level().map(|(level, _)| level.clone())).flatten(),
        }).collect()
    }
    fn resolve(&self, model: &str, effort: Option<&str>) -> (String, Option<String>) {
        let full = listed().iter().find(|family| family.name == model)
            .and_then(|family| family.model(effort).map(str::to_owned));
        (full.unwrap_or_else(|| model.to_owned()), None)
    }
    fn command(&self, program: &Path, turn: &Turn) -> Command {
        let mut command = Command::new(program);
        // A workspace chat runs without approval prompts. `--approve-mcps` is left out: it would
        // approve a project's servers for good.
        command.args(["-p", "--output-format", "stream-json", "--stream-partial-output",
            "--force", "--sandbox", "disabled", "--model", turn.model]);
        command.arg("--plugin-dir").arg(turn.mcp_config);
        if let Some(session) = turn.session {
            command.args(["--resume", session]);
        }
        command.env("NO_OPEN_BROWSER", "1");
        command
    }
    fn parse(&self, line: &str, state: &mut Parse) -> Vec<Value> {
        let Ok(message) = serde_json::from_str::<Value>(line) else {
            return vec![];
        };
        let mut events = vec![];
        match message["type"].as_str() {
            Some("system") if message["subtype"] == "init" => {
                events.push(json!({"type":"session","id":message["session_id"],"model":message["model"]}));
            }
            Some("assistant") => {
                let text: String = message["message"]["content"].as_array().into_iter().flatten()
                    .filter_map(|part| part["text"].as_str()).collect();
                // With partial output, each block is sent in pieces and then again whole. The
                // whole copy names its model call or has no time; after a reconnect it is only
                // recognised by repeating the pieces.
                let repeat = message.get("timestamp_ms").is_none() || message.get("model_call_id").is_some()
                    || (state.pieces > 1 && text == state.segment);
                if !repeat {
                    state.pieces += 1;
                    state.segment.push_str(&text);
                    events.extend(state.stream(&text));
                } else if state.pieces > 0 {
                    end_block(state, &mut events, false);
                } else if !text.is_empty() {
                    events.push(json!({"type":"text","text":state.clip(&text, REPLY_LIMIT)}));
                }
            }
            Some("tool_call") => tool_call(&message, state, &mut events),
            Some("result") => {
                let ok = message["is_error"] != true && message["subtype"] == "success";
                end_block(state, &mut events, !ok);
                if !ok {
                    let reason = message["result"].as_str().or(message["subtype"].as_str()).unwrap_or("Agent failed");
                    events.push(json!({"type":"error","message":state.clip(reason, 2000)}));
                }
                events.push(json!({"type":"done","ok":ok,"ms":message["duration_ms"],"session":message["session_id"]}));
            }
            _ => {}
        }
        events
    }
}

fn end_block(state: &mut Parse, events: &mut Vec<Value>, cut: bool) {
    events.extend(state.flush(cut));
    state.segment.clear();
    state.pieces = 0;
}

/// One step of the agent. `tool_call` holds a single entry named after the tool, such as
/// `shellToolCall`, with its `args` and, once complete, a `result` keyed by the outcome.
fn tool_call(message: &Value, state: &mut Parse, events: &mut Vec<Value>) {
    let Some(id) = message["call_id"].as_str() else { return };
    let Some((kind, call)) = message["tool_call"].as_object()
        .and_then(|call| call.iter().find_map(|(key, value)| Some((key.strip_suffix("ToolCall")?, value)))) else { return };
    // Cursor looking up what a server offers is not a step the user asked for.
    if kind == "getMcpTools" { return; }
    let complete = message["subtype"] == "completed";
    let args = &call["args"];
    let (name, input) = match kind {
        "shell" => ("command_execution".to_owned(),
            json!({"command":state.activity(args["command"].as_str().unwrap_or(""), 300)})),
        "edit" | "delete" => ("file_change".to_owned(), json!({"changes":[{
            "path":state.activity(args["path"].as_str().unwrap_or(""), 300),
            "kind":if kind == "edit" { "update" } else { "delete" }}]})),
        "mcp" => {
            let server = args["providerIdentifier"].as_str().unwrap_or("");
            let tool = args["toolName"].as_str().or(args["name"].as_str()).unwrap_or("");
            // A plugin's server is named `plugin-<plugin folder>-<server>`.
            let browser = server.starts_with("plugin-") && server.ends_with(&format!("-{SERVER}"));
            let name = if browser { tool.to_owned() }
                else { format!("mcp__{server}__{tool}") };
            (state.secrets.scrub(&name), state.input(&args["args"]))
        }
        _ => {
            let mut args = args.clone();
            if let Some(map) = args.as_object_mut() { map.remove("toolCallId"); }
            (kind.to_owned(), state.input(&args))
        }
    };
    if !complete {
        if state.coding_steps.insert(id.to_owned()) {
            events.push(json!({"type":"tool","id":id,"name":name,"input":input}));
        }
        return;
    }
    if !state.coding_steps.remove(id) {
        events.push(json!({"type":"tool","id":id,"name":name,"input":input}));
    }
    // The outcome is the object among the result's entries; others, such as `isBackground`, are
    // flags.
    let Some((outcome, result)) = call["result"].as_object()
        .and_then(|result| result.iter().find(|(_, value)| value.is_object())) else {
        events.push(json!({"type":"tool_result","id":id,"ok":false,"text":""}));
        return;
    };
    let ok = outcome == "success" && result["isError"] != true;
    let text = match kind {
        "shell" => result["interleavedOutput"].as_str().or(result["stdout"].as_str()).unwrap_or("").to_owned(),
        "mcp" => result["content"].as_array().into_iter().flatten().filter_map(|part| {
            let part = &part["text"];
            // A long answer is saved to a file that the agent reads.
            match part["outputLocation"]["lineCount"].as_str() {
                Some(lines) => Some(format!("Long output ({lines} lines) saved for the agent to read.")),
                None => part["text"].as_str().map(str::to_owned),
            }
        }).collect::<Vec<_>>().join("\n"),
        _ => result["message"].as_str().or(result["content"].as_str()).unwrap_or("").to_owned(),
    };
    // Failures describe themselves in one of these.
    let text = if text.is_empty() && !ok {
        ["error", "errorMessage", "message", "reason"].iter().find_map(|key| result[*key].as_str())
            .map_or_else(|| format!("The step ended with: {outcome}"), str::to_owned)
    } else { text };
    let shown = if matches!(kind, "shell" | "edit" | "delete") { state.activity(&text, 400) }
        else { state.clip(&text, 400) };
    let mut event = json!({"type":"tool_result","id":id,"ok":ok,"text":shown});
    if kind == "shell" {
        event["input"] = input;
        event["exitCode"] = result["exitCode"].clone();
    }
    events.push(event);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::Secrets;

    /// Recorded from Cursor CLI 2026.11.30, with paths and ids replaced.
    const TURN: &str = include_str!("../tests/fixtures/cursor/turn.jsonl");
    const RESUME: &str = include_str!("../tests/fixtures/cursor/resume.jsonl");

    fn run(text: &str, state: &mut Parse) -> Vec<Value> {
        text.lines().flat_map(|line| Cursor.parse(line, state)).collect()
    }

    /// The prose the panel ends up showing.
    fn prose(events: &[Value]) -> String {
        events.iter().filter(|e| e["type"] == "delta" || e["type"] == "text")
            .map(|e| e["text"].as_str().unwrap()).collect()
    }

    #[test]
    fn a_recorded_turn_becomes_panel_events() {
        let events = run(TURN, &mut Parse::default());
        assert_eq!(events[0], json!({"type":"session","id":"session-1","model":"Auto"}));
        let done = events.last().unwrap();
        assert_eq!((done["type"].as_str(), done["ok"].as_bool()), (Some("done"), Some(true)));
        assert!(done["ms"].is_u64());
        // Whole copies of streamed blocks are not shown again.
        let said = prose(&events);
        assert_eq!(said.matches("SKILL-OK-55").count(), 1, "{said}");
        assert_eq!(said.matches("Đang thực hiện").count(), 1, "{said}");
        let tools: Vec<_> = events.iter().filter(|e| e["type"] == "tool").collect();
        let names: Vec<_> = tools.iter().map(|e| e["name"].as_str().unwrap()).collect();
        for name in ["ping", "big", "command_execution", "file_change", "read"] {
            assert!(names.contains(&name), "{names:?}");
        }
        assert!(!names.contains(&"getMcpTools"));
        let result = |name: &str| {
            let id = &tools.iter().find(|e| e["name"] == name).unwrap()["id"];
            events.iter().find(|e| e["type"] == "tool_result" && &e["id"] == id).unwrap()
        };
        assert_eq!(result("ping")["text"], "pong spikechat");
        assert_eq!(result("big")["text"], "Long output (3001 lines) saved for the agent to read.");
        assert_eq!(result("command_execution")["exitCode"], 0);
        assert_eq!(result("command_execution")["input"]["command"], "echo xin-chao-tu-spike");
        assert_eq!(result("file_change")["ok"], true);
        assert_eq!(tools.len(), events.iter().filter(|e| e["type"] == "tool_result").count());
    }

    #[test]
    fn a_failed_command_is_reported() {
        let events = run(RESUME, &mut Parse::default());
        let failed = events.iter().find(|e| e["type"] == "tool_result" && e["exitCode"] == 2).unwrap();
        assert_eq!(failed["ok"], false);
        assert!(failed["text"].as_str().unwrap().contains("khong-ton-tai"));
        assert_eq!(prose(&events).matches("SKILL-OK-55").count(), 2);
    }

    #[test]
    fn repeated_pieces_after_a_reconnect_are_dropped() {
        let line = |text: &str| json!({"type":"assistant","timestamp_ms":1,
            "message":{"content":[{"type":"text","text":text}]}}).to_string();
        let mut state = Parse::default();
        // The same piece twice in a row is part of the text; the whole block again is not.
        let events: Vec<_> = [line("ha"), line("ha"), line("haha")].iter()
            .flat_map(|l| Cursor.parse(l, &mut state)).collect();
        assert_eq!(prose(&events), "haha");
        let mut state = Parse::default();
        let whole = json!({"type":"assistant","message":{"content":[{"type":"text","text":"Whole"}]}}).to_string();
        assert_eq!(Cursor.parse(&whole, &mut state), [json!({"type":"text","text":"Whole"})]);
    }

    #[test]
    fn secrets_split_between_pieces_stay_hidden() {
        let mut secrets = Secrets::default();
        secrets.extend(&Secrets::of("super-secret-value"));
        let mut state = Parse::new(false, secrets);
        let line = |text: &str| json!({"type":"assistant","timestamp_ms":1,
            "message":{"content":[{"type":"text","text":text}]}}).to_string();
        let mut events: Vec<_> = [line("key super-sec"), line("ret-value end")].iter()
            .flat_map(|l| Cursor.parse(l, &mut state)).collect();
        events.extend(Cursor.parse(&json!({"type":"result","subtype":"success"}).to_string(), &mut state));
        assert_eq!(prose(&events), "key [redacted] end");
    }

    #[test]
    fn models_are_grouped_by_thinking_level() {
        let output = "Available models\n\nauto - Auto (current, default)\ngpt-5.3-codex-low - L\ngpt-5.3-codex - Codex\n\
            gpt-5.3-codex-high-fast - HF\ngpt-5.3-codex-high - H\nclaude-opus-5-thinking-high - A\nclaude-opus-5-thinking-max - B\n\
            claude-4.6-opus-high-thinking - C\ngpt-5.5-extra-high - D\ngpt-5.5-medium - E\n\nTip: use --model <id> (or /model <id>) - see\n";
        let found = families(output);
        let names: Vec<_> = found.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, ["auto", "gpt-5.3-codex", "gpt-5.3-codex-fast", "claude-opus-5-thinking",
            "claude-4.6-opus-thinking", "gpt-5.5"]);
        let family = |name: &str| found.iter().find(|f| f.name == name).unwrap();
        assert_eq!(family("auto").model(None), Some("auto"));
        assert_eq!(family("gpt-5.3-codex").model(None), Some("gpt-5.3-codex"));
        assert_eq!(family("gpt-5.3-codex").model(Some("high")), Some("gpt-5.3-codex-high"));
        assert_eq!(family("gpt-5.3-codex-fast").model(None), Some("gpt-5.3-codex-high-fast"));
        assert_eq!(family("claude-opus-5-thinking").model(None), Some("claude-opus-5-thinking-high"));
        assert_eq!(family("claude-4.6-opus-thinking").model(Some("high")), Some("claude-4.6-opus-high-thinking"));
        let levels: Vec<_> = family("gpt-5.5").levels.iter().map(|(level, _)| level.as_str()).collect();
        assert_eq!(levels, ["medium", "extra-high"]);
        assert_eq!(family("gpt-5.5").model(Some("extra-high")), Some("gpt-5.5-extra-high"));
        assert_eq!(family("gpt-5.5").model(Some("max")), None);
    }

    #[test]
    fn page_text_cannot_start_a_command() {
        let prompt = Cursor::prompt(Some("Be brief."), "/deploy now\nDocs /ship it, see a/b and\u{a0}/x", "/review src");
        assert!(prompt.contains("\u{200b}/deploy") && prompt.contains("\u{200b}/ship") && prompt.contains("\u{200b}/x"));
        assert!(prompt.contains("a/b"));
        assert!(prompt.ends_with("[User]\n/review src"));
        assert_eq!(Cursor::prompt(None, "", "/review src"), "/review src");
    }

    #[test]
    fn mcp_list_lines_become_states() {
        let output = plain("\u{1b}[32ma\u{1b}[0m: ready\nb: disabled\nc: not loaded (needs approval)\n\
            d: Error: Connection failed: refused\ne: requires_authentication\nNo MCP servers configured\n");
        let states = [("a", "ready"), ("b", "disabled"), ("c", "needs_approval"), ("d", "error"), ("e", "needs_auth")];
        assert_eq!(server_states(&output), states.map(|(name, state)| (name.to_owned(), state)));
    }
}
