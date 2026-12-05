//! A login survives a restart: with a profile folder, ewer-servo keeps a page's cookies and local
//! storage; without one it starts empty. Skipped when ewer-servo has not been built.
use ewer_browser_engine::{driver::Backend, engine::Engine, servo::ServoBackend};
use serde_json::json;
use std::{
    io::{Read, Write},
    net::TcpListener,
    path::{Path, PathBuf},
    sync::Arc,
    thread,
};

/// `/login` sets a cookie that lasts a day and a local-storage entry; any other path shows both.
const LOGIN: &str = "<!doctype html><title>Login</title><p>Signed in.</p><script>localStorage.setItem('seen','yes')</script>";
const SHOW: &str = "<!doctype html><title>Show</title><p id=o>none</p><script>document.getElementById('o').textContent='cookie='+document.cookie+' storage='+localStorage.getItem('seen')</script>";

fn serve() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let mut buffer = [0u8; 2048];
            let n = stream.read(&mut buffer).unwrap_or(0);
            let login = String::from_utf8_lossy(&buffer[..n]).starts_with("GET /login");
            let (page, cookie) = if login { (LOGIN, "Set-Cookie: sid=abc123; Max-Age=86400; Path=/\r\nSet-Cookie: tmp=1; Path=/\r\n") } else { (SHOW, "") };
            let reply = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n{cookie}Content-Length: {}\r\nConnection: close\r\n\r\n{page}",
                page.len()
            );
            let _ = stream.write_all(reply.as_bytes());
        }
    });
    port
}

fn servo_exe() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("EWER_SERVO") {
        return Some(PathBuf::from(path));
    }
    let name = if cfg!(windows) { "ewer-servo.exe" } else { "ewer-servo" };
    let built = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../apps/servo/target/release").join(name);
    built.exists().then_some(built)
}

/// A process that was just killed may take a moment to let go of its profile.
fn launch_when_free(exe: &Path, profile: Option<&Path>) -> Arc<ServoBackend> {
    for _ in 0..40 {
        if let Ok(backend) = ServoBackend::launch(exe, true, profile) {
            return backend;
        }
        thread::sleep(std::time::Duration::from_millis(250));
    }
    ServoBackend::launch(exe, true, profile).expect("launch")
}

/// Open `path` in a fresh ewer-servo run, return what the page shows, and shut down cleanly.
fn visit(exe: &Path, profile: Option<&Path>, port: u16, path: &str) -> String {
    let backend = launch_when_free(exe, profile);
    let engine = Engine::with(Arc::clone(&backend) as _).expect("engine");
    let opened = engine.call("s1", "open_tab", &json!({"url":format!("http://127.0.0.1:{port}{path}")}));
    assert!(opened["isError"].is_null(), "{opened}");
    let shown = opened["content"][0]["text"].as_str().unwrap_or("").to_owned();
    engine.end_session("s1", true);
    engine.shutdown();
    shown
}

#[test]
fn a_login_survives_a_restart() {
    let Some(exe) = servo_exe() else {
        eprintln!("skipped: ewer-servo is not built");
        return;
    };
    let port = serve();
    let profile = std::env::temp_dir().join(format!("ewer-profile-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&profile);

    visit(&exe, Some(&profile), port, "/login");
    let again = visit(&exe, Some(&profile), port, "/");
    assert!(again.contains("sid=abc123") && again.contains("storage=yes"), "kept nothing: {again}");
    assert!(again.contains("tmp=1"), "a cookie without an expiry was dropped: {again}");

    let without = visit(&exe, None, port, "/");
    assert!(without.contains("cookie= ") && without.contains("storage=null"), "a run without a profile remembered: {without}");

    let _ = std::fs::remove_dir_all(&profile);
}

/// A kill or a crash is not a clean shutdown, so the login must already be on disk by then.
#[test]
fn a_login_survives_a_kill() {
    let Some(exe) = servo_exe() else {
        eprintln!("skipped: ewer-servo is not built");
        return;
    };
    let port = serve();
    let profile = std::env::temp_dir().join(format!("ewer-profile-kill-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&profile);

    let backend = ServoBackend::launch(&exe, true, Some(&profile)).expect("launch");
    let engine = Engine::with(Arc::clone(&backend) as _).expect("engine");
    let opened = engine.call("s1", "open_tab", &json!({"url":format!("http://127.0.0.1:{port}/login")}));
    assert!(opened["isError"].is_null(), "{opened}");
    let jar = profile.join("cookie_jar.json");
    let saved = (0..60).any(|_| {
        thread::sleep(std::time::Duration::from_millis(250));
        std::fs::read_to_string(&jar).is_ok_and(|text| text.contains("abc123"))
    });
    assert!(saved, "the login was not written while Servo was running");

    let pid = backend.pid().to_string();
    let killed = std::process::Command::new("taskkill").args(["/F", "/PID", &pid]).output().expect("taskkill");
    assert!(killed.status.success(), "{killed:?}");
    std::mem::forget(engine);

    let again = visit(&exe, Some(&profile), port, "/");
    assert!(again.contains("sid=abc123") && again.contains("storage=yes"), "lost after a kill: {again}");
    let _ = std::fs::remove_dir_all(&profile);
}

/// Two windows writing one profile would overwrite each other's logins, so the second must not start.
#[test]
fn one_process_holds_a_profile() {
    let Some(exe) = servo_exe() else {
        eprintln!("skipped: ewer-servo is not built");
        return;
    };
    let profile = std::env::temp_dir().join(format!("ewer-profile-lock-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&profile);
    let first = ServoBackend::launch(&exe, true, Some(&profile)).expect("the first one starts");
    let second = ServoBackend::launch(&exe, true, Some(&profile));
    assert!(second.is_err(), "a second process took a profile that is in use");
    Backend::shutdown(&*first);
    // Once the first is gone the profile is free again.
    let again = launch_when_free(&exe, Some(&profile));
    Backend::shutdown(&*again);
    let _ = std::fs::remove_dir_all(&profile);
}

/// The profile holds logins, so its files are encrypted for this Windows user where the system
/// allows it (not on every edition or drive).
#[cfg(windows)]
#[test]
fn the_profile_is_encrypted_where_windows_allows() {
    use std::os::windows::fs::MetadataExt;
    let Some(exe) = servo_exe() else {
        eprintln!("skipped: ewer-servo is not built");
        return;
    };
    let port = serve();
    let profile = std::env::temp_dir().join(format!("ewer-profile-enc-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&profile);
    visit(&exe, Some(&profile), port, "/login");
    let encrypted = |p: &Path| std::fs::metadata(p).map(|m| m.file_attributes() & 0x4000 != 0).unwrap_or(false);
    if !encrypted(&profile) {
        eprintln!("skipped: this drive or edition of Windows cannot encrypt folders");
    } else {
        assert!(encrypted(&profile.join("cookie_jar.json")), "the cookie file was written in the clear");
    }
    let _ = std::fs::remove_dir_all(&profile);
}
