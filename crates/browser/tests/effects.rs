//! An action returns once its effects are on the page, however the page schedules them, and not
//! later: a page that polls in the background does not hold it. Runs on Chrome and on Servo,
//! each when it is available.
use ewer_browser_engine::{engine::Engine, servo::ServoBackend};
use ewer_cdp::{find_chrome, Browser};
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    net::TcpListener,
    path::PathBuf,
    sync::Arc,
    thread,
    time::{Duration, Instant},
};

const PAGE: &str = r#"<!doctype html><title>Effects</title>
<p>Ticks: <span id=ticks>0</span></p><p id=out>none</p>
<button onclick="out.textContent='now'">Now</button>
<button onclick="setTimeout(() => out.textContent='later', 120)">Later</button>
<button onclick="setTimeout(() => setTimeout(() => out.textContent='chained', 60), 0)">Chain</button>
<button onclick="requestAnimationFrame(() => out.textContent='framed')">Frame</button>
<button onclick="const c = new MessageChannel(); c.port1.onmessage = () => out.textContent='messaged'; c.port2.postMessage(1)">Message</button>
<button onclick="fetch('/data').then(r => r.json()).then(d => out.textContent=d.v)">Fetch</button>
<a href="/next">Next</a>
<script>
  // A page that polls: it changes the DOM every 100 ms, forever.
  (function poll() { ticks.textContent = +ticks.textContent + 1; setTimeout(poll, 100); })();
</script>"#;

const NEXT: &str = "<!doctype html><title>Next</title><h1>Next page</h1>";

fn serve() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            thread::spawn(move || {
                let mut buffer = [0u8; 2048];
                let n = stream.read(&mut buffer).unwrap_or(0);
                let request = String::from_utf8_lossy(&buffer[..n]).into_owned();
                let (kind, body) = if request.starts_with("GET /data") {
                    // The answer takes a while, as a real server's does.
                    thread::sleep(Duration::from_millis(250));
                    ("application/json", r#"{"v":"fetched"}"#)
                } else if request.starts_with("GET /next") {
                    ("text/html", NEXT)
                } else {
                    ("text/html", PAGE)
                };
                let reply = format!("HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                let _ = stream.write_all(reply.as_bytes());
            });
        }
    });
    port
}

fn text(result: &Value) -> String {
    assert!(result["isError"].is_null(), "{result}");
    result["content"][0]["text"].as_str().unwrap_or("").to_owned()
}

fn uid(outline: &str, needle: &str) -> String {
    let line = outline.lines().find(|l| l.contains(needle)).unwrap_or_else(|| panic!("no {needle} in\n{outline}"));
    line.trim_start().strip_prefix('[').unwrap().split(']').next().unwrap().to_owned()
}

/// A link's uid, whether it is written inline as `[text](uid)` or on its own line.
fn link(outline: &str, text: &str) -> String {
    match outline.find(&format!("[{text}](")) {
        Some(at) => outline[at + text.len() + 3..].split(')').next().unwrap().to_owned(),
        None => uid(outline, &format!("link \"{text}\"")),
    }
}

fn check(engine: &Engine, port: u16, name: &str) {
    let call = |tool: &str, args: Value| engine.call("s1", tool, &args);
    let opened = text(&call("open_tab", json!({"url":format!("http://127.0.0.1:{port}/")})));
    let tab = serde_json::from_str::<Value>(opened.lines().next().unwrap()).unwrap()["tab"].as_str().unwrap().to_owned();
    for (button, effect) in
        [("Now", "now"), ("Later", "later"), ("Chain", "chained"), ("Frame", "framed"), ("Message", "messaged"), ("Fetch", "fetched")]
    {
        let page = text(&call("snapshot", json!({"tab":tab})));
        let began = Instant::now();
        let clicked = text(&call("click", json!({"tab":tab,"uid":uid(&page, &format!("button \"{button}\""))})));
        let took = began.elapsed().as_millis();
        assert!(clicked.contains(effect), "{name}: {button} returned before its effect:\n{clicked}");
        // The poll never stops; waiting it out would take the whole 2.5 s limit.
        assert!(took < 1500, "{name}: {button} took {took} ms");
        eprintln!("{name}: {button} {took} ms");
    }
    let page = text(&call("snapshot", json!({"tab":tab})));
    let followed = text(&call("click", json!({"tab":tab,"uid":link(&page, "Next")})));
    assert!(followed.contains("Next page"), "{name}: the link click returned before the next page:\n{followed}");
    engine.end_session("s1", true);
}

#[test]
fn actions_wait_for_their_effects_and_no_longer() {
    let port = serve();
    if let Some(chrome) = find_chrome() {
        let profile = std::env::temp_dir().join(format!("ewer-effects-{}", std::process::id()));
        let browser = Browser::launch(&chrome, &profile, true).expect("launch");
        check(&Engine::new(browser.clone()).expect("engine"), port, "Chrome");
        browser.close();
        let _ = std::fs::remove_dir_all(profile);
    }
    let servo = std::env::var_os("EWER_SERVO").map(PathBuf::from).unwrap_or_else(|| {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../apps/servo/target/release/ewer-servo.exe")
    });
    if servo.exists() {
        let backend = ServoBackend::launch(&servo, true, None).expect("launch");
        let engine = Engine::with(Arc::clone(&backend) as _).expect("engine");
        check(&engine, port, "Servo");
        engine.shutdown();
    }
}
