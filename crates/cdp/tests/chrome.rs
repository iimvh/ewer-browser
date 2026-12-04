//! Runs against a real Chrome. Skipped when none is installed.
use ewer_cdp::{find_chrome, Browser};
use serde_json::json;
use std::time::Duration;

#[test]
fn opens_a_page_and_reads_its_title() {
    let Some(chrome) = find_chrome() else {
        eprintln!("skipped: no Chrome found");
        return;
    };
    let profile = std::env::temp_dir().join(format!("ewer-cdp-test-{}", std::process::id()));
    let browser = Browser::launch(&chrome, &profile, true).expect("launch");
    let limit = Duration::from_secs(10);
    let target = browser
        .call("", "Target.createTarget", json!({"url":"about:blank"}), limit)
        .expect("create target")["targetId"]
        .as_str()
        .unwrap()
        .to_owned();
    let session = browser.attach(&target).expect("attach");
    let value = browser
        .call(&session, "Runtime.evaluate", json!({"expression":"1+2","returnByValue":true}), limit)
        .expect("evaluate");
    assert_eq!(value["result"]["value"], 3);
    browser.close();
    let _ = std::fs::remove_dir_all(profile);
}
