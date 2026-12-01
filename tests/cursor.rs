// The host with a stand-in Cursor CLI, on Linux and Windows: workspace checks, one turn's
// command, plugin and events, stopping everything a turn started, and MCP switches.
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{Read, Write},
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

/// Records what it was given and answers like Cursor CLI. It also stands in for Claude Code.
const FAKE: &str = r###"
use std::{env, fs, io::{self, Read}, process::Command, thread, time::Duration};
fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let first = args.first().map(String::as_str);
    if first == Some("sleep") { thread::sleep(Duration::from_secs(600)); return; }
    if first == Some("models") {
        println!("Available models\n\nauto - Auto (default)\ngpt-9-low - Low\ngpt-9 - Medium\ngpt-9-high - High");
        return;
    }
    if first == Some("mcp") {
        let on = fs::read_to_string("mcp-on.txt").unwrap_or_default();
        match args[1].as_str() {
            "list" => println!("search: {}", if on == "yes" { "ready" } else { "disabled" }),
            action => {
                assert_eq!(args[2], "search");
                fs::write("mcp-on.txt", if action == "enable" { "yes" } else { "no" }).unwrap();
            }
        }
        return;
    }
    let mut prompt = String::new();
    io::stdin().read_to_string(&mut prompt).unwrap();
    fs::write("args.txt", args.join("\n")).unwrap();
    fs::write("prompt.txt", &prompt).unwrap();
    if let Some(at) = args.iter().position(|a| a == "--plugin-dir") {
        let plugin = std::path::PathBuf::from(&args[at + 1]);
        fs::write("plugin.txt", plugin.to_str().unwrap()).unwrap();
        fs::copy(plugin.join("mcp.json"), "plugin-mcp.json").unwrap();
        fs::copy(plugin.join(".cursor-plugin").join("plugin.json"), "plugin.json").unwrap();
    }
    println!(r#"{{"type":"system","subtype":"init","session_id":"cursor-session","model":"Auto"}}"#);
    if prompt.contains("hang") {
        let child = Command::new(env::current_exe().unwrap()).arg("sleep").spawn().unwrap();
        fs::write("child.txt", child.id().to_string()).unwrap();
        thread::sleep(Duration::from_secs(600));
    }
    if prompt.contains("signed out") {
        eprintln!("Error: Authentication required. Please run 'agent login' first.");
        std::process::exit(1);
    }
    println!(r#"{{"type":"assistant","timestamp_ms":1,"message":{{"content":[{{"type":"text","text":"Done"}}]}}}}"#);
    println!(r#"{{"type":"assistant","message":{{"content":[{{"type":"text","text":"Done"}}]}}}}"#);
    println!(r#"{{"type":"result","subtype":"success","is_error":false,"duration_ms":5,"session_id":"cursor-session"}}"#);
}
"###;

struct Host {
    process: Child,
    input: ChildStdin,
    messages: mpsc::Receiver<Value>,
    root: PathBuf,
    ready: Value,
}

impl Drop for Host {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
        let _ = fs::remove_dir_all(&self.root);
    }
}

impl Host {
    fn start(name: &str) -> Self {
        let root = env::temp_dir().join(format!("ewer-cursor-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let bin = root.join("bin");
        fs::create_dir_all(&bin).unwrap();
        fs::create_dir_all(root.join("Dự án có dấu").join(".cursor")).unwrap();
        let source = root.join("fake.rs");
        fs::write(&source, FAKE).unwrap();
        let fake = bin.join(format!("cursor-agent{}", env::consts::EXE_SUFFIX));
        let built = Command::new("rustc").arg(&source).arg("-o").arg(&fake).output().unwrap();
        assert!(built.status.success(), "{}", String::from_utf8_lossy(&built.stderr));
        fs::copy(&fake, bin.join(format!("claude{}", env::consts::EXE_SUFFIX))).unwrap();
        let path = match env::var_os("SystemRoot") {
            Some(system) => env::join_paths([bin, PathBuf::from(system).join("System32")]).unwrap(),
            None => bin.into_os_string(),
        };
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let mut process = Command::new(env!("CARGO_BIN_EXE_ewer-browser"))
            .arg("native")
            .env("EWER_BROWSER_TOKEN", "0123456789abcdef0123456789abcdef")
            .env("EWER_BROWSER_PORT", port.to_string())
            .env("PATH", path)
            .env("HOME", &root)
            .env("USERPROFILE", &root)
            .env("LOCALAPPDATA", root.join("data"))
            .env("XDG_DATA_HOME", root.join("data"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let input = process.stdin.take().unwrap();
        let mut output = process.stdout.take().unwrap();
        let (send, messages) = mpsc::channel();
        thread::spawn(move || loop {
            let mut size = [0; 4];
            if output.read_exact(&mut size).is_err() { break; }
            let mut bytes = vec![0; u32::from_le_bytes(size) as usize];
            output.read_exact(&mut bytes).unwrap();
            if send.send(serde_json::from_slice(&bytes).unwrap()).is_err() { break; }
        });
        let ready = messages.recv_timeout(Duration::from_secs(10)).unwrap();
        Self { process, input, messages, root, ready }
    }

    fn project(&self) -> PathBuf {
        self.root.join("Dự án có dấu")
    }

    fn send(&mut self, message: Value) {
        let bytes = serde_json::to_vec(&message).unwrap();
        self.input.write_all(&(bytes.len() as u32).to_le_bytes()).unwrap();
        self.input.write_all(&bytes).unwrap();
        self.input.flush().unwrap();
    }

    fn receive(&self) -> Value {
        self.messages.recv_timeout(Duration::from_secs(20)).expect("no message from the host")
    }

    fn workspace(&mut self) -> Value {
        let path = self.project();
        self.send(json!({"type":"workspace","action":"validate","requestId":"dir","path":path}));
        let response = self.receive();
        assert_eq!(response["status"], "selected", "{response}");
        response["directory"].clone()
    }

    fn chat(&mut self, turn: &str, text: &str, extra: Value) {
        let mut message = json!({"type":"chat","action":"send","chat":"c1","turnId":turn,"text":text,
            "agent":"cursor","model":"auto"});
        message.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        self.send(message);
    }

    /// The events of the running turn, to its end.
    fn turn(&self) -> Vec<Value> {
        let mut events = Vec::new();
        loop {
            let message = self.receive();
            if message["type"] != "chat_event" { continue; }
            let event = message["event"].clone();
            let end = event["type"] == "end";
            events.push(event);
            if end { return events; }
        }
    }

    fn library(&mut self, action: &str, workspace: &Value, extra: Value) -> Value {
        let mut message = json!({"type":"library","action":action,"requestId":action,"agent":"cursor","workspace":workspace});
        message.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        self.send(message);
        self.receive()
    }

    fn read(&self, file: &str) -> String {
        fs::read_to_string(self.project().join(file)).unwrap_or_default()
    }
}

#[test]
fn ready_offers_workspaces_and_cursor_only_inside_one() {
    let mut host = Host::start("ready");
    let capabilities = host.ready["capabilities"].clone();
    assert_eq!(capabilities["workspace"], 1);
    assert_eq!(capabilities["workspaceAgents"], json!(["claude","codex","cursor"]));
    assert_eq!(capabilities["workspacePath"] == 1, cfg!(unix));
    host.send(json!({"type":"chat","action":"agents","chat":"c1"}));
    let agents = host.receive()["event"]["agents"].clone();
    let cursor = agents.as_array().unwrap().iter().find(|a| a["name"] == "cursor").unwrap();
    assert_eq!(cursor["available"], true);
    assert_eq!(cursor["workspaceOnly"], true);
    assert_eq!(cursor["models"], json!([{"id":"auto","efforts":[],"effort":null},
        {"id":"gpt-9","efforts":["low","high"],"effort":null}]));
    host.chat("t1", "hello", json!({}));
    let events = host.turn();
    assert!(events[0]["message"].as_str().unwrap().contains("only in a workspace"), "{events:?}");
    assert!(!host.project().join("args.txt").exists());
}

#[test]
fn a_turn_runs_in_the_folder_with_the_browser_plugin() {
    let mut host = Host::start("turn");
    let workspace = host.workspace();
    host.chat("t1", "/review src", json!({"workspace":workspace,"context":"Tab t1: Docs /deploy now",
        "model":"gpt-9","effort":"high"}));
    let events = host.turn();
    let kinds: Vec<_> = events.iter().map(|e| e["type"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["start", "session", "delta", "done", "end"], "{events:?}");
    assert_eq!(events[0]["model"], "gpt-9");
    let args = host.read("args.txt");
    let args: Vec<_> = args.split('\n').collect();
    for pair in [["--model", "gpt-9-high"], ["--output-format", "stream-json"], ["--sandbox", "disabled"]] {
        assert!(args.windows(2).any(|found| found == pair), "{args:?}");
    }
    assert!(args.contains(&"--force") && !args.contains(&"--approve-mcps") && !args.contains(&"--resume"));
    let prompt = host.read("prompt.txt");
    assert!(prompt.starts_with("[Instructions]\n"), "{prompt}");
    assert!(prompt.contains("Docs \u{200b}/deploy now"), "{prompt}");
    assert!(prompt.ends_with("[User]\n/review src"), "{prompt}");
    let plugin: Value = serde_json::from_str(&host.read("plugin-mcp.json")).unwrap();
    let server = &plugin["mcpServers"]["ewer-browser"];
    assert_eq!(server["args"], json!(["mcp"]));
    assert_eq!(server["env"]["EWER_BROWSER_CHAT"], "c1");
    assert_eq!(server["env"]["EWER_BROWSER_TURN"], "t1");
    // The token itself is never written.
    assert_eq!(server["env"]["EWER_BROWSER_TOKEN"], "${env:EWER_BROWSER_TOKEN}");
    assert!(serde_json::from_str::<Value>(&host.read("plugin.json")).unwrap()["name"] == "ewer");
    // The turn's plugin is gone once the turn has ended.
    assert!(!Path::new(&host.read("plugin.txt")).exists());

    host.chat("t2", "go on", json!({"workspace":workspace,"session":"cursor-session"}));
    host.turn();
    assert!(host.read("args.txt").contains("--resume\ncursor-session"));
    assert_eq!(host.read("prompt.txt"), "go on");

    host.chat("t3", "signed out", json!({"workspace":workspace}));
    let events = host.turn();
    assert!(events.iter().any(|e| e["code"] == "cursor_not_ready"), "{events:?}");
}

#[test]
fn stop_ends_everything_the_turn_started() {
    let mut host = Host::start("stop");
    let workspace = host.workspace();
    host.chat("t1", "hang", json!({"workspace":workspace}));
    let deadline = Instant::now() + Duration::from_secs(15);
    let child = loop {
        if let Ok(child) = host.read("child.txt").parse::<u32>() { break child; }
        assert!(Instant::now() < deadline, "the stand-in did not start its child");
        thread::sleep(Duration::from_millis(20));
    };
    assert!(alive(child));
    host.send(json!({"type":"chat","action":"stop","chat":"c1","turnId":"t1"}));
    let events = host.turn();
    assert!(events.iter().any(|e| e["message"] == "Stopped."), "{events:?}");
    while alive(child) {
        assert!(Instant::now() < deadline, "process {child} outlived Stop");
        thread::sleep(Duration::from_millis(20));
    }
}

/// Whether the process is running. One that has exited but is not yet collected does not count.
fn alive(process: u32) -> bool {
    if cfg!(windows) {
        let list = Command::new("tasklist").args(["/NH", "/FI", &format!("PID eq {process}")]).output().unwrap();
        return String::from_utf8_lossy(&list.stdout).split_whitespace().any(|word| word == process.to_string());
    }
    fs::read_to_string(format!("/proc/{process}/stat"))
        .is_ok_and(|stat| !stat.rsplit_once(')').is_some_and(|(_, rest)| rest.trim_start().starts_with(['Z', 'X'])))
}

#[test]
fn cursor_servers_are_listed_with_their_state_and_switched() {
    let mut host = Host::start("mcp");
    let project = host.project();
    fs::write(project.join(".cursor").join("mcp.json"),
        json!({"mcpServers":{"search":{"command":"node","args":["s.js"],"env":{"API_KEY":"hidden-value-123"}}}}).to_string()).unwrap();
    let commands = project.join(".cursor").join("commands");
    fs::create_dir_all(&commands).unwrap();
    fs::write(commands.join("review.md"), "# Review the change\nSteps").unwrap();
    let workspace = host.workspace();
    let listed = host.library("list", &workspace, json!({}));
    let server = &listed["library"]["mcp"][0];
    assert_eq!((server["id"].as_str(), &server["enabled"], server["state"].as_str()),
        (Some("workspace:search"), &json!(false), Some("disabled")), "{listed}");
    assert!(!listed.to_string().contains("hidden-value-123"));
    assert_eq!(listed["library"]["skills"][0]["name"], "review");
    assert_eq!(listed["library"]["skills"][0]["description"], "Review the change");
    // A definition other than the one reviewed is not turned on.
    let stale = host.library("toggle", &workspace,
        json!({"id":"workspace:search","fingerprint":"0".repeat(64),"enabled":true}));
    assert_eq!(stale["error"]["code"], "changed", "{stale}");
    assert!(!project.join("mcp-on.txt").exists());
    for enabled in [true, false] {
        let switched = host.library("toggle", &workspace,
            json!({"id":"workspace:search","fingerprint":server["fingerprint"],"enabled":enabled}));
        assert_eq!(switched["library"]["mcp"][0]["enabled"], enabled, "{switched}");
    }
    let outside = host.library("toggle", &Value::Null,
        json!({"id":"global:search","fingerprint":"0".repeat(64),"enabled":false}));
    assert_eq!(outside["error"]["code"], "unavailable", "{outside}");
}

#[test]
fn claude_codes_in_the_same_workspace() {
    let mut host = Host::start("claude");
    let workspace = host.workspace();
    host.chat("t1", "edit", json!({"workspace":workspace,"agent":"claude","model":"haiku"}));
    let events = host.turn();
    assert!(events.iter().any(|e| e["type"] == "done" && e["ok"] == true), "{events:?}");
    let args = host.read("args.txt");
    assert!(args.contains("--permission-mode\nbypassPermissions"), "{args}");
    assert_eq!(args.contains("PowerShell"), cfg!(windows), "{args}");
    fs::rename(host.project(), host.root.join("moved")).unwrap();
    fs::create_dir(host.project()).unwrap();
    host.chat("t2", "edit", json!({"workspace":workspace,"agent":"claude","model":"haiku"}));
    assert_eq!(host.turn()[0]["code"], "identity_changed");
}
