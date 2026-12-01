// The host with a stand-in Cursor CLI, on Linux and Windows: workspace checks, one turn's
// command, plugin and events, stopping everything a turn started, and MCP switches.
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{BufRead, Read, Write},
    net::TcpListener,
    path::PathBuf,
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

const TOKEN: &str = "0123456789abcdef0123456789abcdef";

/// Records what it was given and answers like Cursor CLI's Agent Client Protocol server. It also
/// stands in for Claude Code.
const FAKE: &str = r###"
use std::{env, fs, io::{self, BufRead, Read, Write}, process::Command, thread, time::Duration};

/// The string after the first "key":" in a line, as written.
fn string<'a>(line: &'a str, key: &str) -> &'a str {
    let Some(at) = line.find(&format!("\"{key}\":\"")) else { return "" };
    let rest = &line[at + key.len() + 4..];
    let mut escaped = false;
    for (i, ch) in rest.char_indices() {
        if ch == '"' && !escaped { return &rest[..i]; }
        escaped = ch == '\\' && !escaped;
    }
    ""
}

fn note(file: &str, text: &str) {
    let mut f = fs::OpenOptions::new().create(true).append(true).open(file).unwrap();
    writeln!(f, "{text}").unwrap();
}

fn send(message: String) {
    println!("{message}");
    io::stdout().flush().unwrap();
}

