use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};
const KEY: &str = "0123456789abcdef0123456789abcdef";
struct Process(Child);
impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
fn spawn(mode: &str, port: u16, key: &str) -> Process {
    Process(
        Command::new(env!("CARGO_BIN_EXE_browser-kernel"))
            .arg(mode)
            .env("BROWSER_KERNEL_TOKEN", key)
            .env("BROWSER_KERNEL_PORT", port.to_string())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap(),
    )
}
fn exit(child: &mut Child) -> bool {
    let deadline = Instant::now() + Duration::from_secs(6);
    loop {
        if let Some(status) = child.try_wait().unwrap() {
            return status.success();
        }
        assert!(Instant::now() < deadline, "process failed to exit");
        thread::sleep(Duration::from_millis(10));
    }
}
fn native_out(mut source: ChildStdout) -> mpsc::Receiver<Value> {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || loop {
        let mut size = [0; 4];
        if source.read_exact(&mut size).is_err() {
            break;
        }
        let size = u32::from_le_bytes(size) as usize;
        assert!(size <= 1024 * 1024);
        let mut bytes = vec![0; size];
        source.read_exact(&mut bytes).unwrap();
        if tx.send(serde_json::from_slice(&bytes).unwrap()).is_err() {
            break;
        }
    });
    rx
}
fn take(rx: &mpsc::Receiver<Value>) -> Value {
    rx.recv_timeout(Duration::from_secs(6))
        .expect("expected response")
}
fn native_in(target: &mut ChildStdin, message: &Value) {
    let bytes = serde_json::to_vec(message).unwrap();
    target
        .write_all(&(bytes.len() as u32).to_le_bytes())
        .unwrap();
    target.write_all(&bytes).unwrap();
    target.flush().unwrap();
}
fn mcp_out(source: ChildStdout) -> mpsc::Receiver<Value> {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        for line in BufReader::new(source).lines() {
            if tx
                .send(serde_json::from_str(&line.unwrap()).unwrap())
                .is_err()
            {
                break;
            }
        }
    });
    rx
}
fn mcp_in(target: &mut ChildStdin, request: &Value) {
    writeln!(target, "{}", request).unwrap();
    target.flush().unwrap();
}

#[cfg(windows)]
#[test]
fn workspace_validation_does_not_block_native_chat() {
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let mut host = spawn("native", port, KEY);
    let rx = native_out(host.0.stdout.take().unwrap());
    let mut input = host.0.stdin.take().unwrap();
    let ready = take(&rx);
    assert_eq!(ready["capabilities"]["workspace"], 1);
    let path = std::env::current_dir().unwrap();
    native_in(&mut input, &json!({"type":"workspace","action":"validate","requestId":"v1","path":path}));
    native_in(&mut input, &json!({"type":"chat","action":"agents","chat":"c1"}));
    let one = take(&rx);
    let two = take(&rx);
    let (response, agents_event) = if one["type"] == "workspace_result" { (one, two) } else { (two, one) };
    assert_eq!(response["requestId"], "v1");
    assert_eq!(response["status"], "selected");
    assert_eq!(agents_event["event"]["type"], "agents");
}

