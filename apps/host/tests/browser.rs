//! An MCP client drives a real Chrome through the application, end to end.
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    process::{Child, Command, Stdio},
    thread,
};

const KEY: &str = "0123456789abcdef0123456789abcdef";
const PAGE: &str = "<!doctype html><title>Hello</title><h1>Greeting</h1><button onclick=\"this.textContent='Done'\">Press</button>";

struct Process(Child);
impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn serve() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let mut buffer = [0u8; 2048];
            let _ = stream.read(&mut buffer);
            let reply = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{PAGE}", PAGE.len());
            let _ = stream.write_all(reply.as_bytes());
        }
    });
    port
}

fn ewer_servo() -> Option<std::path::PathBuf> {
    let name = if cfg!(windows) { "ewer-servo.exe" } else { "ewer-servo" };
    let built = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../servo/target/release").join(name);
    std::env::var_os("EWER_SERVO").map(Into::into).or(built.is_file().then_some(built))
}

#[test]
fn an_mcp_client_opens_reads_and_clicks_in_chrome() {
    if ewer_cdp::find_chrome().is_none() {
        eprintln!("skipped: no Chrome found");
        return;
    }
    drive("chrome");
}

#[test]
fn an_mcp_client_opens_reads_and_clicks_in_servo_and_the_profile_is_kept() {
    if ewer_servo().is_none() {
        eprintln!("skipped: ewer-servo is not built");
        return;
    }
    drive("servo");
}

fn drive(backend: &str) {
    let site = serve();
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let data = std::env::temp_dir().join(format!("ewer-app-test-{}", std::process::id()));
    let envs = |command: &mut Command| {
        command
            .env("EWER_BROWSER_TOKEN", KEY)
            .env("EWER_BROWSER_PORT", port.to_string())
            .env("EWER_BROWSER_HEADLESS", "1")
            .env("EWER_BROWSER_BACKEND", backend)
            .env("LOCALAPPDATA", &data)
            .env("XDG_DATA_HOME", &data)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
    };
    let mut app = Command::new(env!("CARGO_BIN_EXE_ewer-browser"));
    app.arg("ui");
    envs(&mut app);
    let mut app = Process(app.spawn().unwrap());
    let _app_in = app.0.stdin.take().unwrap();
    let mut ready = [0u8; 4];
    app.0.stdout.as_mut().unwrap().read_exact(&mut ready).unwrap();

    let mut client = Command::new(env!("CARGO_BIN_EXE_ewer-browser"));
    client.arg("mcp");
    envs(&mut client);
    let mut client = Process(client.spawn().unwrap());
    let mut input = client.0.stdin.take().unwrap();
    let mut output = BufReader::new(client.0.stdout.take().unwrap());
    let mut ask = |id: u64, name: &str, arguments: Value| -> String {
        let request = json!({"jsonrpc":"2.0","id":id,"method":"tools/call","params":{"name":name,"arguments":arguments}});
        writeln!(input, "{request}").unwrap();
        let mut line = String::new();
        output.read_line(&mut line).unwrap();
        let reply: Value = serde_json::from_str(&line).unwrap();
        assert!(reply["result"]["isError"].is_null(), "{reply}");
        reply["result"]["content"][0]["text"].as_str().unwrap_or("").to_owned()
    };

    let opened = ask(1, "open_tab", json!({"url":format!("http://127.0.0.1:{site}/")}));
    let (head, outline) = opened.split_once('\n').unwrap();
    let tab = serde_json::from_str::<Value>(head).unwrap()["tab"].as_str().unwrap().to_owned();
    assert!(outline.contains("heading \"Greeting\" h1"), "{outline}");
    let button = outline.lines().find(|l| l.contains("button \"Press\"")).expect("button in outline");
    let uid = button.trim_start().trim_start_matches('[').split(']').next().unwrap().to_owned();
    let clicked = ask(2, "click", json!({"tab":tab,"uid":uid}));
    assert!(clicked.contains("Done"), "{clicked}");
    assert!(ask(3, "list_tabs", json!({})).contains("Hello"));
    assert!(ask(4, "close_tab", json!({"tab":tab})).contains("Tab closed"));
    // The engine keeps its files in the profile folder inside the application's data folder.
    let kept = data.join("EwerBrowser").join(if backend == "servo" { "servo" } else { "profile" });
    assert!(kept.is_dir(), "no profile folder at {}", kept.display());
    let _ = std::fs::remove_dir_all(&data);
}
