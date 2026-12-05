//! The browser tools on Servo, through ewer-servo and a small local web server. Skipped when
//! ewer-servo has not been built (`npm run build:servo`) and EWER_SERVO does not name it.
use ewer_browser_engine::{engine::Engine, servo::ServoBackend};
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    net::TcpListener,
    path::PathBuf,
    sync::Arc,
    thread,
    time::Instant,
};

const FORM: &str = r#"<!doctype html><title>Form</title><h1>Sign up</h1>
<p>Read the <a href="/docs">docs</a> or <a href="/docs" target="_blank">open them aside</a>.</p>
<label>Name <input id=n name=n></label>
<label>Plan <select id=p><option>Free</option><option>Pro</option></select></label>
<button id=b onclick="document.getElementById('out').textContent='Hello '+document.getElementById('n').value+' on '+document.getElementById('p').value">Greet</button>
<button id=d onclick="document.getElementById('out').textContent=confirm('Delete all?')?'deleted':'kept'">Delete</button>
<div id=out></div>
<div style="height:3000px"></div><p id=end>The end</p>"#;

const DOCS: &str = "<!doctype html><title>Docs</title><h1>Documentation</h1><p>Start here.</p>";

fn serve() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let mut buffer = [0u8; 2048];
            let n = stream.read(&mut buffer).unwrap_or(0);
            let request = String::from_utf8_lossy(&buffer[..n]);
            let page = if request.starts_with("GET /docs") { DOCS } else { FORM };
            let reply = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", page.len());
            let _ = stream.write_all(reply.as_bytes());
        }
    });
    port
}

pub fn servo_exe() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("EWER_SERVO") {
        return Some(PathBuf::from(path));
    }
    let name = if cfg!(windows) { "ewer-servo.exe" } else { "ewer-servo" };
    let built = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../apps/servo/target/release").join(name);
    built.exists().then_some(built)
}

fn text(result: &Value) -> String {
    assert!(result["isError"].is_null(), "{result}");
    result["content"][0]["text"].as_str().unwrap_or("").to_owned()
}

/// The uid of a link written inline, as `[text](uid)`.
fn link(outline: &str, text: &str) -> String {
    let start = outline.find(&format!("[{text}](")).unwrap_or_else(|| panic!("no link {text} in
{outline}")) + text.len() + 3;
    outline[start..].split(')').next().unwrap().to_owned()
}

fn uid(outline: &str, needle: &str) -> String {
    let line = outline.lines().find(|l| l.contains(needle)).unwrap_or_else(|| panic!("no {needle} in\n{outline}"));
    line.trim_start().strip_prefix('[').unwrap().split(']').next().unwrap().to_owned()
}

#[test]
fn the_tools_work_on_servo() {
    let Some(exe) = servo_exe() else {
        eprintln!("skipped: ewer-servo is not built");
        return;
    };
    let port = serve();
    let backend = ServoBackend::launch(&exe, true, None).expect("launch");
    let engine = Engine::with(Arc::clone(&backend) as _).expect("engine");
    let call = |tool: &str, args: Value| engine.call("s1", tool, &args);

    let opened = text(&call("open_tab", json!({"url":format!("http://127.0.0.1:{port}/")})));
    let (head, outline) = opened.split_once('\n').unwrap();
    let tab = serde_json::from_str::<Value>(head).unwrap()["tab"].as_str().unwrap().to_owned();
    assert!(outline.contains("Page: Form") && outline.contains("heading \"Sign up\" h1"), "{outline}");

    let field = uid(outline, "textbox");
    let filled = text(&call("fill", json!({"tab":tab,"uid":field,"value":"Ada"})));
    assert!(filled.contains("done."), "{filled}");

    let plan = uid(outline, "combobox");
    let chosen = text(&call("select_option", json!({"tab":tab,"uid":plan,"value":"Pro"})));
    assert!(chosen.contains("\"Pro\""), "{chosen}");

    let greet = uid(outline, "button \"Greet\"");
    let clicked = text(&call("click", json!({"tab":tab,"uid":greet})));
    assert!(clicked.contains("Hello Ada on Pro"), "{clicked}");

    // A confirm could delete or pay, so the tools answer Cancel and say so.
    let delete = uid(outline, "button \"Delete\"");
    let answered = text(&call("click", json!({"tab":tab,"uid":delete})));
    assert!(answered.contains("confirm dialog") && answered.contains("kept"), "{answered}");

    let keyed = text(&call("press_key", json!({"tab":tab,"key":"End"})));
    assert!(keyed.contains("Pressed End."), "{keyed}");
    let scrolled = text(&call("scroll", json!({"tab":tab,"pixels":-400})));
    assert!(scrolled.contains("Scrolled."), "{scrolled}");

    let found = text(&call("snapshot", json!({"tab":tab,"find":"docs"})));
    let aside = link(&found, "open them aside");
    let popup = text(&call("click", json!({"tab":tab,"uid":aside})));
    assert!(popup.contains("New tab opened by the page"), "{popup}");

    let docs = link(&found, "docs");
    let followed = text(&call("click", json!({"tab":tab,"uid":docs})));
    assert!(followed.contains("Documentation"), "{followed}");
    let back = text(&call("navigate", json!({"tab":tab,"url":"back"})));
    assert!(back.contains("Sign up"), "{back}");

    let shot = call("screenshot", json!({"tab":tab}));
    assert_eq!(shot["content"][0]["type"], "image", "{shot}");

    let listed = text(&call("list_tabs", json!({})));
    assert!(listed.contains(&format!("\"{tab}\"")) && listed.contains("Form"), "{listed}");

    let uploaded = call("upload_file", json!({"tab":tab,"uid":field,"path":"C:/x.txt"}));
    assert_eq!(uploaded["isError"], true);

    // Reading the page is the step an agent repeats most.
    let mut times = Vec::new();
    for _ in 0..5 {
        let began = Instant::now();
        text(&call("snapshot", json!({"tab":tab})));
        times.push(began.elapsed().as_millis());
    }
    eprintln!("servo snapshot ms: {times:?}");

    assert!(text(&call("close_tab", json!({"tab":tab}))).contains("Tab closed"));
    engine.end_session("s1", true);
    engine.shutdown();
}
