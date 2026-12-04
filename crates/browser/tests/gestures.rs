//! Elements the accessibility tree does not know are clickable: listeners on plain elements.
use ewer_browser_engine::engine::Engine;
use ewer_cdp::{find_chrome, Browser};
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    net::TcpListener,
    thread,
};

const PAGE: &str = r#"<!doctype html><title>Rows</title>
<div id=r1 class=row>Invoice 1043 <span id=ok1 style="display:inline-block;width:20px;height:20px;border:1px solid"></span></div>
<div id=r2 class=row>Order A-117</div>
<div id=out></div>
<script>
ok1.addEventListener('click', () => out.textContent += 'approved;');
r2.addEventListener('dblclick', () => out.textContent += 'opened;');
</script>"#;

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

fn text(result: &Value) -> String {
    assert!(result["isError"].is_null(), "{result}");
    result["content"][0]["text"].as_str().unwrap_or("").to_owned()
}

fn uid(outline: &str, needle: &str) -> String {
    let line = outline.lines().find(|l| l.contains(needle)).unwrap_or_else(|| panic!("no {needle} in\n{outline}"));
    line.trim_start().strip_prefix('[').unwrap().split(']').next().unwrap().to_owned()
}

#[test]
fn listeners_make_plain_elements_addressable_and_double_click_works() {
    let Some(chrome) = find_chrome() else {
        eprintln!("skipped: no Chrome found");
        return;
    };
    let port = serve();
    let profile = std::env::temp_dir().join(format!("ewer-gesture-test-{}", std::process::id()));
    let browser = Browser::launch(&chrome, &profile, true).expect("launch");
    let engine = Engine::new(browser.clone()).expect("engine");
    let opened = text(&engine.call("s1", "open_tab", &json!({"url":format!("http://127.0.0.1:{port}/")})));
    let (head, outline) = opened.split_once('\n').unwrap();
    let tab = serde_json::from_str::<Value>(head).unwrap()["tab"].as_str().unwrap().to_owned();
    // The empty square is labelled with the text around it, and the row says how it opens.
    let square = uid(outline, "clickable \"Invoice 1043\"");
    let row = uid(outline, "double-click only");
    assert!(outline.contains("clickable \"Order A-117\" double-click only"), "{outline}");

    let single = text(&engine.call("s1", "click", &json!({"tab":tab,"uid":square})));
    assert!(single.contains("approved;"), "{single}");
    let once = text(&engine.call("s1", "click", &json!({"tab":tab,"uid":row})));
    assert!(!once.contains("opened;"), "{once}");
    let twice = text(&engine.call("s1", "click", &json!({"tab":tab,"uid":row,"double":true})));
    assert!(twice.contains("opened;"), "{twice}");

    engine.end_session("s1", true);
    browser.close();
    let _ = std::fs::remove_dir_all(profile);
}
