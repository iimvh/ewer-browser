// Failures a user would hit in a long-running or unusual installation.
#![cfg(windows)]
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

const KEY: &str = "0123456789abcdef0123456789abcdef";

struct Host(Child, PathBuf);
impl Drop for Host {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
        let _ = fs::remove_dir_all(&self.1);
    }
}

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
}

fn host_at(dir: &Path, exe: &Path, port: u16) -> (Child, ChildStdin, mpsc::Receiver<Value>) {
    let system = env::var("SystemRoot").unwrap();
    let mut child = Command::new(exe)
        .arg("ui")
        .env("EWER_BROWSER_TOKEN", KEY)
        .env("EWER_BROWSER_PORT", port.to_string())
        .env("PATH", format!("{};{system}\\System32", dir.display()))
        .env("LOCALAPPDATA", dir)
        .env("CODEX_HOME", dir)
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
    (child, stdin, rx)
}

fn host(name: &str) -> (Host, ChildStdin, mpsc::Receiver<Value>, u16) {
    let dir = env::temp_dir().join(format!("ewer-reliability-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let port = free_port();
    let (child, stdin, rx) = host_at(&dir, Path::new(env!("CARGO_BIN_EXE_ewer-browser")), port);
    let ready = rx.recv_timeout(Duration::from_secs(6)).unwrap();
    assert_eq!(ready["type"], "ready");
    (Host(child, dir), stdin, rx, port)
}

fn send(stdin: &mut ChildStdin, message: &Value) {
    let bytes = serde_json::to_vec(message).unwrap();
    stdin.write_all(&(bytes.len() as u32).to_le_bytes()).unwrap();
    stdin.write_all(&bytes).unwrap();
    stdin.flush().unwrap();
}

/// Chat events of chat c1 until "end", or what arrived before the deadline.
fn turn_within(rx: &mpsc::Receiver<Value>, limit: Duration) -> (Vec<Value>, bool) {
    let deadline = Instant::now() + limit;
    let mut events = vec![];
    while let Some(left) = deadline.checked_duration_since(Instant::now()) {
        let Ok(message) = rx.recv_timeout(left) else { break };
        if message["type"] != "chat_event" {
            continue;
        }
        let event = message["event"].clone();
        let end = event["type"] == "end";
        events.push(event);
        if end {
            return (events, true);
        }
    }
    (events, false)
}

fn compile(dir: &Path, name: &str, source: &str) {
    let src = dir.join(format!("{name}.rs"));
    fs::write(&src, source).unwrap();
    let out = Command::new("rustc").arg(&src).arg("-o").arg(dir.join(format!("{name}.exe"))).output().unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
}

fn claude_turn(stdin: &mut ChildStdin, turn: &str, text: &str) {
    send(stdin, &json!({"type":"chat","action":"send","chat":"c1","turnId":turn,"text":text,
        "agent":"claude","model":"haiku","session":null}));
}

// one chat event over Chrome's 1 MiB host->extension limit kills the native writer thread.
#[test]
fn large_agent_reply_does_not_kill_the_bridge() {
    let (host, mut stdin, rx, port) = host("big");
    // Codex reports its final answer as one agent_message item; the host forwards it unclipped.
    fs::write(host.1.join("models_cache.json"), json!({"models":[{"slug":"gpt-x","visibility":"list"}]}).to_string()).unwrap();
    compile(&host.1, "codex", r###"
use std::io::Read;
fn main() {
    let mut p = String::new();
    std::io::stdin().read_to_string(&mut p).unwrap();
    println!(r#"{{"type":"thread.started","thread_id":"s"}}"#);
    let text = "x".repeat(1_100_000);
    println!(r#"{{"type":"item.completed","item":{{"id":"i1","type":"agent_message","text":"{text}"}}}}"#);
    println!(r#"{{"type":"turn.completed"}}"#);
}
"###);
    send(&mut stdin, &json!({"type":"chat","action":"send","chat":"c1","turnId":"t1","text":"print the whole log file",
        "agent":"codex","model":"gpt-x","session":null}));
    let (events, ended) = turn_within(&rx, Duration::from_secs(15));
    let kinds: Vec<_> = events.iter().map(|e| e["type"].as_str().unwrap_or("").to_owned()).collect();
    println!("events received: {kinds:?} ended={ended}");
    // The bridge must still answer after the large turn.
    send(&mut stdin, &json!({"type":"chat","action":"agents","chat":"c1"}));
    let agents = rx.recv_timeout(Duration::from_secs(5));
    println!("agents reply after the large turn: {}", if agents.is_ok() { "received" } else { "NONE (bridge dead)" });
    let mut mcp = Command::new(env!("CARGO_BIN_EXE_ewer-browser")).arg("mcp").env("EWER_BROWSER_TOKEN", KEY)
        .env("EWER_BROWSER_PORT", port.to_string()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().unwrap();
    writeln!(mcp.stdin.take().unwrap(), r#"{{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{{"name":"list_tabs","arguments":{{}}}}}}"#).unwrap();
    let mut reply = String::new();
    mcp.stdout.take().unwrap().read_to_string(&mut reply).unwrap();
    mcp.wait().unwrap();
    println!("browser tool call after the large turn: {}", reply.trim());
    assert!(ended, "turn never ended; panel stays 'running'");
    assert!(agents.is_ok(), "native bridge stopped answering");
}

// a background process that inherits the agent's stdout keeps the turn open after the agent exits.
#[test]
fn turn_ends_when_the_agent_exits_while_a_descendant_holds_its_output() {
    let (host, mut stdin, rx, _) = host("bg");
    compile(&host.1, "server", "fn main(){ std::thread::sleep(std::time::Duration::from_secs(40)); }");
    compile(&host.1, "claude", r###"
use std::{io::Read, process::{Command, Stdio}};
fn main() {
    let mut p = String::new();
    std::io::stdin().read_to_string(&mut p).unwrap();
    let dir = std::env::current_exe().unwrap().parent().unwrap().to_path_buf();
    // Like `npm run dev` left running by the agent; its own stdio is not the agent's.
    let child = Command::new(dir.join("server.exe")).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
    std::fs::write(dir.join("server.pid"), child.id().to_string()).unwrap();
    println!(r#"{{"type":"system","subtype":"init","session_id":"s","model":"haiku"}}"#);
    println!(r#"{{"type":"result","subtype":"success","is_error":false,"session_id":"s"}}"#);
}
"###);
    claude_turn(&mut stdin, "t1", "start the dev server");
    let started = Instant::now();
    let (events, ended) = turn_within(&rx, Duration::from_secs(8));
    let kinds: Vec<_> = events.iter().map(|e| e["type"].as_str().unwrap_or("").to_owned()).collect();
    println!("after 8 s: {kinds:?} ended={ended}");
    let mut stopped_ok = ended;
    if !ended {
        // The user presses Stop.
        send(&mut stdin, &json!({"type":"chat","action":"stop","chat":"c1","turnId":"t1"}));
        let (more, ended) = turn_within(&rx, Duration::from_secs(5));
        println!("5 s after Stop: {:?} ended={ended}", more.iter().map(|e| e["type"].clone()).collect::<Vec<_>>());
        stopped_ok = ended;
        // The user tries again in the same chat.
        claude_turn(&mut stdin, "t2", "again");
        let (retry, _) = turn_within(&rx, Duration::from_secs(5));
        println!("new turn in the same chat: {:?}", retry.iter().map(|e| e.to_string()).collect::<Vec<_>>());
    }
    println!("elapsed {:?}", started.elapsed());
    if let Ok(pid) = fs::read_to_string(host.1.join("server.pid")) {
        let _ = Command::new("taskkill").args(["/F", "/PID", pid.trim()]).output();
    }
    assert!(ended || stopped_ok, "turn hung after the agent exited, and Stop did not end it");
    assert!(ended, "turn did not end when the agent exited");
}

// stderr that is not UTF-8 (OEM code page text from cmd.exe on a localized Windows) is dropped entirely.
#[test]
fn non_utf8_agent_error_output_is_still_shown() {
    let (host, mut stdin, rx, _) = host("oem");
    // "Le chemin d'accès spécifié est introuvable." in code page 850, as cmd.exe prints it on French Windows.
    let mut script = b"@echo Le chemin d'acc".to_vec();
    script.extend_from_slice(&[0x8a]);
    script.extend_from_slice(b"s sp");
    script.push(0x82);
    script.extend_from_slice(b"cifi");
    script.push(0x82);
    script.extend_from_slice(b" est introuvable. 1>&2\r\n@exit /b 3\r\n");
    fs::write(host.1.join("claude.cmd"), script).unwrap();
    claude_turn(&mut stdin, "t1", "hi");
    let (events, _) = turn_within(&rx, Duration::from_secs(15));
    let error = events.iter().find(|e| e["type"] == "error").expect("error event");
    println!("error shown to the user: {:?}", error["message"]);
    assert!(error["message"].as_str().unwrap().contains("introuvable"));
}

// a message over 100 000 bytes is rejected as "Empty message".
#[test]
fn long_message_gets_a_truthful_error() {
    let (host, mut stdin, rx, _) = host("long");
    fs::write(host.1.join("claude.cmd"), "@exit /b 0\r\n").unwrap();
    claude_turn(&mut stdin, "t1", &"Tiếng Việt ".repeat(8_000));
    let (events, _) = turn_within(&rx, Duration::from_secs(10));
    println!("error shown to the user: {:?}", events[0]["message"]);
    assert_ne!(events[0]["message"], "Empty message");
}

// a second application on the same port exits at once and says why on stderr.
#[test]
fn port_in_use_reports_a_reason() {
    let (first, _stdin, _rx, port) = host("port1");
    let mut second = Command::new(env!("CARGO_BIN_EXE_ewer-browser"))
        .arg("ui")
        .env("EWER_BROWSER_TOKEN", KEY)
        .env("EWER_BROWSER_PORT", port.to_string())
        .env("LOCALAPPDATA", &first.1)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let (code, out, err) = second.wait_with_output_timeout();
    let reason = String::from_utf8_lossy(&err);
    assert_eq!(code, Some(1), "{reason}");
    assert!(out.is_empty(), "nothing is sent to the interface before the port is bound");
    assert!(reason.contains(&format!("Cannot bind 127.0.0.1:{port}")) && reason.contains("Another Ewer Browser"), "{reason}");
}

trait WaitOut {
    fn wait_with_output_timeout(&mut self) -> (Option<i32>, Vec<u8>, Vec<u8>);
}
impl WaitOut for Child {
    fn wait_with_output_timeout(&mut self) -> (Option<i32>, Vec<u8>, Vec<u8>) {
        let deadline = Instant::now() + Duration::from_secs(6);
        loop {
            if let Some(status) = self.try_wait().unwrap() {
                let mut out = vec![];
                let mut err = vec![];
                self.stdout.take().unwrap().read_to_end(&mut out).unwrap();
                self.stderr.take().unwrap().read_to_end(&mut err).unwrap();
                return (status.code(), out, err);
            }
            if Instant::now() > deadline {
                let _ = self.kill();
                return (None, vec![], vec![]);
            }
            thread::sleep(Duration::from_millis(20));
        }
    }
}

// 64 unauthenticated local sockets that trickle bytes lock every agent out.
#[test]
fn unauthenticated_sockets_cannot_lock_out_agents() {
    let (_host, _stdin, _rx, port) = host("slots");
    let control = Command::new(env!("CARGO_BIN_EXE_ewer-browser")).arg("mcp").env("EWER_BROWSER_TOKEN", KEY)
        .env("EWER_BROWSER_PORT", port.to_string()).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
        .status().unwrap();
    println!("control mcp client before the sockets: exit={:?}", control.code());
    let mut hogs: Vec<TcpStream> = (0..64).map(|_| TcpStream::connect(("127.0.0.1", port)).unwrap()).collect();
    let feeder = thread::spawn(move || {
        for _ in 0..8 {
            for hog in &mut hogs {
                let _ = hog.write_all(b" ");
            }
            thread::sleep(Duration::from_secs(2));
        }
    });
    // Past the 5 s handshake timeout, with room for a slow machine to close 64 sockets.
    thread::sleep(Duration::from_secs(8));
    let out = Command::new(env!("CARGO_BIN_EXE_ewer-browser"))
        .arg("mcp")
        .env("EWER_BROWSER_TOKEN", KEY)
        .env("EWER_BROWSER_PORT", port.to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .unwrap();
    println!("legit mcp client: exit={:?} stderr={:?}", out.status.code(), String::from_utf8_lossy(&out.stderr));
    feeder.join().unwrap();
    assert!(out.status.success(), "a legitimate agent was refused");
}

// an extensionless file named `claude` earlier on PATH shadows claude.exe later on PATH.
#[test]
fn extensionless_shim_does_not_shadow_a_real_exe() {
    let (host, stdin, rx, _) = host("bare");
    // Restart the host with PATH = <dir>\sh ; <dir> ; System32.
    let sh = host.1.join("sh");
    fs::create_dir_all(&sh).unwrap();
    fs::write(sh.join("claude"), "#!/bin/sh\nexec node cli.js \"$@\"\n").unwrap();
    compile(&host.1, "claude", r###"
use std::io::Read;
fn main() {
    let mut p = String::new();
    std::io::stdin().read_to_string(&mut p).unwrap();
    println!(r#"{{"type":"result","subtype":"success","is_error":false,"session_id":"s"}}"#);
}
"###);
    drop(stdin);
    let _ = rx;
    let system = env::var("SystemRoot").unwrap();
    let port = free_port();
    let mut child = Command::new(env!("CARGO_BIN_EXE_ewer-browser"))
        .arg("ui")
        .env("EWER_BROWSER_TOKEN", KEY)
        .env("EWER_BROWSER_PORT", port.to_string())
        .env("PATH", format!("{};{};{system}\\System32", sh.display(), host.1.display()))
        .env("LOCALAPPDATA", &host.1)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut stdout = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel::<Value>();
    thread::spawn(move || loop {
        let mut size = [0; 4];
        if stdout.read_exact(&mut size).is_err() { break; }
        let mut bytes = vec![0; u32::from_le_bytes(size) as usize];
        stdout.read_exact(&mut bytes).unwrap();
        if tx.send(serde_json::from_slice(&bytes).unwrap()).is_err() { break; }
    });
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    claude_turn(&mut input, "t1", "hi");
    let (events, _) = turn_within(&rx, Duration::from_secs(10));
    let _ = child.kill();
    let _ = child.wait();
    let errors: Vec<_> = events.iter().filter(|e| e["type"] == "error").map(|e| e["message"].clone()).collect();
    println!("errors: {errors:?}");
    assert!(errors.is_empty());
}

// Vietnamese user name with spaces in LOCALAPPDATA and the host path, npm .cmd shims.
#[test]
fn vietnamese_spaced_paths_reach_cmd_shims_intact() {
    let root = env::temp_dir().join(format!("ewer-reliability-vi-{}", std::process::id())).join("Nguyễn Văn A (Hà Nội) & 100%");
    let _ = fs::remove_dir_all(root.parent().unwrap());
    fs::create_dir_all(&root).unwrap();
    let exe = root.join("Ewer Browser").join("ewer-browser.exe");
    fs::create_dir_all(exe.parent().unwrap()).unwrap();
    fs::copy(env!("CARGO_BIN_EXE_ewer-browser"), &exe).unwrap();
    let npm = root.join("npm");
    fs::create_dir_all(&npm).unwrap();
    let ascii = env::temp_dir().join(format!("ewer-reliability-vi-build-{}", std::process::id()));
    fs::create_dir_all(&ascii).unwrap();
    compile(&ascii, "fixture", r###"
use std::{env, fs, io::Read};
fn main() {
    let mut p = String::new();
    std::io::stdin().read_to_string(&mut p).unwrap();
    let dir = env::current_exe().unwrap().parent().unwrap().to_path_buf();
    fs::write(dir.join("argv.json"), format!("{:?}", env::args().skip(1).collect::<Vec<_>>())).unwrap();
    println!(r#"{{"type":"result","subtype":"success","is_error":false,"session_id":"s"}}"#);
    println!(r#"{{"type":"turn.completed"}}"#);
}
"###);
    fs::copy(ascii.join("fixture.exe"), npm.join("fixture.exe")).unwrap();
    fs::write(npm.join("codex.cmd"), "@echo off\r\n\"%~dp0fixture.exe\" %*\r\n").unwrap();
    fs::write(npm.join("models_cache.json"), json!({"models":[{"slug":"gpt-x","visibility":"list"}]}).to_string()).unwrap();
    let _ = fs::remove_dir_all(&ascii);
    fs::write(npm.join("claude.cmd"), "@echo off\r\n\"%~dp0fixture.exe\" %*\r\n").unwrap();
    let port = free_port();
    let (mut child, mut stdin, rx) = host_at(&npm, &exe, port);
    // host_at sets LOCALAPPDATA = npm dir; good enough: it contains the Vietnamese name, spaces, & and %.
    rx.recv_timeout(Duration::from_secs(6)).unwrap();
    claude_turn(&mut stdin, "t1", "hi");
    let (events, ended) = turn_within(&rx, Duration::from_secs(15));
    let argv = fs::read_to_string(npm.join("argv.json")).unwrap_or_default();
    send(&mut stdin, &json!({"type":"chat","action":"send","chat":"c1","turnId":"t2","text":"hi","agent":"codex","model":"gpt-x","session":null}));
    let (codex_events, codex_ended) = turn_within(&rx, Duration::from_secs(15));
    let _ = child.kill();
    let _ = child.wait();
    let codex_argv = fs::read_to_string(npm.join("argv.json")).unwrap_or_default();
    let codex_expected = format!("{:?}", format!("mcp_servers.ewer-browser.command={}", json!(exe.to_string_lossy())));
    println!("codex ended={codex_ended} events={:?} command arg intact: {}", codex_events.iter().map(|e| e["type"].clone()).collect::<Vec<_>>(), codex_argv.contains(&codex_expected));
    assert!(codex_argv.contains(&codex_expected), "{codex_argv}");
    println!("ended={ended} events={:?}", events.iter().map(|e| e["type"].clone()).collect::<Vec<_>>());
    let config = npm.join("EwerBrowser").join("chat").join("mcp.json");
    let expected = format!("{:?}", config.to_string_lossy());
    println!("mcp-config arg present intact: {}\nclaude argv: {argv}", argv.contains(&expected));
    let _ = fs::remove_dir_all(root.parent().unwrap());
    assert!(ended);
    assert!(argv.contains(&expected), "{argv}");
}
