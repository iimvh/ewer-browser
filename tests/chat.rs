// The side panel's chat path: the host runs the agent CLI found on PATH and streams its
// events back to the extension. A batch file stands in for the Claude CLI.
#![cfg(windows)]
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{Read, Write},
    net::TcpListener,
    path::PathBuf,
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc,
    thread,
    time::Duration,
};

struct Host(Child, PathBuf);
impl Drop for Host {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
        let _ = fs::remove_dir_all(&self.1);
    }
}

fn host(name: &str, fake_cli: &str) -> (Host, ChildStdin, mpsc::Receiver<Value>) {
    let dir = env::temp_dir().join(format!("bk-chat-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("claude.cmd"), fake_cli).unwrap();
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let system = env::var("SystemRoot").unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_browser-kernel"))
        .arg("native")
        .env("BROWSER_KERNEL_TOKEN", "0123456789abcdef0123456789abcdef")
        .env("BROWSER_KERNEL_PORT", port.to_string())
        .env("PATH", format!("{};{system}\\System32", dir.display()))
        .env("LOCALAPPDATA", &dir)
        .env("CODEX_HOME", &dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let stdin = child.stdin.take().unwrap();
    let mut stdout = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || loop {
        let mut size = [0; 4];
        if stdout.read_exact(&mut size).is_err() {
            break;
        }
        let mut bytes = vec![0; u32::from_le_bytes(size) as usize];
        stdout.read_exact(&mut bytes).unwrap();
        if tx.send(serde_json::from_slice(&bytes).unwrap()).is_err() {
            break;
        }
    });
    (Host(child, dir), stdin, rx)
}

fn validate_workspace(input: &mut ChildStdin, rx: &mpsc::Receiver<Value>, path: &std::path::Path) -> Value {
    send(input, &json!({"type":"workspace","action":"validate","requestId":"dir","path":path}));
    let response = rx.recv_timeout(Duration::from_secs(6)).unwrap();
    assert_eq!(response["status"], "selected");
    response["directory"].clone()
}

fn codex_send(input: &mut ChildStdin, prompt: &str, session: Value, workspace: &Value) {
    send(input, &json!({"type":"chat","action":"send","chat":"c1","turnId":"turn1","text":prompt,
        "agent":"codex","model":"gpt-6-luna","workspace":workspace,"session":session}));
}

fn send_claude_workspace(input: &mut ChildStdin, workspace: &Value, session: Option<&str>) {
    send(input, &json!({"type":"chat","action":"send","chat":"c1","turnId":"claude-turn","text":"edit ui",
        "agent":"claude","model":"haiku","workspace":workspace,"session":session}));
}

fn test_claude_workspace_launcher(batch: bool) {
    let name = if batch { "claude-workspace-cmd" } else { "claude-workspace-exe" };
    let (host, mut input, rx) = host(name, STREAM);
    let ready = rx.recv_timeout(Duration::from_secs(6)).unwrap();
    let project = host.1.join("Dự án có dấu");
    fs::create_dir(&project).unwrap();
    let source = host.1.join("claude_fixture.rs");
    fs::write(&source, r###"
use std::{env, fs, io::{self, Read}};
fn main() {
    let args: Vec<_> = env::args().skip(1).collect();
    let mut prompt = String::new();
    io::stdin().read_to_string(&mut prompt).unwrap();
    fs::write("launch.txt", env::current_dir().unwrap().to_str().unwrap()).unwrap();
    fs::write("args.txt", args.join("\n")).unwrap();
    fs::write("prompt.txt", &prompt).unwrap();
    fs::write("browser-session.txt", format!("{} {}", env::var("BROWSER_KERNEL_CHAT").unwrap(),
        env::var("BROWSER_KERNEL_TURN").unwrap())).unwrap();
    println!(r#"{{"type":"system","subtype":"init","session_id":"claude-session","model":"haiku"}}"#);
    if prompt == "/compact" {
        println!(r#"{{"type":"system","subtype":"compact_boundary"}}"#);
        println!(r#"{{"type":"result","subtype":"success","result":"Compacted","session_id":"claude-session"}}"#);
        return;
    }
    println!(r#"{{"type":"assistant","message":{{"content":[{{"type":"tool_use","id":"cmd","name":"Bash","input":{{"command":"npm test"}}}},{{"type":"tool_use","id":"edit","name":"Edit","input":{{"file_path":"src/login.js","old_string":"old","new_string":"new"}}}},{{"type":"tool_use","id":"browser","name":"mcp__browser-kernel__snapshot","input":{{"tab":"t1"}}}}]}}}}"#);
    println!(r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"cmd","content":"ok"}},{{"type":"tool_result","tool_use_id":"edit","content":"edited"}},{{"type":"tool_result","tool_use_id":"browser","content":"snapshot"}}]}}}}"#);
    println!(r#"{{"type":"result","subtype":"success","session_id":"claude-session"}}"#);
}
"###).unwrap();
    let binary = host.1.join(if batch { "fixture.exe" } else { "claude.exe" });
    let compiled = Command::new("rustc").arg(&source).arg("-o").arg(binary).output().unwrap();
    assert!(compiled.status.success(), "{}", String::from_utf8_lossy(&compiled.stderr));
    if batch {
        fs::write(host.1.join("claude.cmd"), "@echo off\r\n@\"%~dp0fixture.exe\" %*\r\n").unwrap();
    }
    let workspace = validate_workspace(&mut input, &rx, &project);
    send_claude_workspace(&mut input, &workspace, None);
    let events = turn(&rx);
    assert_eq!(events[0]["agent"], "claude", "{events:?}");
    assert_eq!(ready["capabilities"]["workspaceAgents"], json!(["claude","codex"]));
    assert_eq!(PathBuf::from(fs::read_to_string(project.join("launch.txt")).unwrap()), project);
    assert_eq!(fs::read_to_string(project.join("browser-session.txt")).unwrap(), "c1 claude-turn");
    let args = fs::read_to_string(project.join("args.txt")).unwrap();
    let args: Vec<_> = args.split('\n').collect();
    assert!(args.windows(2).any(|args| args == ["--permission-mode", "bypassPermissions"]));
    assert!(args.windows(2).any(|args| args[0] == "--tools"
        && ["Bash", "Read", "Edit", "Write"].into_iter().all(|name| args[1].split(',').any(|tool| tool == name))));
    assert!(args.contains(&"--strict-mcp-config"));
    assert!(args.contains(&"--no-chrome"));
    let steps: Vec<_> = events.iter().filter(|event| event["type"] == "tool").collect();
    assert_eq!(steps[0]["name"], "command_execution");
    assert_eq!(steps[0]["input"]["command"], "npm test");
    assert_eq!(steps[1]["name"], "file_change");
    assert_eq!(steps[1]["input"]["changes"][0]["path"], "src/login.js");
    assert_eq!(steps[2]["name"], "snapshot");
    send(&mut input, &json!({"type":"chat","action":"send","chat":"c1","turnId":"compact","text":"/compact",
        "command":"compact","context":"Browser context must not precede a command","agent":"claude","model":"haiku",
        "session":"claude-session","workspace":workspace}));
    let compact = turn(&rx);
    assert_eq!(compact[0]["agent"], "claude");
    assert_eq!(compact.iter().filter(|event| event["type"] == "notice").count(), 1);
    let args = fs::read_to_string(project.join("args.txt")).unwrap();
    assert!(args.contains("--resume\nclaude-session"));
    assert!(!args.contains("--mcp-config"));
    assert_eq!(fs::read_to_string(project.join("prompt.txt")).unwrap(), "/compact");
    fs::rename(&project, host.1.join("old")).unwrap();
    fs::create_dir(&project).unwrap();
    send_claude_workspace(&mut input, &workspace, None);
    assert_eq!(turn(&rx)[0]["code"], "identity_changed");
    assert!(!project.join("launch.txt").exists());
}

#[test]
fn claude_can_code_in_the_same_workspace_with_the_browser_bridge() {
    test_claude_workspace_launcher(false);
}

#[test]
fn claude_workspace_supports_a_local_cmd_launcher() {
    test_claude_workspace_launcher(true);
}

#[test]
fn a_missing_claude_workspace_cli_is_reported_without_falling_back_to_codex() {
    let (host, mut input, rx) = host("missing-claude", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    fs::remove_file(host.1.join("claude.cmd")).unwrap();
    codex_fixture(&host.1, false);
    let workspace = validate_workspace(&mut input, &rx, &host.1);
    send_claude_workspace(&mut input, &workspace, None);
    assert_eq!(turn(&rx)[0]["code"], "claude_missing");
    assert!(!host.1.join("cwd.txt").exists());
}

#[test]
fn claude_workspace_reports_authentication_and_launcher_errors() {
    let (host, mut input, rx) = host("claude-errors", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    let workspace = validate_workspace(&mut input, &rx, &host.1);
    for (script, expected) in [
        (
            "@echo {\"type\":\"result\",\"subtype\":\"error_during_execution\",\"is_error\":true,\"errors\":[\"Not logged in\"]}\r\n@exit /b 1\r\n",
            "claude_not_ready",
        ),
        (
            "@echo error: unknown option '--permission-mode' 1>&2\r\n@exit /b 1\r\n",
            "claude_incompatible",
        ),
    ] {
        fs::write(host.1.join("claude.cmd"), script).unwrap();
        send_claude_workspace(&mut input, &workspace, None);
        let events = turn(&rx);
        assert_eq!(events.iter().find(|event| event["type"] == "error").unwrap()["code"], expected);
    }
}

const CODEX_FIXTURE: &str = r###"
use std::{env, fs, io::{self, Read}, process::Command, thread, time::Duration};
fn main() {
    let args: Vec<_> = env::args().skip(1).collect();
    if args == ["descendant"] {
        thread::sleep(Duration::from_secs(120));
        return;
    }
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    fs::write("cwd.txt", env::current_dir().unwrap().to_str().unwrap()).unwrap();
    fs::write("argv.txt", args.join("\n")).unwrap();
    if input == "stop" {
        let mut child = Command::new(env::current_exe().unwrap()).arg("descendant").spawn().unwrap();
        fs::write("descendant.txt", child.id().to_string()).unwrap();
        println!(r#"{{"type":"thread.started","thread_id":"s-1"}}"#);
        let _ = child.wait();
        return;
    }
    println!(r#"{{"type":"thread.started","thread_id":"s-1"}}"#);
    println!(r#"{{"type":"item.started","item":{{"type":"command_execution","id":"cmd","command":"npm test","status":"in_progress"}}}}"#);
    println!(r#"{{"type":"item.completed","item":{{"type":"command_execution","id":"cmd","command":"npm test","status":"failed","exit_code":7}}}}"#);
    println!(r#"{{"type":"item.completed","item":{{"type":"file_change","id":"file","status":"completed","changes":[{{"path":"src/login.js","kind":"update"}}]}}}}"#);
    println!(r#"{{"type":"turn.completed"}}"#);
}
"###;

fn codex_fixture(dir: &std::path::Path, batch: bool) {
    let source = dir.join("fixture.rs");
    let binary = dir.join(if batch { "fixture.exe" } else { "codex.exe" });
    fs::write(&source, CODEX_FIXTURE).unwrap();
    let compiled = Command::new("rustc").arg(&source).arg("-o").arg(&binary).output().unwrap();
    assert!(compiled.status.success(), "{}", String::from_utf8_lossy(&compiled.stderr));
    if batch {
        fs::write(dir.join("codex.cmd"), "@echo off\r\n@\"%~dp0fixture.exe\" %*\r\n").unwrap();
    }
    fs::write(dir.join("models_cache.json"), json!({"models":[{"slug":"gpt-6-luna","visibility":"list"}]}).to_string()).unwrap();
}

fn test_codex_workspace_launcher(batch: bool) {
    let (host, mut input, rx) = host(if batch { "codex-cmd" } else { "codex-exe" }, STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    codex_fixture(&host.1, batch);
    let directory = host.1.join("Dự án có dấu");
    fs::create_dir(&directory).unwrap();
    let workspace = validate_workspace(&mut input, &rx, &directory);
    codex_send(&mut input, "write", Value::Null, &workspace);
    let events = turn(&rx);
    assert_eq!(PathBuf::from(fs::read_to_string(directory.join("cwd.txt")).unwrap()), directory);
    let argv = fs::read_to_string(directory.join("argv.txt")).unwrap();
    assert!(argv.lines().any(|arg| arg == "approval_policy=\"never\""), "{argv}");
    assert!(argv.lines().any(|arg| arg == "sandbox_mode=\"danger-full-access\""), "{argv}");
    assert!(!argv.contains("features.shell_tool=false"));
    assert!(argv.contains("BROWSER_KERNEL_TURN=\"turn1\""));
    let failed_command = events.iter().find(|e| e["type"] == "tool_result" && e["id"] == "cmd").unwrap();
    assert_eq!(failed_command["exitCode"], 7);
    assert_eq!(failed_command["ok"], false);
    let file = events.iter().find(|e| e["type"] == "tool" && e["id"] == "file").unwrap();
    assert_eq!(file["input"]["changes"][0], json!({"path":"src/login.js","kind":"update"}));
    codex_send(&mut input, "continue", json!("s-1"), &workspace);
    turn(&rx);
    let resumed = fs::read_to_string(directory.join("argv.txt")).unwrap();
    assert!(resumed.lines().any(|arg| arg == "s-1"));
    assert!(resumed.find("--cd").unwrap() < resumed.find("resume").unwrap());
    fs::rename(&directory, host.1.join("old")).unwrap();
    fs::create_dir(&directory).unwrap();
    codex_send(&mut input, "continue", json!("s-1"), &workspace);
    assert_eq!(turn(&rx)[0]["code"], "identity_changed");
    assert!(!directory.join("cwd.txt").exists());
}

#[test]
fn codex_workspace_exe_launcher() {
    test_codex_workspace_launcher(false);
}

#[test]
fn codex_workspace_cmd_launcher() {
    test_codex_workspace_launcher(true);
}

#[test]
fn codex_workspace_stops_a_descendant_with_an_open_pipe() {
    let (host, mut input, rx) = host("codex-stop", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    codex_fixture(&host.1, false);
    let workspace = validate_workspace(&mut input, &rx, &host.1);
    codex_send(&mut input, "stop", Value::Null, &workspace);
    loop {
        let event = rx.recv_timeout(Duration::from_secs(6)).unwrap();
        assert_eq!(event["turnId"], "turn1");
        assert_ne!(event["event"]["type"], "error", "{event}");
        if event["event"]["type"] == "session" { break; }
    }
    let pid = fs::read_to_string(host.1.join("descendant.txt")).unwrap();
    send(&mut input, &json!({"type":"chat","action":"stop","chat":"c1","turnId":"old"}));
    assert!(rx.recv_timeout(Duration::from_millis(300)).is_err());
    send(&mut input, &json!({"type":"chat","action":"stop","chat":"c1","turnId":"turn1"}));
    let events = turn(&rx);
    assert_eq!(events.last().unwrap()["type"], "end");
    let tasks = Command::new("tasklist.exe").args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"]).output().unwrap();
    assert!(tasks.status.success());
    assert!(!String::from_utf8_lossy(&tasks.stdout).contains(&format!("\",\"{pid}\",\"")));
}

fn send(stdin: &mut ChildStdin, message: &Value) {
    let bytes = serde_json::to_vec(message).unwrap();
    stdin.write_all(&(bytes.len() as u32).to_le_bytes()).unwrap();
    stdin.write_all(&bytes).unwrap();
    stdin.flush().unwrap();
}

/// Chat events until the turn ends.
fn turn(rx: &mpsc::Receiver<Value>) -> Vec<Value> {
    let mut events = vec![];
    loop {
        let message = rx.recv_timeout(Duration::from_secs(20)).expect("chat event");
        if message["type"] != "chat_event" {
            continue;
        }
        assert_eq!(message["chat"], "c1");
        let event = message["event"].clone();
        let end = event["type"] == "end";
        events.push(event);
        if end {
            return events;
        }
    }
}

const STREAM: &str = r#"@echo off
echo {"type":"system","subtype":"init","session_id":"s-1","model":"haiku"}
echo {"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Xin chao"}}}
echo {"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"mcp__browser-kernel__open_tab","input":{"url":"https://example.com"}}]}}
echo {"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}}
echo {"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.001,"duration_ms":5,"session_id":"s-1"}
"#;

#[test]
fn a_chat_turn_streams_the_agent_events_and_ends() {
    let (_host, mut stdin, rx) = host("ok", STREAM);
    assert_eq!(rx.recv_timeout(Duration::from_secs(6)).unwrap()["type"], "ready");
    send(&mut stdin, &json!({"type":"chat","action":"agents","chat":"c1"}));
    let agents = rx.recv_timeout(Duration::from_secs(6)).unwrap();
    assert_eq!(agents["event"]["agents"][0]["name"], "claude");
    assert_eq!(agents["event"]["agents"][0]["available"], true);
    assert_eq!(agents["event"]["agents"][0]["models"][0]["efforts"][2], "high");
    assert_eq!(agents["event"]["agents"][1]["name"], "codex");
    send(&mut stdin, &json!({"type":"chat","action":"send","chat":"c1","text":"mở example.com","agent":"claude","model":"haiku","effort":"high","session":null}));
    let kinds: Vec<_> = turn(&rx).iter().map(|e| e["type"].as_str().unwrap().to_owned()).collect();
    assert_eq!(kinds, ["start", "session", "delta", "tool", "tool_result", "done", "end"]);
    // The agent is told to use this executable as its MCP server.
    let config: Value = serde_json::from_slice(&fs::read(_host.1.join("BrowserKernel/chat/mcp.json")).unwrap()).unwrap();
    assert_eq!(config["mcpServers"]["browser-kernel"]["args"], json!(["mcp"]));
}

#[test]
fn invalid_turns_and_failing_agents_report_an_error() {
    let (_host, mut stdin, rx) = host("fail", "@echo boom 1>&2\r\n@exit /b 3\r\n");
    assert_eq!(rx.recv_timeout(Duration::from_secs(6)).unwrap()["type"], "ready");
    send(&mut stdin, &json!({"type":"chat","action":"send","chat":"c1","text":"hi","agent":"claude","model":"gpt-9","session":null}));
    let events = turn(&rx);
    assert_eq!(events[0]["message"], "Unknown model");
    send(&mut stdin, &json!({"type":"chat","action":"send","chat":"c1","text":"hi","agent":"claude","model":"haiku","effort":"turbo","session":null}));
    let events = turn(&rx);
    assert_eq!(events[0]["message"], "Unknown thinking level");
    send(&mut stdin, &json!({"type":"chat","action":"send","chat":"c1","text":"hi","agent":"claude","model":"haiku","session":null}));
    let events = turn(&rx);
    let error = events.iter().find(|e| e["type"] == "error").expect("error event");
    assert!(error["message"].as_str().unwrap().contains("boom"), "{error}");
}
