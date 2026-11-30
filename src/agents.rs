//! Adapters for local agent CLIs. Each one builds the command for one chat turn and turns
//! the CLI's output lines into the panel's events:
//! `session{id}`, `delta{text}`, `text{text}`, `tool{id,name,input}`,
//! `tool_result{id,ok,text}`, `done{ok,cost,ms}` and `error{message}`.
//! Another CLI (Cursor, ...) means adding one more `Adapter` to `ADAPTERS`.
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    env, fs,
    path::{Path, PathBuf},
    process::Command,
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
}

/// Per-turn parser state, for adapters that stream text and then repeat it in full.
#[derive(Default)]
pub struct Parse {
    streamed: bool,
    started: Option<Instant>,
    coding_steps: HashSet<String>,
    compact: bool,
    compacted: bool,
}

impl Parse {
    pub fn new(compact: bool) -> Self {
        Self { compact, ..Self::default() }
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
}

pub const SERVER: &str = "ewer-browser";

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
            .collect::<Vec<_>>()
            .join(",");
        let mut command = Command::new(program);
        command.args(["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"]);
        command.args(["--model", turn.model, "--strict-mcp-config"]);
        if turn.compact {
            command.args(["--tools", "", "--setting-sources", "", "--no-chrome"]);
        } else if turn.workspace.is_some() {
            command.args([
                "--tools", "Bash,PowerShell,Read,Edit,Write,Glob,Grep",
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
                events.push(json!({"type":"session","id":message["session_id"],"model":message["model"]}));
            }
            Some("system") if state.compact && message["subtype"] == "compact_boundary" => {
                state.compacted = true;
                events.push(json!({"type":"notice","text":"Đã nén ngữ cảnh Claude."}));
            }
            Some("stream_event") => {
                let event = &message["event"];
                if event["type"] == "content_block_delta" && event["delta"]["type"] == "text_delta" {
                    state.streamed = true;
                    events.push(json!({"type":"delta","text":reply(&event["delta"]["text"])}));
                }
            }
            Some("assistant") => {
                for block in message["message"]["content"].as_array().into_iter().flatten() {
                    match block["type"].as_str() {
                        Some("text") if !state.streamed => {
                            events.push(json!({"type":"text","text":reply(&block["text"])}));
                        }
                        Some("tool_use") => {
                            events.push(claude_tool_use(block));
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
                        events.push(json!({"type":"tool_result","id":block["tool_use_id"],"ok":block["is_error"] != true,"text":clip(&text, 400)}));
                    }
                }
            }
            Some("result") => {
                let ok = message["is_error"] != true && message["subtype"] == "success";
                if !ok {
                    let reason = message["result"].as_str()
                        .or_else(|| message["errors"].as_array()?.iter().find_map(Value::as_str))
                        .or(message["subtype"].as_str()).unwrap_or("Agent failed");
                    events.push(json!({"type":"error","message":clip(reason, 2000)}));
                } else if state.compact && !state.compacted {
                    let text = message["result"].as_str().filter(|text| !text.trim().is_empty())
                        .unwrap_or("Claude chưa báo đã nén ngữ cảnh.");
                    events.push(json!({"type":"notice","text":clip(text, 2000)}));
                }
                events.push(json!({"type":"done","ok":ok,"cost":message["total_cost_usd"],"ms":message["duration_ms"],"session":message["session_id"]}));
            }
            _ => {}
        }
        events
    }
}

fn claude_tool_use(block: &Value) -> Value {
    let name = block["name"].as_str().unwrap_or("");
    let input = &block["input"];
    let (name, input) = match name {
        "Bash" | "PowerShell" => ("command_execution",
            json!({"command":clip_activity(input["command"].as_str().unwrap_or(""), 300)})),
        "Edit" | "Write" | "MultiEdit" if input["file_path"].is_string() => (
            "file_change", json!({"changes":[{
                "path":clip_activity(input["file_path"].as_str().unwrap(), 300),
                "kind":"update"
            }]}),
        ),
        _ => {
            let prefix = format!("mcp__{SERVER}__");
            (name.strip_prefix(&prefix).unwrap_or(name), clip_value(input))
        }
    };
    json!({"type":"tool","id":block["id"],"name":name,"input":input})
}

struct Codex;

/// A value for `codex -c key=value`. JSON strings and arrays are also valid TOML.
fn toml(value: impl Into<Value>) -> String {
    value.into().to_string()
}

fn codex_home() -> Option<PathBuf> {
    env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| env::var_os("USERPROFILE").map(|home| PathBuf::from(home).join(".codex")))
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
        let mut vars = vec![format!("EWER_BROWSER_CHAT={}", toml(turn.chat))];
        if let Some(id) = turn.turn_id {
            vars.push(format!("EWER_BROWSER_TURN={}", toml(id)));
        }
        for name in ["EWER_BROWSER_PORT", "EWER_BROWSER_TOKEN"] {
            if let Ok(value) = env::var(name) {
                vars.push(format!("{name}={}", toml(value)));
            }
        }
        let server = format!("mcp_servers.{SERVER}");
        // Both modes use only the explicit MCP server.
        let mut settings = vec![
            ("developer_instructions".to_owned(), toml(turn.instructions)),
            (format!("{server}.command"), toml(turn.mcp_program.to_string_lossy().into_owned())),
            (format!("{server}.args"), toml(vec!["mcp"])),
            (format!("{server}.env"), format!("{{{}}}", vars.join(","))),
            (format!("{server}.enabled_tools"), toml(turn.tools.to_vec())),
            (format!("{server}.default_tools_approval_mode"), toml("approve")),
        ];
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
                events.push(json!({"type":"session","id":message["thread_id"]}));
            }
            (Some("item.started"), Some("mcp_tool_call")) => {
                events.push(json!({"type":"tool","id":item["id"],"name":item["tool"],"input":clip_value(&item["arguments"])}));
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
                events.push(json!({"type":"tool_result","id":item["id"],"ok":ok,"text":clip(&text, 400)}));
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
                    json!({"command":clip_activity(item["command"].as_str().unwrap_or(""), 300)})
                } else {
                    let changes: Vec<_> = item["changes"].as_array().into_iter().flatten().take(32)
                        .filter_map(|change| Some(json!({"path":clip_activity(change["path"].as_str()?, 300),
                            "kind":clip_activity(change["kind"].as_str().unwrap_or(""), 300)})))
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
                        "text":clip_activity(item["aggregated_output"].as_str().unwrap_or(""), 400),"input":input});
                    if command {
                        result["exitCode"] = item["exit_code"].clone();
                    }
                    events.push(result);
                }
            }
            (Some("item.completed"), Some("agent_message")) => {
                events.push(json!({"type":"text","text":reply(&item["text"])}));
            }
            (Some("turn.completed"), _) => {
                let ms = state.started.map(|s| s.elapsed().as_millis() as u64);
                events.push(json!({"type":"done","ok":true,"ms":ms}));
            }
            (Some("turn.failed"), _) => {
                let reason = message["error"]["message"].as_str().unwrap_or("Agent failed");
                events.push(json!({"type":"error","message":clip(reason, 2000)}));
                events.push(json!({"type":"done","ok":false}));
            }
            (Some("error"), _) => {
                let reason = message["message"].as_str().unwrap_or("Agent failed");
                events.push(json!({"type":"error","message":clip(reason, 2000)}));
            }
            _ => {}
        }
        events
    }
}