#[test]
fn concurrent_clients_receive_their_own_replies_and_drop_with_chrome() {
    let port = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let mut host = spawn("native", port, KEY);
    let host_rx = native_out(host.0.stdout.take().unwrap());
    let mut host_in = host.0.stdin.take().unwrap();
    assert_eq!(take(&host_rx)["type"], "ready");
    let mut wrong = spawn("mcp", port, "wrong-authentication-key-0000000000");
    assert!(!exit(&mut wrong.0));
    let mut a = spawn("mcp", port, KEY);
    let mut b = spawn("mcp", port, KEY);
    let ar = mcp_out(a.0.stdout.take().unwrap());
    let br = mcp_out(b.0.stdout.take().unwrap());
    let request = |method, params| json!({"jsonrpc":"2.0","id":1,"method":method,"params":params});
    let call = |name, url| request("tools/call", json!({"name":name,"arguments":{"url":url}}));
    mcp_in(
        a.0.stdin.as_mut().unwrap(),
        &request("initialize", json!({"protocolVersion":"2025-03-26"})),
    );
    assert_eq!(take(&ar)["result"]["protocolVersion"], "2025-03-26");
    mcp_in(
        a.0.stdin.as_mut().unwrap(),
        &call("open_tab", "file:///bad"),
    );
    assert_eq!(take(&ar)["error"]["code"], -32602);
    mcp_in(
        a.0.stdin.as_mut().unwrap(),
        &call("open_tab", "https://a.test/"),
    );
    mcp_in(
        b.0.stdin.as_mut().unwrap(),
        &call("open_tab", "https://b.test/"),
    );
    let one = take(&host_rx);
    let two = take(&host_rx);
    assert_ne!(one["session"], two["session"]);
    assert_ne!(one["id"], two["id"]);
    for msg in [two, one] {
        native_in(
            &mut host_in,
            &json!({"id":msg["id"],"result":{"content":[{"type":"text","text":msg["args"]["url"]}]}}),
        );
    }
    assert_eq!(take(&ar)["result"]["content"][0]["text"], "https://a.test/");
    assert_eq!(take(&br)["result"]["content"][0]["text"], "https://b.test/");
    drop(a.0.stdin.take());
    assert!(exit(&mut a.0));
    let end = take(&host_rx);
    assert_eq!(end["name"], "disconnect");
    native_in(
        &mut host_in,
        &json!({"id":end["id"],"result":{"content":[]}}),
    );
    drop(host_in);
    assert!(exit(&mut host.0));
    drop(b.0.stdin.take());
    assert!(exit(&mut b.0));
    assert!(TcpListener::bind(("127.0.0.1", port)).is_ok());
}

#[test]
fn idle_clients_and_slow_replies_outlive_the_handshake_timeout() {
    let port = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let mut host = spawn("native", port, KEY);
    let host_rx = native_out(host.0.stdout.take().unwrap());
    let mut host_in = host.0.stdin.take().unwrap();
    assert_eq!(take(&host_rx)["type"], "ready");
    let mut a = spawn("mcp", port, KEY);
    let ar = mcp_out(a.0.stdout.take().unwrap());
    let call = json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_tabs","arguments":{}}});
    // An agent thinking longer than the 5 s handshake timeout keeps its session.
    thread::sleep(Duration::from_secs(6));
    mcp_in(a.0.stdin.as_mut().unwrap(), &call);
    let msg = take(&host_rx);
    assert_eq!(msg["name"], "list_tabs");
    // A page that takes longer than 5 s to settle still gets its reply through.
    thread::sleep(Duration::from_secs(6));
    native_in(
        &mut host_in,
        &json!({"id":msg["id"],"result":{"content":[{"type":"text","text":"slow"}]}}),
    );
    assert_eq!(take(&ar)["result"]["content"][0]["text"], "slow");
}

#[test]
fn chat_clients_share_a_session_that_outlives_them() {
    let port = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let mut host = spawn("native", port, KEY);
    let host_rx = native_out(host.0.stdout.take().unwrap());
    let mut host_in = host.0.stdin.take().unwrap();
    assert_eq!(take(&host_rx)["type"], "ready");
    let call = json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_tabs","arguments":{}}});
    for _turn in 0..2 {
        let mut turn = Process(
            Command::new(env!("CARGO_BIN_EXE_browser-kernel"))
                .arg("mcp")
                .env("BROWSER_KERNEL_TOKEN", KEY)
                .env("BROWSER_KERNEL_PORT", port.to_string())
                .env("BROWSER_KERNEL_CHAT", "abc123")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .unwrap(),
        );
        let out = mcp_out(turn.0.stdout.take().unwrap());
        mcp_in(turn.0.stdin.as_mut().unwrap(), &call);
        let msg = take(&host_rx);
        assert_eq!(msg["session"], "chat-abc123");
        native_in(&mut host_in, &json!({"id":msg["id"],"result":{"content":[]}}));
        take(&out);
        drop(turn.0.stdin.take());
        assert!(exit(&mut turn.0));
        // Unlike a plain MCP client, a finished chat turn does not end the browser session.
        assert!(host_rx.recv_timeout(Duration::from_millis(500)).is_err());
    }
}

