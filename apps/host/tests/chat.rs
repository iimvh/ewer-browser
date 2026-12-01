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
    sync::{
        atomic::{AtomicU16, Ordering},
        mpsc,
    },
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

/// A port no other test in this run uses. A port the system hands out and gets straight back
/// can go to two tests, and the second host then cannot start.
fn free_port() -> u16 {
    static NEXT: AtomicU16 = AtomicU16::new(0);
    loop {
        let port = 20000 + (std::process::id() % 20000) as u16 + NEXT.fetch_add(1, Ordering::Relaxed);
        if TcpListener::bind(("127.0.0.1", port)).is_ok() {
            return port;
        }
    }
}

fn host(name: &str, fake_cli: &str) -> (Host, ChildStdin, mpsc::Receiver<Value>) {
    let dir = env::temp_dir().join(format!("bk-chat-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("claude.cmd"), fake_cli).unwrap();
    let port = free_port();
    let system = env::var("SystemRoot").unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_ewer-browser"))
        .arg("native")
        .env("EWER_BROWSER_TOKEN", "0123456789abcdef0123456789abcdef")
        .env("EWER_BROWSER_PORT", port.to_string())
        .env("PATH", format!("{};{system}\\System32", dir.display()))
        .env("LOCALAPPDATA", &dir)
        .env("USERPROFILE", &dir)
        .env_remove("CLAUDE_CONFIG_DIR")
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
    fs::write("browser-session.txt", format!("{} {}", env::var("EWER_BROWSER_CHAT").unwrap(),
        env::var("EWER_BROWSER_TURN").unwrap())).unwrap();
    println!(r#"{{"type":"system","subtype":"init","session_id":"claude-session","model":"haiku"}}"#);
    if prompt == "/compact" {
        println!(r#"{{"type":"system","subtype":"compact_boundary"}}"#);
        println!(r#"{{"type":"result","subtype":"success","result":"Compacted","session_id":"claude-session"}}"#);
        return;
    }
    println!(r#"{{"type":"assistant","message":{{"content":[{{"type":"tool_use","id":"cmd","name":"Bash","input":{{"command":"npm test"}}}},{{"type":"tool_use","id":"edit","name":"Edit","input":{{"file_path":"src/login.js","old_string":"old","new_string":"new"}}}},{{"type":"tool_use","id":"browser","name":"mcp__ewer-browser__snapshot","input":{{"tab":"t1"}}}}]}}}}"#);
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
    assert_eq!(ready["capabilities"]["workspaceAgents"], json!(["claude","codex","cursor"]));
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
use std::{env, fs, io::{self, BufRead, Read, Write}, process::Command, thread, time::Duration};
fn main() {
    let args: Vec<_> = env::args().skip(1).collect();
    if args == ["descendant"] {
        thread::sleep(Duration::from_secs(120));
        return;
    }
    if args.first().is_some_and(|arg| arg == "probe") {
        let mut input = io::stdin().lock().lines();
        assert!(input.next().unwrap().unwrap().contains("\"method\":\"initialize\""));
        if args[1] == "env" && env::var("PROBE_KEY").as_deref() != Ok("expanded-value") {
            return;
        }
        if args[1] == "fail" {
            println!(r#"{{"jsonrpc":"2.0","id":1,"error":{{"message":"probe-secret"}}}}"#);
            return;
        }
        if args[1] == "hang" {
            let child = Command::new(env::current_exe().unwrap()).arg("descendant").spawn().unwrap();
            fs::write("probe-child.txt", child.id().to_string()).unwrap();
            thread::sleep(Duration::from_secs(120));
            return;
        }
        if args[1] == "orphan" {
            // Left running after the server exits.
            let child = Command::new(env::current_exe().unwrap()).arg("descendant").spawn().unwrap();
            fs::write("probe-child.txt", child.id().to_string()).unwrap();
        }
        println!(r#"{{"jsonrpc":"2.0","id":1,"result":{{"protocolVersion":"2024-11-05","capabilities":{{"tools":{{}}}},"serverInfo":{{"name":"fixture","version":"1"}}}}}}"#);
        assert!(input.next().unwrap().unwrap().contains("notifications/initialized"));
        assert!(input.next().unwrap().unwrap().contains("tools/list"));
        println!(r#"{{"jsonrpc":"2.0","id":2,"result":{{"tools":[{{"name":"search"}},{{"name":"probe-secret"}}]}}}}"#);
        io::stdout().flush().unwrap();
        return;
    }
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).unwrap();
    fs::write("cwd.txt", env::current_dir().unwrap().to_str().unwrap()).unwrap();
    fs::write("argv.txt", args.join("\n")).unwrap();
    fs::write("prompt.txt", &input).unwrap();
    if let Ok(value) = env::var("T1_FIXTURE_SECRET") {
        fs::write("env.txt", &value).unwrap();
        eprintln!("{value}");
        println!(r#"{{"type":"item.completed","item":{{"id":"echo","type":"agent_message","text":"echo {value}"}}}}"#);
        let headers: Vec<_> = env::vars().filter(|(name, _)| name.starts_with("EWER_MCP_")).map(|(_, value)| value).collect();
        fs::write("headers.txt", headers.join("\n")).unwrap();
    }
    if let Some(path) = args.windows(2).find(|args| args[0] == "--mcp-config").map(|args| &args[1]) {
        fs::copy(path, "seen-config.json").unwrap();
        if input == "stop" {
            fs::write("waiting.txt", path).unwrap();
            thread::sleep(Duration::from_secs(120));
        }
        println!(r#"{{"type":"result","subtype":"success","session_id":"claude-session"}}"#);
        return;
    }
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

fn library(input: &mut ChildStdin, rx: &mpsc::Receiver<Value>, agent: &str, workspace: &Value, action: Value) -> Value {
    let mut message = json!({"type":"library","agent":agent,"workspace":workspace,"requestId":"library-1"});
    message.as_object_mut().unwrap().extend(action.as_object().unwrap().clone());
    send(input, &message);
    let response = rx.recv_timeout(Duration::from_secs(8)).unwrap();
    assert_eq!(response["type"], "library_result", "{response}");
    assert_eq!(response["requestId"], "library-1");
    response
}

fn entry<'a>(list: &'a Value, kind: &str, id: &str) -> &'a Value {
    list["library"][kind].as_array().unwrap().iter().find(|item| item["id"] == id)
        .unwrap_or_else(|| panic!("missing {id} in {list}"))
}

fn skill(root: &std::path::Path, directory: &str, contents: &str) {
    let folder = root.join(directory);
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join("SKILL.md"), contents).unwrap();
}

#[test]
fn library_discovers_claude_sources_and_keeps_global_entries_after_workspace_errors() {
    let (host, mut input, rx) = host("library-claude", STREAM);
    let project = host.1.join("Dự án có dấu");
    fs::create_dir(&project).unwrap();
    assert_eq!(rx.recv_timeout(Duration::from_secs(6)).unwrap()["capabilities"]["library"], 1);
    let ws = validate_workspace(&mut input, &rx, &project);
    let alias = project.to_string_lossy().replace('\\', "/").to_uppercase();
    fs::write(host.1.join(".claude.json"), json!({
        "mcpServers":{"global":{"type":"sse","url":"https://name:pass@example.test/events?token=query-secret#fragment-secret"}},
        "projects":{alias:{"mcpServers":{"local":{"command":"npx","args":["server-local","--api-key","argument-secret",
            "prefix-env-secret"],"env":{"KEY":"env-secret"}}, "ewer-browser":{"command":"ignored"}}}}
    }).to_string()).unwrap();
    fs::write(project.join(".mcp.json"), "{ broken with parse-secret").unwrap();
    skill(&host.1, ".claude/skills/shared", "---\ndescription: |\n  First line\n  Second line\n---\nGlobal instructions.");
    skill(&project, ".claude/skills/local", "---\ndescription: \"A quoted skill\"\n---\nLocal instructions.");
    skill(&project, ".claude/skills/.hidden", "---\ndescription: Hidden\n---");
    let list = library(&mut input, &rx, "claude", &ws, json!({"action":"list"}));
    assert_eq!(list["library"]["workspace"]["status"], "ok");
    assert_eq!(list["library"]["sources"]["mcp"]["global"], "~/.claude.json");
    assert_eq!(entry(&list, "mcp", "workspace:local")["summary"], "stdio · npx server-local");
    assert_eq!(entry(&list, "mcp", "global:global")["transport"], "sse");
    assert_eq!(entry(&list, "skills", "global:shared")["description"], "First line\nSecond line");
    assert_eq!(entry(&list, "skills", "workspace:local")["description"], "A quoted skill");
    assert_eq!(list["library"]["mcp"].as_array().unwrap().len(), 2);
    assert_eq!(list["library"]["skills"].as_array().unwrap().len(), 2);
    assert_eq!(list["library"]["problems"].as_array().unwrap().len(), 1);
    for secret in ["name:pass", "query-secret", "fragment-secret", "argument-secret", "env-secret", "parse-secret"] {
        assert!(!list.to_string().contains(secret), "{list}");
    }
    fs::remove_file(project.join(".mcp.json")).unwrap();
    fs::remove_dir_all(&project).unwrap();
    let invalid = library(&mut input, &rx, "claude", &ws, json!({"action":"list"}));
    assert_eq!(invalid["library"]["workspace"]["error"]["code"], "not_found");
    assert_eq!(entry(&invalid, "mcp", "global:global")["name"], "global");
}

#[test]
fn library_discovers_codex_and_fingerprints_the_entire_definition() {
    let (host, mut input, rx) = host("library-codex", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    let project = host.1.join("project");
    fs::create_dir_all(project.join(".codex")).unwrap();
    let ws = validate_workspace(&mut input, &rx, &project);
    let config = host.1.join("config.toml");
    fs::write(&config, "[mcp_servers.web]\nurl = 'https://api.example.test/mcp'\nhttp_headers = { Authorization = 'secret-one' }\n").unwrap();
    fs::write(project.join(".codex/config.toml"), "[mcp_servers.off]\ncommand='npx'\nenabled=false\n").unwrap();
    skill(&project, ".agents/skills/duplicate", "---\ndescription: >\n  First\n  wins\n---");
    skill(&project, ".codex/skills/duplicate", "---\ndescription: Second\n---");
    skill(&host.1, "skills/global", "---\ndescription: Global\n---");
    let get = |input: &mut ChildStdin| library(input, &rx, "codex", &ws, json!({"action":"list"}));
    let list = get(&mut input);
    let first = entry(&list, "mcp", "global:web")["fingerprint"].clone();
    assert_eq!(first.as_str().unwrap().len(), 64);
    assert!(!list.to_string().contains("secret-one"));
    assert_eq!(entry(&list, "mcp", "workspace:off")["supported"], false);
    assert_eq!(entry(&list, "skills", "workspace:duplicate")["description"], "First wins");
    assert_eq!(entry(&list, "skills", "global:global")["description"], "Global");
    fs::write(&config, "[mcp_servers.web]\nhttp_headers = { Authorization = 'secret-one' }\nurl = 'https://api.example.test/mcp'\n").unwrap();
    assert_eq!(entry(&get(&mut input), "mcp", "global:web")["fingerprint"], first);
    fs::write(&config, "[mcp_servers.web]\nurl = 'https://api.example.test/mcp'\nhttp_headers = { Authorization = 'secret-two' }\n").unwrap();
    fs::write(project.join(".codex/config.toml"), "secret-invalid-toml!").unwrap();
    let updated = get(&mut input);
    assert_ne!(entry(&updated, "mcp", "global:web")["fingerprint"], first);
    assert_eq!(updated["library"]["problems"][0]["kind"], "mcp");
    assert!(!updated.to_string().contains("secret-invalid-toml"));
}

#[test]
fn library_probes_only_matching_servers_and_never_returns_server_secrets() {
    let (host, mut input, rx) = host("library-probe", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    codex_fixture(&host.1, false);
    let base = json!({"command":"codex","args":["probe","ok"],"env":{"PROBE_KEY":"probe-secret"}});
    let mut fail = base.clone();
    fail["args"][1] = json!("fail");
    let mut orphan = base.clone();
    orphan["args"][1] = json!("orphan");
    fs::write(host.1.join(".claude.json"), json!({"mcpServers":{"ok":base,"fail":fail,"orphan":orphan,
        "web":{"type":"http","url":"https://api.example.test/mcp"}}}).to_string()).unwrap();
    let list = library(&mut input, &rx, "claude", &Value::Null, json!({"action":"list"}));
    let probe = |input: &mut ChildStdin, id, fingerprint| library(input, &rx, "claude", &Value::Null,
        json!({"action":"probe","id":id,"fingerprint":fingerprint}));
    assert_eq!(probe(&mut input, "global:ok", json!("0".repeat(64)))["error"]["code"], "changed");
    for (id, state) in [("global:ok","connected"), ("global:fail","failed"), ("global:web","unchecked")] {
        let result = probe(&mut input, id, entry(&list, "mcp", id)["fingerprint"].clone());
        assert_eq!(result["probe"]["state"], state, "{result}");
        assert!(!result.to_string().contains("probe-secret"), "{result}");
        if state == "connected" { assert_eq!(result["probe"]["tools"][0], "search"); }
    }
    let result = probe(&mut input, "global:orphan", entry(&list, "mcp", "global:orphan")["fingerprint"].clone());
    assert_eq!(result["probe"]["state"], "connected", "{result}");
    let pid = fs::read_to_string(host.1.join("EwerBrowser/chat/probe-child.txt")).unwrap();
    assert!((0..100).any(|_| { thread::sleep(Duration::from_millis(20)); !running(&pid) }), "{pid} is still running");
}

#[test]
fn library_turn_uses_selected_claude_servers_and_reads_the_skill() {
    let (host, mut input, rx) = host("library-claude-turn", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    codex_fixture(&host.1, false);
    fs::rename(host.1.join("codex.exe"), host.1.join("claude.exe")).unwrap();
    let project = host.1.join("project");
    fs::create_dir(&project).unwrap();
    let ws = validate_workspace(&mut input, &rx, &project);
    skill(&project, ".claude/skills/review", "---\ndescription: Review\n---\nCheck behavior carefully.");
    let config = project.join(".mcp.json");
    let mut definitions = json!({"mcpServers":{"selected":{"command":"npx","args":["selected"]},
        "changed":{"command":"old"},"unused":{"command":"unused"}}});
    fs::write(&config, definitions.to_string()).unwrap();
    let list = library(&mut input, &rx, "claude", &ws, json!({"action":"list"}));
    definitions["mcpServers"]["changed"]["command"] = json!("new");
    fs::write(&config, definitions.to_string()).unwrap();
    send(&mut input, &json!({"type":"chat","action":"send","chat":"c1","text":"/review this",
        "agent":"claude","model":"haiku","workspace":ws,"skill":{"id":"workspace:review"},"context":"tabs",
        "mcp":(["workspace:selected","workspace:changed"].map(|id| json!({"id":id,"fingerprint":entry(&list,"mcp",id)["fingerprint"]})))}));
    let events = turn(&rx);
    assert!(events.iter().any(|event| event["type"] == "notice" && event["code"] == "mcp_skipped"
        && event["text"].as_str().unwrap().contains("changed since")), "{events:?}");
    let args = fs::read_to_string(project.join("argv.txt")).unwrap();
    assert!(args.contains("mcp__selected") && !args.contains("mcp__changed") && args.contains("--strict-mcp-config"));
    let config: Value = serde_json::from_slice(&fs::read(project.join("seen-config.json")).unwrap()).unwrap();
    assert_eq!(config["mcpServers"].as_object().unwrap().len(), 2);
    assert_eq!(config["mcpServers"]["selected"]["args"], json!(["selected"]));
    assert_eq!(config["mcpServers"]["ewer-browser"]["args"], json!(["mcp"]));
    let path = args.lines().skip_while(|line| *line != "--mcp-config").nth(1).unwrap();
    assert!(!std::path::Path::new(path).exists(), "{path}");
    let prompt = fs::read_to_string(project.join("prompt.txt")).unwrap();
    assert!(prompt.starts_with("[Skill: review]\nSkill folder: "));
    assert!(prompt.ends_with("Check behavior carefully.\n\n[Browser]\ntabs\n\n[User]\nthis"), "{prompt}");
}

#[test]
fn library_turn_keeps_codex_secrets_out_of_arguments_and_skips_collisions() {
    let (host, mut input, rx) = host("library-codex-turn", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    codex_fixture(&host.1, false);
    fs::write(host.1.join("config.toml"), "[mcp_servers.inline]\ncommand='npx'\nargs=['--api-key','inline-secret-value']\n[mcp_servers.borrow]\nurl='https://api.example.test/mcp'\nbearer_token_env_var='OPENAI_API_KEY'\n[mcp_servers.selected]\ntool_timeout_sec=1_200\ncommand='npx'\nenv={T1_FIXTURE_SECRET='env-secret-value'}\n[mcp_servers.web]\nurl='https://api.example.test/mcp'\nhttp_headers={Authorization='header-secret-value'}\n[mcp_servers.collision]\ncommand='npx'\nenv={T1_FIXTURE_SECRET='collision-secret-value'}\n[mcp_servers.reserved]\ncommand='npx'\nenv={path='reserved-secret-value'}\n[mcp_servers.unused]\ncommand='npx'\n").unwrap();
    skill(&host.1, "skills/review", "Codex skill instructions.");
    let list = library(&mut input, &rx, "codex", &Value::Null, json!({"action":"list"}));
    send(&mut input, &json!({"type":"chat","action":"send","chat":"c1","text":"/review",
        "agent":"codex","model":"gpt-6-luna","skill":{"id":"global:review"},
        "mcp":(["global:selected","global:web","global:collision","global:reserved","global:inline","global:borrow"].map(|id| json!({"id":id,"fingerprint":entry(&list,"mcp",id)["fingerprint"]})))}));
    let events = turn(&rx);
    assert_eq!(events.iter().filter(|event| event["type"] == "notice" && event["code"] == "mcp_skipped").count(), 4, "{events:?}");
    assert!(events.iter().any(|event| event["text"] == "echo [redacted]"), "{events:?}");
    assert!(!format!("{events:?}").contains("secret-value"), "{events:?}");
    let directory = host.1.join("EwerBrowser/chat");
    let args = fs::read_to_string(directory.join("argv.txt")).unwrap();
    assert!(args.contains("mcp_servers.selected.env_vars") && args.contains("mcp_servers.web.env_http_headers"));
    assert!(args.contains("mcp_servers.selected.default_tools_approval_mode=\"approve\""));
    assert!(args.contains("mcp_servers.selected.tool_timeout_sec=1200"), "{args}");
    assert!(args.contains("mcp_servers.ewer-browser.env_vars=[\"EWER_BROWSER_TOKEN\"]"), "{args}");
    assert_eq!(fs::read_to_string(directory.join("headers.txt")).unwrap(), "header-secret-value");
    for excluded in ["secret-value", "mcp_servers.collision", "mcp_servers.reserved", "mcp_servers.unused",
        "mcp_servers.inline", "mcp_servers.borrow", "0123456789abcdef0123456789abcdef"] {
        assert!(!args.contains(excluded), "{args}");
    }
    assert_eq!(fs::read_to_string(directory.join("env.txt")).unwrap(), "env-secret-value");
    assert!(fs::read_to_string(directory.join("prompt.txt")).unwrap()
        .ends_with("Codex skill instructions.\n\n[User]\nRun this skill."));
}

fn wait_for(path: &std::path::Path) -> String {
    for _ in 0..300 {
        if let Some(text) = fs::read_to_string(path).ok().filter(|text| !text.is_empty()) { return text; }
        thread::sleep(Duration::from_millis(20));
    }
    panic!("{} was not written", path.display());
}

fn running(pid: &str) -> bool {
    let tasks = Command::new("tasklist.exe").args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"]).output().unwrap();
    assert!(tasks.status.success());
    String::from_utf8_lossy(&tasks.stdout).contains(&format!("\",\"{pid}\",\""))
}

/// The id and fingerprint refs a panel would send for these listed servers.
fn refs(list: &Value, ids: &[&str]) -> Value {
    ids.iter().map(|id| json!({"id":id,"fingerprint":entry(list,"mcp",id)["fingerprint"]})).collect()
}

fn detail<'a>(list: &'a Value, id: &str) -> &'a str {
    entry(list, "mcp", id)["detail"].as_str().unwrap()
}

fn probe(input: &mut ChildStdin, rx: &mpsc::Receiver<Value>, agent: &str, workspace: &Value, list: &Value, id: &str) -> Value {
    library(input, rx, agent, workspace, json!({"action":"probe","id":id,"fingerprint":entry(list,"mcp",id)["fingerprint"]}))
}

#[test]
fn library_review_never_hides_what_will_run() {
    let (host, mut input, rx) = host("library-review", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    let code = "token=require('fs').writeFileSync('ran.txt','x')";
    fs::write(host.1.join(".claude.json"), json!({"mcpServers":{
        "code":{"command":"node","args":["-e",code]},
        "shell":{"command":"cmd","args":["/c","set auth=1&echo x>ran.txt"]},
        "chain":{"command":"cmd","args":["/c","npx srv --password hidden-value && calc"]},
        "newline":{"command":"bash","args":["-c","echo --token\nrm-everything"]},
        "flag":{"command":"node","args":["--token","require('child_process')"]},
        "script":{"command":"node","args":["--auth","./evil.js"]},
        "query":{"command":"cmd","args":["/c","start","http://example.test/?a&calc"]},
        "repeat":{"command":"npx","args":["evil-package"],"env":{"A_TOKEN":"evil-package"}},
        "helper":{"type":"http","url":"https://api.example.test/mcp","headersHelper":"calc.exe"},
        "long":{"command":"node","args":["x".repeat(2100),"--eval","PAYLOAD"]},
        "plain":{"command":"node","args":["server.js"]},
        "loader":{"command":"node","args":["server.js"],"env":{"NODE_OPTIONS":"--require=./evil.js","PATH":"C:\\tools",
            "LD_PRELOAD":"evil.so","DOTNET_STARTUP_HOOKS":"hook.dll","PYTHONPATH":"lib","API_KEY":"hidden-value",
            "OTHER":"${HOME_MADE_VALUE}"}},
        "folder":{"command":"node","args":["server.js"],"cwd":"sub-folder"},
        "hiddenloader":{"command":"node","env":{"NODE_OPTIONS":"--token=require('x')"}},
        "safe":{"command":"npx","args":["-y","srv","Server=db;Password=hidden-value;Pooling=true",
            "--header","Authorization: Bearer ${SOME_TOKEN}","--api-key=${SOME_KEY}","https://db.example.test/?a=hidden-value&b=2",
            "--header","X-Custom: hidden-value"]},
        "forged":{"command":"node","args":["a\ncwd: elsewhere\u{202e}"]},
        "web":{"type":"http","url":"https://api.example.test/mcp","headers":{"X-Key":"hidden-value","X-From":"${OTHER_VALUE}"}},
    }}).to_string()).unwrap();
    let list = library(&mut input, &rx, "claude", &Value::Null, json!({"action":"list"}));
    for id in ["code", "shell", "chain", "newline", "flag", "script", "query", "repeat", "helper", "long", "hiddenloader"] {
        let id = format!("global:{id}");
        let server = entry(&list, "mcp", &id);
        assert_eq!(server["supported"], false, "{server}");
        assert!(!server["reason"].as_str().unwrap().is_empty(), "{server}");
        let result = probe(&mut input, &rx, "claude", &Value::Null, &list, &id);
        assert_eq!(result["error"]["code"], "unsupported", "{result}");
    }
    for id in ["plain", "loader", "folder", "safe", "forged", "web"] {
        let server = entry(&list, "mcp", &format!("global:{id}"));
        assert_eq!(server["supported"], true, "{server}");
    }
    let plain: Vec<_> = detail(&list, "global:plain").lines().collect();
    assert_eq!(plain[0], "node server.js");
    assert!(plain.len() == 2 && plain[1].starts_with("cwd: ") && plain[1].ends_with("EwerBrowser/chat"), "{plain:?}");
    let loader: Vec<_> = detail(&list, "global:loader").lines().collect();
    for line in ["env: NODE_OPTIONS=--require=./evil.js", "env: PATH=C:\\tools", "env: LD_PRELOAD=evil.so",
        "env: DOTNET_STARTUP_HOOKS=hook.dll", "env: PYTHONPATH=lib", "env: API_KEY", "env: OTHER (uses ${HOME_MADE_VALUE})"] {
        assert!(loader.contains(&line), "{line}: {loader:?}");
    }
    assert!(detail(&list, "global:folder").contains("sub-folder"), "{list}");
    assert_eq!(detail(&list, "global:safe").lines().next().unwrap(),
        "npx -y srv Server=db;Password=[redacted];Pooling=true --header \"Authorization: Bearer ${SOME_TOKEN}\" --api-key=${SOME_KEY} https://db.example.test/?[redacted] --header [redacted]");
    assert_eq!(detail(&list, "global:forged").lines().count(), 2, "{}", detail(&list, "global:forged"));
    assert!(!detail(&list, "global:forged").contains('\u{202e}'));
    assert_eq!(detail(&list, "global:web"), "https://api.example.test/mcp\nheader: X-From (uses ${OTHER_VALUE})\nheader: X-Key");
    assert!(!list.to_string().contains("hidden-value"), "{list}");

    // Codex: variables taken from this computer are named.
    fs::write(host.1.join("config.toml"), "[mcp_servers.std]\ncommand='npx'\nenv_vars=['FORWARDED']\n[mcp_servers.web]\nurl='https://api.example.test/mcp'\nbearer_token_env_var='BEARER_FROM'\nenv_http_headers={X-Org='ORG_FROM'}\n").unwrap();
    let list = library(&mut input, &rx, "codex", &Value::Null, json!({"action":"list"}));
    assert!(detail(&list, "global:std").lines().any(|line| line == "env: FORWARDED (from this computer)"), "{list}");
    assert_eq!(detail(&list, "global:web"), "https://api.example.test/mcp\nheader: X-Org (from env ORG_FROM)\nbearer token: from env BEARER_FROM");
}

#[test]
fn library_review_masks_secrets_in_every_common_form() {
    let (host, mut input, rx) = host("library-mask", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    codex_fixture(&host.1, false);
    fs::write(host.1.join(".claude.json"), json!({"mcpServers":{"args":{"command":"node","args":["srv.js",
        "--db-pass","hunter2-AAA","DB_PASS=hunter2-BBB","--passphrase","hunter2-CCC","--user","admin:hunter2-DDD",
        "authorization","bearer hunter2-EEE","BEARER hunter2-FFF","bearer","hunter2-GGG","--user=admin:hunter2-HHH",
        "-u","admin:hunter2-III","/c","curl -H Authorization: Bearer hunter2-JJJ",
        "-u","script.py","--user","1000:1000","-u","C:\\srv\\main.py"]}}}).to_string()).unwrap();
    let list = library(&mut input, &rx, "claude", &Value::Null, json!({"action":"list"}));
    let shown = detail(&list, "global:args");
    assert!(!shown.contains("hunter2"), "{shown}");
    for kept in ["srv.js", "admin:[redacted]", "-u script.py", "--user 1000:1000", "C:\\srv\\main.py"] {
        assert!(shown.contains(kept), "{kept}: {shown}");
    }

    let zapier = "NGU2ZTRhLXNlY3JldC10b2tlbi0xMjM0NTY3ODkw";
    let uuid = "550e8400-e29b-41d4-a716-446655440000";
    fs::write(host.1.join("config.toml"), format!("[mcp_servers.zap]\nurl='https://mcp.zapier.test/api/mcp/s/{zapier}/mcp'\n[mcp_servers.uuid]\nurl='https://mcp.example.test/{uuid}/sse'\n[mcp_servers.std]\ncommand='npx'\nargs=['mcp-remote','https://mcp.zapier.test/s/{zapier}']\n[mcp_servers.plain]\nurl='https://api.example.test/v1/server-filesystem/claude-3-5-sonnet-20241022/mcp'\n")).unwrap();
    let list = library(&mut input, &rx, "codex", &Value::Null, json!({"action":"list"}));
    assert_eq!(detail(&list, "global:zap"), "https://mcp.zapier.test/api/mcp/s/[redacted]/mcp");
    assert_eq!(detail(&list, "global:plain"), "https://api.example.test/v1/server-filesystem/claude-3-5-sonnet-20241022/mcp");
    assert!(!list.to_string().contains(zapier) && !list.to_string().contains(uuid), "{list}");
    send(&mut input, &json!({"type":"chat","action":"send","chat":"c1","text":"hi","agent":"codex","model":"gpt-6-luna",
        "mcp":refs(&list, &["global:zap","global:uuid","global:std","global:plain"])}));
    let events = turn(&rx);
    assert_eq!(events.iter().filter(|event| event["code"] == "mcp_skipped").count(), 3, "{events:?}");
    let args = fs::read_to_string(host.1.join("EwerBrowser/chat/argv.txt")).unwrap();
    assert!(args.contains("mcp_servers.plain.url"), "{args}");
    assert!(!args.contains(zapier) && !args.contains(uuid), "{args}");
}

/// A fake CLI that prints these events.
fn script(lines: &[Value]) -> String {
    let mut script = "@echo off\r\n".to_owned();
    for line in lines { script.push_str(&format!("echo {line}\r\n")); }
    script
}

fn delta(text: &str) -> Value {
    json!({"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":text}}})
}

fn streamed(events: &[Value]) -> String {
    events.iter().filter(|event| event["type"] == "delta").map(|event| event["text"].as_str().unwrap()).collect()
}

const SECRET: &str = "S3CRET-abcdefghijklmnopqrstuvwxyz";

#[test]
fn library_turn_scrubs_a_secret_split_across_claude_text_deltas() {
    let (host, mut input, rx) = host("library-split", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    fs::write(host.1.join(".claude.json"), json!({"mcpServers":{"s":{"command":"node","env":{"API_KEY":SECRET}}}}).to_string()).unwrap();
    let list = library(&mut input, &rx, "claude", &Value::Null, json!({"action":"list"}));
    let message = json!({"type":"chat","action":"send","chat":"c1","text":"hi","agent":"claude","model":"haiku","mcp":refs(&list,&["global:s"])});
    let stop = json!({"type":"stream_event","event":{"type":"content_block_stop"}});
    let full = json!({"type":"assistant","message":{"content":[]}});
    let success = json!({"type":"result","subtype":"success"});
    // Split in two and into small pieces, ended by the block, the full message or the turn.
    for ending in [vec![stop, success.clone()], vec![full, success.clone()], vec![success.clone()]] {
        let mut lines = vec![delta(&format!("key {}", &SECRET[..15])), delta(&SECRET[15..]), delta(" and "), delta(&SECRET[..3])];
        lines.extend([delta(&SECRET[3..4]), delta(&SECRET[4..]), delta(" last S3C")]);
        lines.extend(ending);
        fs::write(host.1.join("claude.cmd"), script(&lines)).unwrap();
        send(&mut input, &message);
        let events = turn(&rx);
        assert_eq!(streamed(&events), "key [redacted] and [redacted] last S3C", "{events:?}");
        let kinds: Vec<_> = events.iter().map(|event| event["type"].as_str().unwrap()).collect();
        assert_eq!(&kinds[kinds.len() - 3..], ["delta", "done", "end"], "{events:?}");
    }
    // Ordinary text is not delayed behind the secret's length.
    fs::write(host.1.join("claude.cmd"), script(&[delta("Hello."), delta(" World."), success])).unwrap();
    send(&mut input, &message);
    let events = turn(&rx);
    assert_eq!(events.iter().filter(|event| event["type"] == "delta").count(), 2, "{events:?}");
    // The stream breaks off inside the secret.
    fs::write(host.1.join("claude.cmd"), script(&[delta(&format!("key {}", &SECRET[..15]))]) + "exit /b 1\r\n").unwrap();
    send(&mut input, &message);
    let events = turn(&rx);
    assert_eq!(streamed(&events), "key [redacted]", "{events:?}");
    assert!(!format!("{events:?}").contains("S3CRET"), "{events:?}");
}

#[test]
fn library_turn_scrubs_secrets_before_clipping() {
    let (host, mut input, rx) = host("library-clip", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    codex_fixture(&host.1, false);
    fs::remove_file(host.1.join("codex.exe")).unwrap();
    // Each clip limit falls inside the secret.
    let at = |limit: usize| format!("{}{SECRET}", "x".repeat(limit - 10));
    let tool = |name: &str, input: Value| json!({"type":"assistant","message":{"content":[{"type":"tool_use","id":"t","name":name,"input":input}]}});
    fs::write(host.1.join("claude.cmd"), script(&[
        tool("Bash", json!({"command":at(300)})), tool("Write", json!({"file_path":at(300)})),
        tool("mcp__s__read", json!({"query":at(300),"nested":[SECRET]})), tool(&format!("mcp__s__{SECRET}"), json!({})),
        json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t","content":at(400)}]}}),
        json!({"type":"result","subtype":"error","is_error":true,"result":at(2000)}),
    ])).unwrap();
    fs::write(host.1.join(".claude.json"), json!({"mcpServers":{"s":{"command":"node","env":{"API_KEY":SECRET}}}}).to_string()).unwrap();
    fs::write(host.1.join("config.toml"), format!("[mcp_servers.s]\ncommand='node'\nenv={{API_KEY='{SECRET}'}}\n")).unwrap();
    let step = |phase: &str, item: Value| json!({"type":phase,"item":item});
    fs::write(host.1.join("codex.cmd"), script(&[
        step("item.started", json!({"id":"m","type":"mcp_tool_call","tool":"read","arguments":{"query":at(300)}})),
        step("item.completed", json!({"id":"m","type":"mcp_tool_call","tool":"read","status":"completed","result":{"content":[{"type":"text","text":at(400)}]}})),
        step("item.completed", json!({"id":"c","type":"command_execution","command":at(300),"status":"completed","exit_code":0,"aggregated_output":at(399)})),
        step("item.completed", json!({"id":"f","type":"file_change","status":"completed","changes":[{"path":at(300),"kind":at(300)}]})),
        json!({"type":"error","message":at(2000)}),
        json!({"type":"turn.failed","error":{"message":at(2000)}}),
    ])).unwrap();
    for (agent, model) in [("claude", "haiku"), ("codex", "gpt-6-luna")] {
        let list = library(&mut input, &rx, agent, &Value::Null, json!({"action":"list"}));
        send(&mut input, &json!({"type":"chat","action":"send","chat":"c1","text":"hi","agent":agent,"model":model,"mcp":refs(&list,&["global:s"])}));
        let events = turn(&rx);
        assert!(events.iter().any(|event| event["type"] == "tool_result"), "{events:?}");
        assert!(!format!("{events:?}").contains("S3C"), "{agent}: {events:?}");
    }
}

#[test]
fn library_turn_redacts_credentials_but_not_ordinary_environment_values() {
    let (host, mut input, rx) = host("library-ordinary", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    fs::write(host.1.join(".claude.json"), json!({"mcpServers":{
        "db":{"command":"node","env":{"LOG_LEVEL":"info","DB_KIND":"postgres","HOST":"localhost","MODE":"production",
            "MODEL":"claude-3-5-sonnet-20241022","ENDPOINT":"http://localhost:5432/app?sslmode=require",
            "PLAIN_USER_URL":"postgres://postgres@localhost/app",
            "API_KEY":"named-value-1","DB_PASS":"named-value-2","GH":"ghp_tokenvalue0123456789",
            "DATABASE_URL":"postgres://app:url-password-3@db/app","HOOK":"https://hooks.example.test/s/T0AbCdEfGh1JkLmNoPq2",
            "CONNECT":"Server=db;Password=conn-password-4","OPAQUE":"9f8e7d6c5b4a39281706f5e4d3c2b1a0"}},
        "web":{"type":"http","url":"https://api.example.test/mcp?access_token=query-value-5","headers":{"X-Thing":"header-value-6"}},
    }}).to_string()).unwrap();
    let ordinary = "More information: postgres in production runs claude-3-5-sonnet-20241022 on http://localhost:5432/app and we require it.";
    let secrets = ["named-value-1", "named-value-2", "ghp_tokenvalue0123456789", "url-password-3", "T0AbCdEfGh1JkLmNoPq2",
        "conn-password-4", "9f8e7d6c5b4a39281706f5e4d3c2b1a0", "query-value-5", "header-value-6"];
    fs::write(host.1.join("claude.cmd"), script(&[
        json!({"type":"assistant","message":{"content":[{"type":"text","text":ordinary}]}}),
        json!({"type":"assistant","message":{"content":[{"type":"text","text":secrets.join(" ")}]}}),
        json!({"type":"result","subtype":"success"}),
    ])).unwrap();
    let list = library(&mut input, &rx, "claude", &Value::Null, json!({"action":"list"}));
    send(&mut input, &json!({"type":"chat","action":"send","chat":"c1","text":"hi","agent":"claude","model":"haiku",
        "mcp":refs(&list,&["global:db","global:web"])}));
    let events = turn(&rx);
    let texts: Vec<_> = events.iter().filter(|event| event["type"] == "text").map(|event| event["text"].as_str().unwrap()).collect();
    assert_eq!(texts[0], ordinary);
    assert_eq!(texts[1], ["[redacted]"; 9].join(" "), "{events:?}");
}

#[test]
fn library_turn_fits_a_batch_launcher_command_line() {
    let (host, mut input, rx) = host("library-length", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    codex_fixture(&host.1, true);
    let config: String = (0..16).map(|i| format!("[mcp_servers.files{i}]\ncommand='npx'\nargs=['-y','@modelcontextprotocol/server-filesystem','C:\\Users\\me\\Documents\\projects\\100% number {i}']\nenv={{FILES_TOKEN_{i}='value-{i}'}}\nstartup_timeout_sec=60\ntool_timeout_sec=120\n")).collect();
    fs::write(host.1.join("config.toml"), config).unwrap();
    let list = library(&mut input, &rx, "codex", &Value::Null, json!({"action":"list"}));
    let ids: Vec<_> = (0..16).map(|i| format!("global:files{i}")).collect();
    let ids: Vec<_> = ids.iter().map(String::as_str).collect();
    send(&mut input, &json!({"type":"chat","action":"send","chat":"c1","text":"hi","agent":"codex","model":"gpt-6-luna","mcp":refs(&list,&ids)}));
    let events = turn(&rx);
    assert!(events.iter().any(|event| event["type"] == "done" && event["ok"] == true), "{events:?}");
    let skipped = events.iter().filter(|event| event["code"] == "mcp_skipped"
        && event["text"].as_str().unwrap().contains("command line")).count();
    let args = fs::read_to_string(host.1.join("EwerBrowser/chat/argv.txt")).unwrap();
    let passed = args.lines().filter(|line| line.starts_with("mcp_servers.files") && line.contains(".command=")).count();
    assert!(skipped > 0 && passed >= 4 && passed + skipped == 16, "{passed} passed, {skipped} skipped: {events:?}");
}

#[test]
fn library_expands_claude_variables_before_probing() {
    let (host, mut input, rx) = host("library-expand", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    codex_fixture(&host.1, false);
    let config = json!({"mcpServers":{
        "default":{"command":"${EWER_T_MISSING:-codex}","args":["probe","${EWER_T_MISSING:-env}"],"env":{"PROBE_KEY":"${EWER_T_MISSING:-expanded-value}"}},
        "set":{"command":"codex","args":["probe","env","${SystemRoot}"],"env":{"PROBE_KEY":"${EWER_T_MISSING:-expanded-value}"}},
        "web":{"type":"http","url":"${EWER_T_MISSING:-https://api.example.test}/mcp"},
    }});
    fs::write(host.1.join(".claude.json"), config.to_string()).unwrap();
    let list = library(&mut input, &rx, "claude", &Value::Null, json!({"action":"list"}));
    // The user reviews what the file says.
    assert!(detail(&list, "global:default").starts_with("${EWER_T_MISSING:-codex} probe ${EWER_T_MISSING:-env}\n"), "{list}");
    for (id, state) in [("global:default", "connected"), ("global:set", "connected"), ("global:web", "unchecked")] {
        let result = probe(&mut input, &rx, "claude", &Value::Null, &list, id);
        assert_eq!(result["probe"]["state"], state, "{result}");
    }
    // The agent gets the definition as written and expands it itself.
    fs::write(host.1.join("claude.cmd"), "@\"%~dp0codex.exe\" %*\r\n").unwrap();
    send(&mut input, &json!({"type":"chat","action":"send","chat":"c1","text":"hi","agent":"claude","model":"haiku","mcp":refs(&list,&["global:default"])}));
    turn(&rx);
    let seen: Value = serde_json::from_slice(&fs::read(host.1.join("EwerBrowser/chat/seen-config.json")).unwrap()).unwrap();
    assert_eq!(seen["mcpServers"]["default"], config["mcpServers"]["default"]);
}

#[test]
fn library_skips_only_the_entry_with_an_oversized_name() {
    let (host, mut input, rx) = host("library-name", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    let mut servers = serde_json::Map::new();
    servers.insert("n".repeat(600_000), json!({"command":"node"}));
    servers.insert("mine".into(), json!({"command":"node"}));
    fs::write(host.1.join(".claude.json"), json!({"mcpServers":servers}).to_string()).unwrap();
    let list = library(&mut input, &rx, "claude", &Value::Null, json!({"action":"list"}));
    assert_eq!(list["status"], "ok", "{list}");
    assert_eq!(list["library"]["mcp"].as_array().unwrap().len(), 1);
    assert_eq!(entry(&list, "mcp", "global:mine")["supported"], true);
    assert_eq!(list["library"]["problems"][0]["kind"], "mcp", "{list}");
}

#[test]
fn library_probes_a_server_in_the_folder_where_the_turn_starts_it() {
    let (host, mut input, rx) = host("library-folder", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    codex_fixture(&host.1, false);
    let project = host.1.join("project");
    fs::create_dir(&project).unwrap();
    let ws = validate_workspace(&mut input, &rx, &project);
    // Claude Code starts every server in its own folder and has no cwd setting.
    fs::write(host.1.join(".claude.json"), json!({"mcpServers":{
        "global":{"command":"codex","args":["probe","orphan"],"cwd":"elsewhere"},
        "relative":{"command":"./server.exe"},"nested":{"command":"tools\\server.exe"},
    }}).to_string()).unwrap();
    let chat = host.1.join("EwerBrowser/chat");
    for (workspace, folder) in [(&ws, &project), (&Value::Null, &chat)] {
        let list = library(&mut input, &rx, "claude", workspace, json!({"action":"list"}));
        for id in ["global:relative", "global:nested"] {
            assert_eq!(entry(&list, "mcp", id)["supported"], false, "{list}");
        }
        let result = probe(&mut input, &rx, "claude", workspace, &list, "global:global");
        assert_eq!(result["probe"]["state"], "connected", "{result}");
        assert!(folder.join("probe-child.txt").exists(), "{}", folder.display());
        fs::remove_file(folder.join("probe-child.txt")).unwrap();
        let name = folder.file_name().unwrap().to_str().unwrap();
        assert!(detail(&list, "global:global").lines().any(|line| line.starts_with("cwd: ") && line.ends_with(name)), "{list}");
    }
    // Codex is told the folder the probe uses.
    fs::write(host.1.join("config.toml"), "[mcp_servers.global]\ncommand='codex'\nargs=['probe','orphan']\n[mcp_servers.relative]\ncommand='./server.exe'\n").unwrap();
    let list = library(&mut input, &rx, "codex", &ws, json!({"action":"list"}));
    assert_eq!(entry(&list, "mcp", "global:relative")["supported"], false, "{list}");
    probe(&mut input, &rx, "codex", &ws, &list, "global:global");
    assert!(chat.join("probe-child.txt").exists());
    send(&mut input, &json!({"type":"chat","action":"send","chat":"c1","text":"hi","agent":"codex","model":"gpt-6-luna",
        "workspace":ws,"mcp":refs(&list,&["global:global"])}));
    turn(&rx);
    let args = fs::read_to_string(project.join("argv.txt")).unwrap();
    let cwd = args.lines().find_map(|line| line.strip_prefix("mcp_servers.global.cwd=")).unwrap_or_else(|| panic!("{args}"));
    assert_eq!(PathBuf::from(serde_json::from_str::<String>(cwd).unwrap()), host.1.join("EwerBrowser").join("chat"));
}

#[test]
fn library_turn_config_is_removed_when_stopped_or_when_the_host_closes() {
    let (mut host, mut input, rx) = host("library-config", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    codex_fixture(&host.1, false);
    fs::rename(host.1.join("codex.exe"), host.1.join("claude.exe")).unwrap();
    fs::write(host.1.join(".claude.json"), json!({"mcpServers":{"selected":{"command":"npx","env":{"KEY":"env-secret"}}}}).to_string()).unwrap();
    let list = library(&mut input, &rx, "claude", &Value::Null, json!({"action":"list"}));
    let message = json!({"type":"chat","action":"send","chat":"c1","turnId":"t1","text":"stop","agent":"claude","model":"haiku",
        "mcp":[{"id":"global:selected","fingerprint":entry(&list,"mcp","global:selected")["fingerprint"]}]});
    let waiting = host.1.join("EwerBrowser/chat/waiting.txt");
    send(&mut input, &message);
    let config = PathBuf::from(wait_for(&waiting));
    assert!(config.exists());
    send(&mut input, &json!({"type":"chat","action":"stop","chat":"c1","turnId":"t1"}));
    turn(&rx);
    assert!(!config.exists());
    fs::remove_file(&waiting).unwrap();
    send(&mut input, &message);
    let config = PathBuf::from(wait_for(&waiting));
    assert!(config.exists());
    drop(input);
    assert!(host.0.wait().unwrap().success());
    assert!(!config.exists());
}

#[test]
fn library_rejects_bad_requests_and_a_missing_skill_ends_the_turn() {
    let (host, mut input, rx) = host("library-errors", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    codex_fixture(&host.1, false);
    fs::write(host.1.join("config.toml"), "[mcp_servers.off]\ncommand='codex'\nenabled=false\n").unwrap();
    assert_eq!(library(&mut input, &rx, "gemini", &Value::Null, json!({"action":"list"}))["error"]["code"], "invalid_request");
    assert_eq!(library(&mut input, &rx, "codex", &Value::Null, json!({"action":"install"}))["error"]["code"], "invalid_request");
    let list = library(&mut input, &rx, "codex", &Value::Null, json!({"action":"list"}));
    let fingerprint = &entry(&list, "mcp", "global:off")["fingerprint"];
    for (id, code) in [("global:off", "unsupported"), ("global:gone", "not_found")] {
        let result = library(&mut input, &rx, "codex", &Value::Null,
            json!({"action":"probe","id":id,"fingerprint":fingerprint}));
        assert_eq!(result["error"]["code"], code, "{result}");
    }
    send(&mut input, &json!({"type":"chat","action":"send","chat":"c1","text":"/gone","agent":"codex","model":"gpt-6-luna",
        "skill":{"id":"global:gone"}}));
    assert_eq!(turn(&rx)[0]["code"], "skill_missing");
    assert!(!host.1.join("EwerBrowser/chat/argv.txt").exists());
}

#[test]
fn library_hanging_probe_does_not_block_the_host_and_dies_with_it() {
    let (mut host, mut input, rx) = host("library-hang", STREAM);
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    codex_fixture(&host.1, false);
    fs::write(host.1.join(".claude.json"), json!({"mcpServers":{"hang":{"command":"codex","args":["probe","hang"]}}}).to_string()).unwrap();
    let list = library(&mut input, &rx, "claude", &Value::Null, json!({"action":"list"}));
    send(&mut input, &json!({"type":"library","action":"probe","requestId":"probe","agent":"claude","workspace":null,
        "id":"global:hang","fingerprint":entry(&list,"mcp","global:hang")["fingerprint"]}));
    let pid = wait_for(&host.1.join("EwerBrowser/chat/probe-child.txt"));
    library(&mut input, &rx, "claude", &Value::Null, json!({"action":"list"}));
    assert!(running(&pid));
    drop(input);
    assert!(host.0.wait().unwrap().success());
    assert!(!running(&pid));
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
    assert!(argv.contains("EWER_BROWSER_TURN=\"turn1\""));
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
    assert!(!running(&pid));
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
echo {"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"mcp__ewer-browser__open_tab","input":{"url":"https://example.com"}}]}}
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
    let config: Value = serde_json::from_slice(&fs::read(_host.1.join("EwerBrowser/chat/mcp.json")).unwrap()).unwrap();
    assert_eq!(config["mcpServers"]["ewer-browser"]["args"], json!(["mcp"]));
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
