//! The browser tools against a real Chrome and a small local web server.
use ewer_browser_engine::engine::Engine;
use ewer_cdp::{find_chrome, Browser};
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    net::TcpListener,
    thread,
};

const PAGE: &str = r#"<!doctype html><title>Form</title><h1>Sign up</h1>
<p>Read the <a href="/docs">docs</a>.</p>
<label>Name <input id=n name=n></label>
<button id=b onclick="document.getElementById('out').textContent='Hello '+document.getElementById('n').value">Greet</button>
<div id=out></div>"#;

fn serve() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let mut stream = stream;
            let mut buffer = [0u8; 2048];
            let _ = stream.read(&mut buffer);
            let reply = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{PAGE}", PAGE.len());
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

#[test]
fn reads_fills_clicks_and_reports_changes() {
    let Some(chrome) = find_chrome() else {
        eprintln!("skipped: no Chrome found");
        return;
    };
    let port = serve();
    let profile = std::env::temp_dir().join(format!("ewer-engine-test-{}", std::process::id()));
    let browser = Browser::launch(&chrome, &profile, true).expect("launch");
    let engine = Engine::new(browser.clone()).expect("engine");

    let opened = text(&engine.call("s1", "open_tab", &json!({"url":format!("http://127.0.0.1:{port}/")})));
    let (head, outline) = opened.split_once('\n').unwrap();
    let tab = serde_json::from_str::<Value>(head).unwrap()["tab"].as_str().unwrap().to_owned();
    assert!(outline.contains("Page: Form") && outline.contains("heading \"Sign up\" h1"), "{outline}");
    assert!(outline.contains("[e") && outline.contains("(e"), "{outline}");

    let field = uid(outline, "textbox");
    let filled = text(&engine.call("s1", "fill", &json!({"tab":tab,"uid":field,"value":"Ada"})));
    assert!(filled.contains("done."), "{filled}");

    let button = uid(outline, "button \"Greet\"");
    let clicked = text(&engine.call("s1", "click", &json!({"tab":tab,"uid":button})));
    assert!(clicked.contains("Hello Ada"), "{clicked}");

    let shot = engine.call("s1", "screenshot", &json!({"tab":tab}));
    assert_eq!(shot["content"][0]["type"], "image");

    let listed = text(&engine.call("s1", "list_tabs", &json!({})));
    assert!(listed.contains(&tab) && listed.contains("Form"), "{listed}");
    assert!(text(&engine.call("s1", "close_tab", &json!({"tab":tab}))).contains("Tab closed"));

    engine.end_session("s1", true);
    browser.close();
    let _ = std::fs::remove_dir_all(profile);
}
