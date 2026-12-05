//! How long the tools take on Chrome and on Servo, on the same pages. Prints medians and checks
//! nothing, so it only runs when asked: `cargo test -p ewer-browser-engine --test speed -- --ignored --nocapture`.
use ewer_browser_engine::{engine::Engine, servo::ServoBackend};
use ewer_cdp::{find_chrome, Browser};
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    net::TcpListener,
    path::PathBuf,
    sync::Arc,
    thread,
    time::Instant,
};

fn form() -> String {
    r#"<!doctype html><title>Form</title><h1>Sign up</h1><label>Name <input id=n></label>
<button onclick="document.getElementById('out').textContent='Hello '+document.getElementById('n').value">Greet</button><div id=out></div>"#
        .to_owned()
}

fn table() -> String {
    let rows: String = (0..1500).map(|i| format!("<tr><td>Invoice {i}</td><td>{}.00</td><td><a href='/i/{i}'>Open</a></td></tr>", i * 7)).collect();
    format!("<!doctype html><title>Invoices</title><h1 id=h>Invoices</h1><button onclick=\"h.textContent+='.'\">Mark seen</button><table>{rows}</table>")
}

fn serve() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let (form, table) = (form(), table());
    thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let mut buffer = [0u8; 2048];
            let n = stream.read(&mut buffer).unwrap_or(0);
            let page = if String::from_utf8_lossy(&buffer[..n]).starts_with("GET /table") { &table } else { &form };
            let reply = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", page.len());
            let _ = stream.write_all(reply.as_bytes());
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

fn median(mut v: Vec<u128>) -> u128 {
    v.sort_unstable();
    v[v.len() / 2]
}

fn timed<T>(f: impl FnOnce() -> T) -> (T, u128) {
    let began = Instant::now();
    let out = f();
    (out, began.elapsed().as_millis())
}

/// Medians in ms: open, snapshot, fill, click, screenshot, large-page open and snapshot.
fn measure(engine: &Engine, port: u16) -> Vec<(&'static str, u128)> {
    let call = |tool: &str, args: Value| engine.call("s1", tool, &args);
    let (opened, open) = timed(|| text(&call("open_tab", json!({"url":format!("http://127.0.0.1:{port}/")}))));
    let tab = serde_json::from_str::<Value>(opened.lines().next().unwrap()).unwrap()["tab"].as_str().unwrap().to_owned();
    let (field, button) = (uid(&opened, "textbox"), uid(&opened, "button"));
    let snapshot = median((0..9).map(|_| timed(|| text(&call("snapshot", json!({"tab":tab})))).1).collect());
    let fill = median((0..5).map(|i| timed(|| text(&call("fill", json!({"tab":tab,"uid":field,"value":format!("Ada {i}")})))).1).collect());
    let click = median((0..5).map(|_| timed(|| text(&call("click", json!({"tab":tab,"uid":button})))).1).collect());
    let shot = median((0..5).map(|_| timed(|| call("screenshot", json!({"tab":tab}))).1).collect());
    let (_, large_open) = timed(|| text(&call("navigate", json!({"tab":tab,"url":format!("http://127.0.0.1:{port}/table")}))));
    let large = median((0..5).map(|_| timed(|| text(&call("snapshot", json!({"tab":tab})))).1).collect());
    // A click changes the page, so its report reads the whole page again.
    let page = text(&call("snapshot", json!({"tab":tab})));
    let mark = uid(&page, "button \"Mark seen\"");
    let large_click = median((0..5).map(|_| timed(|| text(&call("click", json!({"tab":tab,"uid":mark})))).1).collect());
    engine.end_session("s1", true);
    vec![
        ("open_tab", open),
        ("snapshot", snapshot),
        ("fill", fill),
        ("click", click),
        ("screenshot", shot),
        ("navigate to 1500 rows", large_open),
        ("snapshot of 1500 rows", large),
        ("click on 1500 rows", large_click),
    ]
}

#[test]
#[ignore]
fn chrome_and_servo_side_by_side() {
    let port = serve();
    let mut columns: Vec<(&str, Vec<(&str, u128)>)> = Vec::new();
    if let Some(chrome) = find_chrome() {
        let profile = std::env::temp_dir().join(format!("ewer-speed-{}", std::process::id()));
        let browser = Browser::launch(&chrome, &profile, true).expect("launch");
        let engine = Engine::new(browser.clone()).expect("engine");
        columns.push(("Chrome", measure(&engine, port)));
        browser.close();
        let _ = std::fs::remove_dir_all(profile);
    }
    let servo = std::env::var_os("EWER_SERVO").map(PathBuf::from).unwrap_or_else(|| {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../apps/servo/target/release/ewer-servo.exe")
    });
    if servo.exists() {
        let backend = ServoBackend::launch(&servo, true, None).expect("launch");
        let engine = Engine::with(Arc::clone(&backend) as _).expect("engine");
        columns.push(("Servo", measure(&engine, port)));
        engine.shutdown();
    }
    let names: Vec<&str> = columns.first().map(|c| c.1.iter().map(|r| r.0).collect()).unwrap_or_default();
    eprintln!("{:<24}{}", "ms (median)", columns.iter().map(|c| format!("{:>10}", c.0)).collect::<String>());
    for (i, name) in names.iter().enumerate() {
        eprintln!("{name:<24}{}", columns.iter().map(|c| format!("{:>10}", c.1[i].1)).collect::<String>());
    }
}