static ADAPTERS: &[&dyn Adapter] = &[&Claude, &Codex];

pub fn find(name: &str) -> Option<&'static dyn Adapter> {
    ADAPTERS.iter().copied().find(|a| a.name() == name)
}

/// Locate a CLI on PATH the way a shell would on Windows, preferring real executables.
pub fn locate(program: &str) -> Option<PathBuf> {
    let path = env::var_os("PATH")?;
    // Windows cannot start a file without an extension, such as npm's Unix shell script.
    let names = if cfg!(windows) {
        vec![format!("{program}.exe"), format!("{program}.cmd")]
    } else {
        vec![program.to_owned()]
    };
    env::split_paths(&path)
        .flat_map(|dir| names.iter().map(move |n| dir.join(n)))
        .find(|candidate| candidate.is_file())
}

pub fn list() -> Value {
    Value::Array(
        ADAPTERS
            .iter()
            .map(|a| {
                let models: Vec<_> = a.models().iter().map(|m| json!({"id":m.id,"efforts":m.efforts,"effort":m.effort})).collect();
                let commands: &[&str] = if a.name() == "claude" { &["compact"] } else { &[] };
                json!({"name":a.name(),"label":a.label(),"models":models,"available":locate(a.program()).is_some(),"commands":commands})
            })
            .collect(),
    )
}

/// Agent prose for the panel. Even when every byte needs a six-byte JSON escape, the
/// result fits in one Chrome message.
fn reply(text: &Value) -> String {
    clip(text.as_str().unwrap_or(""), 128 * 1024)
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

fn clip_value(value: &Value) -> Value {
    let mut value = value.clone();
    if let Some(map) = value.as_object_mut() {
        for v in map.values_mut() {
            if let Some(s) = v.as_str() {
                *v = Value::String(clip(s, 300));
            }
        }
    }
    value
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
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"mcp__ewer-browser__click","input":{"tab":"x","uid":"e1"}}]}}"#,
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
    fn codex_stream_becomes_panel_events() {
        let mut state = Parse::default();
        let events: Vec<_> = [
            r#"{"type":"thread.started","thread_id":"t-1"}"#,
            r#"{"type":"item.completed","item":{"id":"item_0","type":"error","message":"config warning"}}"#,
            r#"{"type":"item.completed","item":{"id":"item_1","type":"agent_message","text":"Listing tabs."}}"#,
            r#"{"type":"item.started","item":{"id":"item_2","type":"mcp_tool_call","server":"ewer-browser","tool":"list_tabs","arguments":{},"status":"in_progress"}}"#,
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
            mcp_program: Path::new(r"C:\bk\ewer-browser.exe"),
            session: Some("t-1"),
            mcp_config: Path::new("unused"),
            instructions: "Be \"brief\".",
            tools: &["click"],
            workspace: None,
            turn_id: None,
        };
        let command = Codex.command(Path::new("codex"), &turn);
        let args: Vec<_> = command.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert_eq!(&args[..2], ["exec", "resume"]);
        assert_eq!(&args[args.len() - 2..], ["t-1", "-"]);
        assert!(args.contains(&r#"model_reasoning_effort="high""#.to_owned()));
        assert!(args.contains(&r#"developer_instructions="Be \"brief\".""#.to_owned()));
        assert!(args.contains(&r#"mcp_servers.ewer-browser.command="C:\\bk\\ewer-browser.exe""#.to_owned()));
        assert!(args.iter().any(|a| a.starts_with(r#"mcp_servers.ewer-browser.env={EWER_BROWSER_CHAT="c1""#)));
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