#[test]
fn workspace_mcp_forwards_turn_id() {
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let mut host = spawn("native", port, KEY);
    let host_rx = native_out(host.0.stdout.take().unwrap());
    let mut host_in = host.0.stdin.take().unwrap();
    assert_eq!(take(&host_rx)["type"], "ready");
    let mut mcp = Process(Command::new(env!("CARGO_BIN_EXE_browser-kernel"))
        .arg("mcp")
        .env("BROWSER_KERNEL_TOKEN", KEY)
        .env("BROWSER_KERNEL_PORT", port.to_string())
        .env("BROWSER_KERNEL_CHAT", "c1")
        .env("BROWSER_KERNEL_TURN", "turn1")
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().unwrap());
    let rx = mcp_out(mcp.0.stdout.take().unwrap());
    mcp_in(mcp.0.stdin.as_mut().unwrap(),
        &json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_tabs","arguments":{}}}));
    let call = take(&host_rx);
    assert_eq!(call["session"], "chat-c1");
    assert_eq!(call["turnId"], "turn1");
    native_in(&mut host_in, &json!({"id":call["id"],"result":{"content":[]}}));
    assert_eq!(take(&rx)["id"], 1);
}

#[test]
fn upload_file_only_reaches_chrome_for_files_under_the_upload_roots() {
    let base = std::env::temp_dir().join(format!("bk-upload-{}", std::process::id()));
    let allowed = base.join("allowed");
    let other = base.join("other");
    std::fs::create_dir_all(&allowed).unwrap();
    std::fs::create_dir_all(&other).unwrap();
    std::fs::write(allowed.join("film.mp4"), b"video").unwrap();
    std::fs::write(other.join("secret.txt"), b"secret").unwrap();
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let mut host = spawn("native", port, KEY);
    let host_rx = native_out(host.0.stdout.take().unwrap());
    let mut host_in = host.0.stdin.take().unwrap();
    assert_eq!(take(&host_rx)["type"], "ready");
    let client = |roots: Option<&std::path::Path>| {
        let mut command = Command::new(env!("CARGO_BIN_EXE_browser-kernel"));
        command.arg("mcp").env("BROWSER_KERNEL_TOKEN", KEY).env("BROWSER_KERNEL_PORT", port.to_string())
            .env_remove("BROWSER_KERNEL_UPLOAD_ROOTS")
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        if let Some(roots) = roots {
            command.env("BROWSER_KERNEL_UPLOAD_ROOTS", roots);
        }
        Process(command.spawn().unwrap())
    };
    let upload = |id: u64, path: &std::path::Path| json!({"jsonrpc":"2.0","id":id,"method":"tools/call",
        "params":{"name":"upload_file","arguments":{"tab":"t1","uid":"e1","path":path}}});

    let mut off = client(None);
    let off_rx = mcp_out(off.0.stdout.take().unwrap());
    mcp_in(off.0.stdin.as_mut().unwrap(), &upload(1, &allowed.join("film.mp4")));
    assert!(take(&off_rx)["error"]["message"].as_str().unwrap().contains("upload_file is off"));

    let mut on = client(Some(&allowed));
    let on_rx = mcp_out(on.0.stdout.take().unwrap());
    mcp_in(on.0.stdin.as_mut().unwrap(), &upload(2, &other.join("secret.txt")));
    assert!(take(&on_rx)["error"]["message"].as_str().unwrap().contains("outside"));
    mcp_in(on.0.stdin.as_mut().unwrap(), &upload(3, &allowed.join("..").join("other").join("secret.txt")));
    assert!(take(&on_rx)["error"]["message"].as_str().unwrap().contains("outside"));
    mcp_in(on.0.stdin.as_mut().unwrap(), &upload(4, &allowed.join("film.mp4")));
    let call = take(&host_rx);
    assert_eq!(call["name"], "upload_file");
    let forwarded = call["args"]["path"].as_str().unwrap();
    assert!(!forwarded.starts_with(r"\?\"), "{forwarded}");
    assert!(forwarded.ends_with("film.mp4"), "{forwarded}");
    native_in(&mut host_in, &json!({"id":call["id"],"result":{"content":[]}}));
    assert_eq!(take(&on_rx)["id"], 4);
    assert!(host_rx.try_recv().is_err(), "rejected uploads must never reach Chrome");
    let _ = std::fs::remove_dir_all(&base);
}