fn options(model: &str, effort: &str) -> String {
    let level = if model == "default" { String::new() } else {
        format!(r#",{{"id":"effort","category":"thought_level","currentValue":"{effort}","options":[]}}"#)
    };
    format!(r#"[{{"id":"model","category":"model","currentValue":"{model}","options":[]}}{level}]"#)
}

fn serve() {
    note("starts.txt", &env::args().skip(1).collect::<Vec<_>>().join(" "));
    let (mut model, mut effort) = ("default".to_owned(), "high".to_owned());
    let mut sessions = 0;
    let mut lines = io::stdin().lock().lines();
    while let Some(Ok(line)) = lines.next() {
        let id: String = line.strip_prefix("{\"id\":").unwrap_or("").chars().take_while(char::is_ascii_digit).collect();
        let method = string(&line, "method").to_owned();
        note("acp.txt", &line);
        let reply = |result: String| send(format!(r#"{{"jsonrpc":"2.0","id":{id},"result":{result}}}"#));
        match method.as_str() {
            "initialize" => reply("{}".into()),
            "cursor/list_available_models" => reply(concat!(r#"{"models":[{"value":"default","name":"Auto","configOptions":[]},"#,
                r#"{"value":"gpt-9","configOptions":[{"id":"effort","category":"thought_level","currentValue":"high","#,
                r#""options":[{"value":"low"},{"value":"high"}]}]}]}"#).into()),
            "session/new" => {
                sessions += 1;
                note("sessions.txt", &line);
                reply(format!(r#"{{"sessionId":"s-{}-{sessions}","configOptions":{}}}"#, std::process::id(), options(&model, &effort)));
            }
            "session/load" if string(&line, "sessionId") == "missing" =>
                send(format!(r#"{{"jsonrpc":"2.0","id":{id},"error":{{"code":-32602,"message":"Unknown session"}}}}"#)),
            "session/load" => reply(format!(r#"{{"configOptions":{}}}"#, options(&model, &effort))),
            "session/set_config_option" => {
                if string(&line, "configId") == "model" { model = string(&line, "value").to_owned(); }
                else { effort = string(&line, "value").to_owned(); }
                reply(format!(r#"{{"configOptions":{}}}"#, options(&model, &effort)));
            }
            "session/prompt" => {
                let session = string(&line, "sessionId").to_owned();
                let prompt = string(&line, "text").to_owned();
                fs::write("prompt.txt", &prompt).unwrap();
                let update = |body: &str| send(format!(
                    r#"{{"jsonrpc":"2.0","method":"session/update","params":{{"sessionId":"{session}","update":{body}}}}}"#));
                if prompt.ends_with("hang") {
                    let child = Command::new(env::current_exe().unwrap()).arg("sleep").spawn().unwrap();
                    fs::write("child.txt", child.id().to_string()).unwrap();
                    continue;
                }
                if prompt.ends_with("signed out") {
                    send(format!(r#"{{"jsonrpc":"2.0","id":{id},"error":{{"code":-32000,"message":"Authentication required"}}}}"#));
                    continue;
                }
                if prompt.ends_with("ask me") {
                    send(format!(concat!(r#"{{"jsonrpc":"2.0","id":900,"method":"cursor/ask_question","params":{{"toolCallId":"q","#,
                        r#""title":"Colour","questions":[{{"id":"c","prompt":"Which colour?","allowMultiple":false,"#,
                        r#""options":[{{"id":"r","label":"Red"}},{{"id":"b","label":"Blue"}}]}}]}}}}"#)));
                    let answer = lines.next().unwrap().unwrap();
                    fs::write("answer.txt", &answer).unwrap();
                }
                update(r#"{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Done"}}"#);
                reply(r#"{"stopReason":"end_turn"}"#.into());
            }
            _ => {}
        }
    }
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let first = args.first().map(String::as_str);
    if first == Some("sleep") { thread::sleep(Duration::from_secs(600)); return; }
    if args.last().map(String::as_str) == Some("acp") { serve(); return; }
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
    // Claude Code.
    let mut prompt = String::new();
    io::stdin().read_to_string(&mut prompt).unwrap();
    fs::write("args.txt", args.join("\n")).unwrap();
    println!(r#"{{"type":"system","subtype":"init","session_id":"claude-session","model":"haiku"}}"#);
    println!(r#"{{"type":"result","subtype":"success","is_error":false,"duration_ms":5,"session_id":"claude-session"}}"#);
}
"###;

struct Host {
    process: Child,
    input: ChildStdin,
    messages: mpsc::Receiver<Value>,
    root: PathBuf,
    ready: Value,
    port: u16,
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
            .env("EWER_BROWSER_TOKEN", TOKEN)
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
        Self { process, input, messages, root, ready, port }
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
    let cursor = |message: &Value| message["event"]["agents"].as_array().unwrap().iter()
        .find(|a| a["name"] == "cursor").unwrap().clone();
    host.send(json!({"type":"chat","action":"agents","chat":"c1"}));
    // The first list does not wait for Cursor; the second carries what it listed.
    let first = cursor(&host.receive());
    assert_eq!((first["available"].as_bool(), first["loading"].as_bool()), (Some(true), Some(true)));
    let listed = cursor(&host.receive());
    assert_eq!(listed["workspaceOnly"], true);
    assert!(listed["loading"].is_null());
    assert_eq!(listed["models"], json!([{"id":"auto","efforts":[],"effort":null},
        {"id":"gpt-9","efforts":["low","high"],"effort":"high"}]));
    // The saved list is there at once next time.
    host.send(json!({"type":"chat","action":"agents","chat":"c1"}));
    assert_eq!(cursor(&host.receive())["models"], listed["models"]);
    host.chat("t1", "hello", json!({}));
    let events = host.turn();
    assert!(events[0]["message"].as_str().unwrap().contains("only in a workspace"), "{events:?}");
}

#[test]
fn turns_share_one_server_and_keep_their_session() {
    let mut host = Host::start("turn");
    let commands = host.project().join(".cursor").join("commands");
    fs::create_dir_all(&commands).unwrap();
    fs::write(commands.join("review.md"), "---\ndescription: Review\n---\nLook at $1 closely").unwrap();
    let workspace = host.workspace();
    host.send(json!({"type":"chat","action":"prepare","chat":"c1","agent":"cursor","model":"gpt-9","effort":"low",
        "session":null,"workspace":workspace}));
    let deadline = Instant::now() + Duration::from_secs(20);
    while !host.read("acp.txt").contains("\"effort\"") {
        assert!(Instant::now() < deadline, "not prepared: {}", host.read("acp.txt"));
        thread::sleep(Duration::from_millis(20));
    }
    host.chat("t1", "/review src", json!({"workspace":workspace,"context":"Tab t1: Docs /deploy now",
        "model":"gpt-9","effort":"low"}));
    let events = host.turn();
    let kinds: Vec<_> = events.iter().map(|e| e["type"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["start", "session", "delta", "done", "end"], "{events:?}");
    assert!(events[3]["ok"] == true && events[3]["ms"].is_u64());
    let session = events[1]["id"].as_str().unwrap().to_owned();
    let prompt = host.read("prompt.txt");
    assert!(prompt.starts_with("[Instructions]\\n"), "{prompt}");
    assert!(prompt.contains("Docs \u{200b}/deploy now"), "{prompt}");
    assert!(prompt.ends_with("[User]\\nLook at src closely"), "{prompt}");
    // The prepared session was used, and its settings were sent once.
    assert_eq!(host.read("sessions.txt").lines().count(), 1);
    assert_eq!(host.read("acp.txt").matches("session/set_config_option").count(), 2);
    let opened = host.read("sessions.txt");
    assert!(opened.contains(r#"{"name":"EWER_BROWSER_CHAT","value":"c1"}"#), "{opened}");
    assert!(opened.contains("EWER_BROWSER_LIVE") && !opened.contains("EWER_BROWSER_TURN"), "{opened}");
    assert_eq!(host.read("starts.txt").trim(), "--force --sandbox disabled acp");

    host.chat("t2", "go on", json!({"workspace":workspace,"session":session,"model":"gpt-9","effort":"low"}));
    host.turn();
    assert_eq!(host.read("prompt.txt"), "go on");
    assert_eq!(host.read("starts.txt").lines().count(), 1);
    assert_eq!(host.read("acp.txt").matches("session/set_config_option").count(), 2);
    assert!(!host.read("acp.txt").contains("session/load"));

    host.chat("t3", "again", json!({"workspace":workspace,"session":"missing"}));
    let events = host.turn();
    assert!(events.iter().any(|e| e["type"] == "notice" && e["text"].as_str().unwrap().contains("could not restore")), "{events:?}");
    assert!(host.read("prompt.txt").starts_with("[Instructions]"));

    host.chat("t4", "signed out", json!({"workspace":workspace}));
    let events = host.turn();
    assert!(events.iter().any(|e| e["code"] == "cursor_not_ready"), "{events:?}");
}

#[test]
fn questions_wait_for_an_answer_that_fits() {
    let mut host = Host::start("question");
    let workspace = host.workspace();
    host.chat("t1", "ask me", json!({"workspace":workspace}));
    let question = loop {
        let message = host.receive();
        if message["event"]["type"] == "question" { break message["event"].clone(); }
    };
    assert_eq!(question["questions"][0], json!({"id":"c","prompt":"Which colour?","multiple":false,
        "options":[{"id":"r","label":"Red"},{"id":"b","label":"Blue"}]}));
    // Neither another turn's answer nor an option that was not offered is passed on.
    for (turn, option) in [("t0", "r"), ("t1", "green"), ("t1", "b")] {
        host.send(json!({"type":"chat","action":"answer","chat":"c1","turnId":turn,"id":question["id"],
            "answers":[{"question":"c","options":[option]}]}));
    }
    let events = host.turn();
    assert!(events.iter().any(|e| e["type"] == "question_closed" && e["skipped"] == false), "{events:?}");
    let answer = host.read("answer.txt");
    assert!(answer.contains(r#""selectedOptionIds":["b"]"#) && answer.contains(r#""id":900"#), "{answer}");
}

#[test]
fn browser_tools_work_only_while_a_turn_runs_and_stop_ends_everything() {
    let mut host = Host::start("stop");
    let workspace = host.workspace();
    let mut browser = Command::new(env!("CARGO_BIN_EXE_ewer-browser"))
        .arg("mcp")
        .env("EWER_BROWSER_TOKEN", TOKEN)
        .env("EWER_BROWSER_PORT", host.port.to_string())
        .env("EWER_BROWSER_CHAT", "c1")
        .env("EWER_BROWSER_LIVE", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut requests = browser.stdin.take().unwrap();
    let mut replies = std::io::BufReader::new(browser.stdout.take().unwrap()).lines();
    let call = r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_tabs","arguments":{}}}"#;
    writeln!(requests, "{call}").unwrap();
    assert!(replies.next().unwrap().unwrap().contains("turn has ended"));

    host.chat("t1", "hang", json!({"workspace":workspace}));
    let deadline = Instant::now() + Duration::from_secs(15);
    let child = loop {
        if let Ok(child) = host.read("child.txt").parse::<u32>() { break child; }
        assert!(Instant::now() < deadline, "the stand-in did not start its child");
        thread::sleep(Duration::from_millis(20));
    };
    writeln!(requests, "{call}").unwrap();
    let packet = loop {
        let message = host.receive();
        if message["name"] == "list_tabs" { break message; }
    };
    assert_eq!((packet["session"].as_str(), packet["turnId"].as_str()), (Some("chat-c1"), Some("t1")));
    host.send(json!({"id":packet["id"],"result":{"content":[{"type":"text","text":"{}"}]}}));
    assert!(replies.next().unwrap().unwrap().contains("content"));

    assert!(alive(child));
    host.send(json!({"type":"chat","action":"stop","chat":"c1","turnId":"t1"}));
    let events = host.turn();
    assert!(events.iter().any(|e| e["message"] == "Stopped."), "{events:?}");
    while alive(child) {
        assert!(Instant::now() < deadline, "process {child} outlived Stop");
        thread::sleep(Duration::from_millis(20));
    }
    writeln!(requests, "{call}").unwrap();
    assert!(replies.next().unwrap().unwrap().contains("turn has ended"));
    // The next message starts the server again and loads the conversation.
    host.chat("t2", "hello", json!({"workspace":workspace,"session":"earlier"}));
    let events = host.turn();
    assert!(events.iter().any(|e| e["type"] == "done" && e["ok"] == true), "{events:?}");
    assert_eq!(host.read("starts.txt").lines().count(), 2);
    assert!(host.read("acp.txt").contains("session/load"));
    let _ = browser.kill();
    let _ = browser.wait();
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
fn the_ask_tool_waits_for_the_panel_and_is_only_offered_to_chats() {
    let mut host = Host::start("ask");
    let workspace = host.workspace();
    let client = |chat: Option<&str>| {
        let mut command = Command::new(env!("CARGO_BIN_EXE_ewer-browser"));
        command.arg("mcp").env("EWER_BROWSER_TOKEN", TOKEN).env("EWER_BROWSER_PORT", host.port.to_string())
            .env_remove("EWER_BROWSER_CHAT").env_remove("EWER_BROWSER_LIVE").stdin(Stdio::piped()).stdout(Stdio::piped());
        if let Some(chat) = chat { command.env("EWER_BROWSER_CHAT", chat).env("EWER_BROWSER_LIVE", "1"); }
        let mut process = command.spawn().unwrap();
        let input = process.stdin.take().unwrap();
        let replies = std::io::BufReader::new(process.stdout.take().unwrap()).lines();
        (process, input, replies)
    };
    let list = r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#;
    let call = r#"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"ask_user","arguments":{"question":"Which?","options":["Red","Blue"]}}}"#;
    let (mut outside, mut input, mut replies) = client(None);
    writeln!(input, "{list}").unwrap();
    assert!(!replies.next().unwrap().unwrap().contains("ask_user"));
    writeln!(input, "{call}").unwrap();
    assert!(replies.next().unwrap().unwrap().contains("Only a side panel chat"));
    let (mut inside, mut input, mut replies) = client(Some("c1"));
    writeln!(input, "{list}").unwrap();
    assert!(replies.next().unwrap().unwrap().contains("ask_user"));

    host.chat("t1", "hang", json!({"workspace":workspace}));
    while host.receive()["event"]["type"] != "session" {}
    writeln!(input, "{call}").unwrap();
    let question = loop {
        let message = host.receive();
        if message["event"]["type"] == "question" { break message["event"].clone(); }
    };
    assert_eq!(question["questions"][0]["options"], json!([{"id":"0","label":"Red"},{"id":"1","label":"Blue"}]));
    // Two choices for a single answer, and an option that does not exist, are ignored.
    for options in [json!(["0","1"]), json!(["7"]), json!(["1"])] {
        host.send(json!({"type":"chat","action":"answer","chat":"c1","turnId":"t1","id":question["id"],
            "answers":[{"question":"answer","options":options}]}));
    }
    assert!(replies.next().unwrap().unwrap().contains("The user chose: Blue"));
    // Stop ends a question that is waiting.
    writeln!(input, "{call}").unwrap();
    while host.receive()["event"]["type"] != "question" {}
    host.send(json!({"type":"chat","action":"stop","chat":"c1","turnId":"t1"}));
    assert!(replies.next().unwrap().unwrap().contains("turn has ended"));
    for process in [&mut outside, &mut inside] {
        let _ = process.kill();
        let _ = process.wait();
    }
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
