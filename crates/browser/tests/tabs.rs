//! In a headless Chrome a tab that another tab hides gets no frames, so a screenshot of it stalls
//! for seconds or fails. Every tab must stay drawable however many tabs are open.
use ewer_browser_engine::engine::Engine;
use ewer_cdp::{find_chrome, Browser};
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    net::TcpListener,
    thread,
    time::Instant,
};

const PAGE: &str = "<!doctype html><title>T</title><h1>Pending invoices</h1><p>Invoice 1043</p>";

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

fn handle(opened: &Value) -> String {
    let text = opened["content"][0]["text"].as_str().unwrap_or("");
    serde_json::from_str::<Value>(text.lines().next().unwrap()).unwrap()["tab"].as_str().unwrap().to_owned()
}

#[test]
fn every_headless_tab_can_be_captured_quickly_while_others_are_open() {
    let Some(chrome) = find_chrome() else {
        eprintln!("skipped: no Chrome found");
        return;
    };
    let port = serve();
    let profile = std::env::temp_dir().join(format!("ewer-tabs-test-{}", std::process::id()));
    let browser = Browser::launch(&chrome, &profile, true).expect("launch");
    let engine = Engine::new(browser.clone()).expect("engine");
    let tabs: Vec<String> = (0..3)
        .map(|_| handle(&engine.call("s1", "open_tab", &json!({"url":format!("http://127.0.0.1:{port}/")}))))
        .collect();
    // The first tab was opened before the others, so a shared window would hide it.
    for tab in tabs.iter().chain(tabs.iter().take(1)) {
        for _ in 0..4 {
            let began = Instant::now();
            let shot = engine.call("s1", "screenshot", &json!({"tab":tab}));
            assert!(shot["isError"].is_null(), "screenshot failed: {shot}");
            assert_eq!(shot["content"][0]["type"], "image");
            assert!(began.elapsed().as_millis() < 3000, "screenshot of {tab} took {} ms", began.elapsed().as_millis());
        }
    }
    engine.end_session("s1", true);
    browser.close();
    let _ = std::fs::remove_dir_all(profile);
}
