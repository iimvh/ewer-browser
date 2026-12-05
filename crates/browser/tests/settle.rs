//! An action returns when the page is quiet. A request whose answer arrived but whose body the page
//! never reads, such as a fire-and-forget `fetch`, is not a reason to keep waiting.
use ewer_browser_engine::engine::Engine;
use ewer_cdp::{find_chrome, Browser};
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    net::TcpListener,
    thread,
    time::{Duration, Instant},
};

const PAGE: &str = r#"<!doctype html><title>Save</title>
<button id=save>Save</button><p id=out></p>
<script>save.onclick = () => { fetch('/save', {method: 'POST'}); out.textContent = 'saved'; };</script>"#;

const CHUNKED: &str = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nCache-Control: no-store\r\nConnection: keep-alive\r\nTransfer-Encoding: chunked\r\n\r\n2\r\n{}\r\n0\r\n\r\n";

/// Answers a POST like Node's http module after `writeHead` and `end(body)`: a chunked body on a
/// connection that stays open. Chrome does not report such a request finished until the page reads it.
fn serve() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            thread::spawn(move || {
                let mut buffer = [0u8; 2048];
                let _ = stream.read(&mut buffer);
                let reply = if buffer.starts_with(b"POST") {
                    CHUNKED.to_owned()
                } else {
                    format!("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{PAGE}", PAGE.len())
                };
                let _ = stream.write_all(reply.as_bytes());
                thread::sleep(Duration::from_secs(30));
            });
        }
    });
    port
}

#[test]
fn a_fetch_whose_body_is_never_read_does_not_hold_the_action() {
    let Some(chrome) = find_chrome() else {
        eprintln!("skipped: no Chrome found");
        return;
    };
    let port = serve();
    let profile = std::env::temp_dir().join(format!("ewer-settle-test-{}", std::process::id()));
    let browser = Browser::launch(&chrome, &profile, true).expect("launch");
    let engine = Engine::new(browser.clone()).expect("engine");
    let opened = engine.call("s1", "open_tab", &json!({"url":format!("http://127.0.0.1:{port}/")}));
    let text = opened["content"][0]["text"].as_str().unwrap().to_owned();
    let (head, outline) = text.split_once('\n').unwrap();
    let tab = serde_json::from_str::<Value>(head).unwrap()["tab"].as_str().unwrap().to_owned();
    let uid = outline.lines().find(|l| l.contains("\"Save\"")).unwrap().trim_start().strip_prefix('[').unwrap().split(']').next().unwrap().to_owned();

    let began = Instant::now();
    let clicked = engine.call("s1", "click", &json!({"tab":tab,"uid":uid}));
    let took = began.elapsed().as_millis();
    assert!(clicked["isError"].is_null(), "{clicked}");
    assert!(clicked["content"][0]["text"].as_str().unwrap().contains("saved"), "{clicked}");
    // Waiting for the quiet period alone takes 2.5 s, so a click that ends sooner did not wait for the fetch.
    assert!(took < 1800, "the click took {took} ms");

    engine.end_session("s1", true);
    browser.close();
    let _ = std::fs::remove_dir_all(profile);
}
