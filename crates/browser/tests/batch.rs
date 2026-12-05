//! Several steps in one call: one report at the end, and a stop where the next step would be unsafe.
use ewer_browser_engine::engine::Engine;
use ewer_cdp::{find_chrome, Browser};
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    net::TcpListener,
    thread,
};

const PAGE: &str = r#"<!doctype html><title>Form</title>
<form id=f>
<label>Name <input id=who></label>
<label>Plan <select id=plan><option>Free</option><option>Pro</option></select></label>
<label><input type=checkbox id=news> Newsletter</label>
<button type=submit>Save</button>
</form>
<a href="/next">Next page</a>
<p id=echo></p><p id=out></p>
<script>
who.oninput = () => echo.textContent = 'typed=' + who.value;
f.onsubmit = e => { e.preventDefault(); out.textContent = 'saved=' + [who.value, plan.value, news.checked].join('|'); };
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

fn body(result: &Value) -> String {
    result["content"][0]["text"].as_str().unwrap_or("").to_owned()
}

fn ok(result: &Value) -> String {
    assert!(result["isError"].is_null(), "{result}");
    body(result)
}

fn uid(outline: &str, needle: &str) -> String {
    let line = outline.lines().find(|l| l.contains(needle)).unwrap_or_else(|| panic!("no {needle} in\n{outline}"));
    line.trim_start().strip_prefix('[').unwrap().split(']').next().unwrap().to_owned()
}

#[test]
fn a_batch_runs_its_steps_and_reads_the_page_once() {
    let Some(chrome) = find_chrome() else {
        eprintln!("skipped: no Chrome found");
        return;
    };
    let port = serve();
    let profile = std::env::temp_dir().join(format!("ewer-batch-test-{}", std::process::id()));
    let browser = Browser::launch(&chrome, &profile, true).expect("launch");
    let engine = Engine::new(browser.clone()).expect("engine");
    let url = json!({"url":format!("http://127.0.0.1:{port}/")});
    let call = |tool: &str, args: Value| engine.call("s1", tool, &args);
    let open = |engine: &Engine| {
        let opened = ok(&engine.call("s1", "open_tab", &url));
        let (head, outline) = opened.split_once('\n').unwrap();
        (serde_json::from_str::<Value>(head).unwrap()["tab"].as_str().unwrap().to_owned(), outline.to_owned())
    };

    // A whole form in one call.
    let (tab, outline) = open(&engine);
    let (name, plan, news, save) = (uid(&outline, "\"Name\""), uid(&outline, "\"Plan\""), uid(&outline, "\"Newsletter\""), uid(&outline, "\"Save\""));
    let done = ok(&call("batch", json!({"tab":tab,"steps":[
        {"tool":"fill","uid":name,"value":"Mai Tran"},
        {"tool":"select_option","uid":plan,"value":"Pro"},
        {"tool":"click","uid":news},
        {"tool":"click","uid":save},
    ]})));
    for n in 1..=4 {
        assert!(done.contains(&format!("\n{n}. ")) || done.starts_with(&format!("{n}. ")), "step {n} missing in\n{done}");
    }
    assert!(done.contains("Batch done: 4 steps."), "{done}");
    assert!(done.contains("saved=Mai Tran|Pro|true"), "the page was read once, after the last step:\n{done}");
    assert_eq!(done.matches("URL:").count(), 1, "one report, not one per step:\n{done}");
    ok(&call("close_tab", json!({"tab":tab})));

    // A step that fails stops the batch. What ran before it stays done.
    let (tab, outline) = open(&engine);
    let (name, save) = (uid(&outline, "\"Name\""), uid(&outline, "\"Save\""));
    let failed = call("batch", json!({"tab":tab,"steps":[
        {"tool":"fill","uid":name,"value":"Mai"},
        {"tool":"click","uid":"e99999"},
        {"tool":"click","uid":save},
    ]}));
    assert_eq!(failed["isError"], true, "{failed}");
    let failed = body(&failed);
    assert!(failed.contains("Step 2 (click) failed"), "{failed}");
    assert!(failed.contains("Steps 2 to 3 were not run"), "{failed}");
    assert!(failed.contains("typed=Mai"), "step 1 stays done and the page is reported:\n{failed}");
    assert!(!failed.contains("saved="), "step 3 must not run:\n{failed}");
    ok(&call("close_tab", json!({"tab":tab})));

    // A step that loads a new document stops the batch without an error: the uids after it are stale.
    let (tab, outline) = open(&engine);
    let (name, next) = (uid(&outline, "\"Name\""), uid(&outline, "\"Next page\""));
    let moved = ok(&call("batch", json!({"tab":tab,"steps":[
        {"tool":"click","uid":next},
        {"tool":"fill","uid":name,"value":"late"},
    ]})));
    assert!(moved.contains("loaded a new document after step 1"), "{moved}");
    assert!(moved.contains("1 steps were not run"), "{moved}");
    ok(&call("close_tab", json!({"tab":tab})));

    // A batch with a step it cannot run is refused before any step runs.
    let (tab, outline) = open(&engine);
    let name = uid(&outline, "\"Name\"");
    let refused = call("batch", json!({"tab":tab,"steps":[
        {"tool":"fill","uid":name,"value":"never"},
        {"tool":"upload_file","uid":name,"path":"C:/x"},
    ]}));
    assert_eq!(refused["isError"], true, "{refused}");
    assert!(body(&refused).contains("Step 2"), "{refused}");
    let found = ok(&call("snapshot", json!({"tab":tab,"find":"typed="})));
    assert!(found.contains("No element contains"), "step 1 ran although the batch was refused:\n{found}");

    engine.end_session("s1", true);
    browser.close();
    let _ = std::fs::remove_dir_all(profile);
}
