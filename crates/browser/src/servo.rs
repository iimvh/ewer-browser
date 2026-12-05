//! Servo through the ewer-servo process: JSON lines on its stdin and stdout. Servo has no DOM or
//! accessibility protocol, so element work runs as script in the page through `servo_dom.js`.

use crate::{
    driver::{Backend, Button, Driver, Mouse, MouseKind, Notice, Signal, Sink, TabInfo},
    keys::Key,
    outline::{self, Layout},
    page::http_url,
    scripts,
    tab::{check, sleep, Res, Tab, COMMAND_LIMIT},
};
use ewer_servo_protocol as protocol;
use protocol::{Envelope, Event, Output, Request, TabId};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    io::{BufRead, BufReader, Write},
    path::Path,
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc, Arc, Mutex, Weak,
    },
    thread,
    time::{Duration, Instant},
};

const STOPPED: &str = "Servo stopped.";
const BUSY: &str = "Servo did not answer. The page may be busy or showing a dialog.";

struct Page {
    driver: Arc<ServoDriver>,
    tab: Weak<Tab>,
}

/// The process and the requests waiting on it. Only the reader thread reads its stdout.
struct Client {
    stdin: Mutex<ChildStdin>,
    child: Mutex<Child>,
    next: AtomicU64,
    waiting: Mutex<HashMap<u64, mpsc::Sender<Res<Value>>>>,
    pages: Mutex<HashMap<TabId, Page>>,
    infos: Mutex<HashMap<TabId, TabInfo>>,
    /// Tabs that finished at least one load. A navigation sent before a new tab's blank page
    /// has loaded is lost.
    loaded: Mutex<HashSet<TabId>>,
    sink: Mutex<Option<Sink>>,
    /// Programs that show the tabs, such as the application window, hear every event.
    watchers: Mutex<Vec<Arc<dyn Fn(&Event) + Send + Sync>>>,
    gone: AtomicBool,
}

impl Client {
    fn request(&self, request: Request, limit: Duration) -> Res<Value> {
        if self.gone.load(Ordering::SeqCst) {
            return Err(STOPPED.into());
        }
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (send, receive) = mpsc::channel();
        self.waiting.lock().unwrap().insert(id, send);
        let line = serde_json::to_string(&Envelope { id, request }).map_err(|e| e.to_string())?;
        let written = {
            let mut stdin = self.stdin.lock().unwrap();
            writeln!(stdin, "{line}").and_then(|_| stdin.flush())
        };
        if written.is_err() {
            self.waiting.lock().unwrap().remove(&id);
            return Err(STOPPED.into());
        }
        let reply = receive.recv_timeout(limit);
        self.waiting.lock().unwrap().remove(&id);
        reply.unwrap_or_else(|_| Err(BUSY.into()))
    }

    fn tell(&self, event: &Event) {
        let watchers = self.watchers.lock().unwrap().clone();
        for watcher in watchers {
            watcher(event);
        }
    }

    fn notify(&self, notice: Notice) {
        if let Some(sink) = self.sink.lock().unwrap().as_ref() {
            sink(notice);
        }
    }

    fn on_line(&self, line: &str) {
        match serde_json::from_str::<Output>(line) {
            Ok(Output::Reply(reply)) => {
                if let Some(waiter) = self.waiting.lock().unwrap().remove(&reply.id) {
                    let _ = waiter.send(reply.into_result());
                }
            }
            Ok(Output::Event(event)) => self.on_event(event),
            Err(_) => {}
        }
    }

    fn on_event(&self, event: Event) {
        self.tell(&event);
        let route = |tab: TabId| {
            let pages = self.pages.lock().unwrap();
            pages.get(&tab).map(|p| (Arc::clone(&p.driver), p.tab.upgrade()))
        };
        let info = |tab: TabId, url: Option<String>, title: Option<String>| {
            let mut infos = self.infos.lock().unwrap();
            let entry = infos.entry(tab).or_insert_with(|| TabInfo { title: String::new(), url: String::new() });
            if let Some(url) = url {
                entry.url = url;
            }
            if let Some(title) = title {
                entry.title = title;
            }
        };
        match event {
            Event::Ready { .. } => {}
            Event::Opened { tab, opener, url } => {
                info(tab, Some(url.clone()), None);
                if let Some(opener) = opener {
                    self.notify(Notice::Created { id: tab.to_string(), opener: opener.to_string(), url });
                }
            }
            Event::Closed { tab } | Event::Crashed { tab, .. } => {
                self.infos.lock().unwrap().remove(&tab);
                self.loaded.lock().unwrap().remove(&tab);
                let page = self.pages.lock().unwrap().remove(&tab);
                if let Some(tab) = page.and_then(|p| p.tab.upgrade()) {
                    tab.abort();
                }
                self.notify(Notice::Gone(tab.to_string()));
            }
            Event::LoadStarted { tab: id } => {
                if let Some((driver, tab)) = route(id) {
                    if let Some(tab) = &tab {
                        tab.signal(Signal::Loading);
                    }
                    driver.recheck(tab);
                }
            }
            Event::UrlChanged { tab: id, url } => {
                info(id, Some(url), None);
                if let Some((driver, tab)) = route(id) {
                    driver.recheck(tab);
                }
            }
            Event::LoadComplete { tab: id, url, title } => {
                info(id, Some(url), Some(title));
                self.loaded.lock().unwrap().insert(id);
                if let Some((driver, tab)) = route(id) {
                    if let Some(tab) = &tab {
                        tab.signal(Signal::Stopped);
                    }
                    driver.recheck(tab);
                }
            }
            Event::TitleChanged { tab, title } => info(tab, None, Some(title)),
            Event::Dialog { tab, kind, message } => {
                if let Some((_, Some(tab))) = route(tab) {
                    let kind = serde_json::to_value(kind).unwrap_or_default();
                    tab.signal(Signal::DialogOpened(json!({"type":kind,"message":message})));
                }
            }
            Event::DialogClosed { tab } => {
                if let Some((_, Some(tab))) = route(tab) {
                    tab.signal(Signal::DialogClosed);
                }
            }
        }
    }

    /// The process ended: every waiting request and every tab learns it.
    fn stopped(&self) {
        self.gone.store(true, Ordering::SeqCst);
        for (_, waiter) in self.waiting.lock().unwrap().drain() {
            let _ = waiter.send(Err(STOPPED.into()));
        }
        let pages: Vec<(TabId, Page)> = self.pages.lock().unwrap().drain().collect();
        for (id, page) in pages {
            if let Some(tab) = page.tab.upgrade() {
                tab.abort();
            }
            self.notify(Notice::Gone(id.to_string()));
        }
    }
}

pub struct ServoBackend {
    client: Arc<Client>,
}

impl ServoBackend {
    /// Start ewer-servo at `exe` and wait until it is ready. With a `profile` folder, logins and
    /// site data are kept there between runs; without one nothing is kept.
    pub fn launch(exe: &Path, headless: bool, profile: Option<&Path>) -> Res<Arc<ServoBackend>> {
        Self::start(exe, headless, profile, None)
    }

    /// Like `launch`, but the window is a child of the window `parent` (a Windows window handle)
    /// and stays hidden until a `Place` command says where it goes.
    pub fn embed(exe: &Path, parent: isize, profile: Option<&Path>) -> Res<Arc<ServoBackend>> {
        Self::start(exe, false, profile, Some(parent))
    }

    /// Hear every event ewer-servo sends, and the opening and closing of tabs the tools make.
    pub fn watch(&self, watcher: impl Fn(&Event) + Send + Sync + 'static) {
        self.client.watchers.lock().unwrap().push(Arc::new(watcher));
    }

    /// Send a request that the tools do not need, such as moving the window or going back.
    pub fn command(&self, request: Request) -> Res<Value> {
        let closing = if let Request::Close { tab } = &request { Some(*tab) } else { None };
        let opening = matches!(request, Request::Open { .. });
        let reply = self.client.request(request, COMMAND_LIMIT)?;
        if opening {
            if let Some(tab) = reply["tab"].as_u64().and_then(|t| TabId::try_from(t).ok()) {
                self.client.tell(&Event::Opened { tab, opener: None, url: String::new() });
                // An address sent before the first page has loaded would be lost, so wait for it.
                let deadline = Instant::now() + Duration::from_secs(5);
                while !self.client.loaded.lock().unwrap().contains(&tab) && Instant::now() < deadline {
                    sleep(5);
                }
            }
        }
        if let Some(tab) = closing {
            self.client.infos.lock().unwrap().remove(&tab);
            self.client.pages.lock().unwrap().remove(&tab);
            self.client.tell(&Event::Closed { tab });
        }
        Ok(reply)
    }

    fn start(exe: &Path, headless: bool, profile: Option<&Path>, parent: Option<isize>) -> Res<Arc<ServoBackend>> {
        let mut command = Command::new(exe);
        if headless {
            command.arg("--headless");
        }
        if let Some(profile) = profile {
            command.arg("--profile").arg(profile);
        }
        if let Some(parent) = parent {
            command.arg("--parent").arg(parent.to_string());
        }
        // Servo is a console program. Started from a window program it would open a terminal.
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Could not start Servo at {}: {e}", exe.display()))?;
        let stdin = child.stdin.take().ok_or("Servo has no input")?;
        let stdout = child.stdout.take().ok_or("Servo has no output")?;
        let client = Arc::new(Client {
            stdin: Mutex::new(stdin),
            child: Mutex::new(child),
            next: AtomicU64::new(1),
            waiting: Mutex::default(),
            pages: Mutex::default(),
            infos: Mutex::default(),
            loaded: Mutex::default(),
            sink: Mutex::default(),
            watchers: Mutex::default(),
            gone: AtomicBool::new(false),
        });
        let (ready, started) = mpsc::channel();
        let weak = Arc::downgrade(&client);
        thread::spawn(move || {
            let mut ready = Some(ready);
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                let Some(client) = weak.upgrade() else { return };
                if line.contains("\"event\":\"ready\"") {
                    if let Some(ready) = ready.take() {
                        let _ = ready.send(());
                    }
                }
                client.on_line(&line);
            }
            if let Some(client) = weak.upgrade() {
                client.stopped();
            }
        });
        if started.recv_timeout(Duration::from_secs(20)).is_err() {
            let _ = client.child.lock().unwrap().kill();
            return Err("Servo did not start.".into());
        }
        Ok(Arc::new(ServoBackend { client }))
    }

    /// The process id of ewer-servo.
    pub fn pid(&self) -> u32 {
        self.client.child.lock().unwrap().id()
    }

    fn control(&self, id: TabId) -> Arc<Tab> {
        let aborted = Arc::new(AtomicBool::new(false));
        let driver = Arc::new(ServoDriver {
            client: Arc::clone(&self.client),
            id,
            aborted: Arc::clone(&aborted),
            commits: AtomicU64::new(0),
            document: Mutex::default(),
        });
        // Know the blank page's document, so the first navigation is told apart from it.
        let _ = driver.same_document();
        let tab = Tab::new(&id.to_string(), Arc::clone(&driver) as Arc<dyn Driver>, aborted);
        self.client.pages.lock().unwrap().insert(id, Page { driver, tab: Arc::downgrade(&tab) });
        tab
    }
}

fn tab_id(id: &str) -> Res<TabId> {
    id.parse().map_err(|_| format!("Unknown tab {id}."))
}

impl Backend for ServoBackend {
    fn listen(self: Arc<Self>, sink: Sink) -> Res<()> {
        *self.client.sink.lock().unwrap() = Some(sink);
        Ok(())
    }

    fn open(&self) -> Res<Arc<Tab>> {
        let reply = self.client.request(Request::Open { url: None }, COMMAND_LIMIT)?;
        let id = reply["tab"].as_u64().and_then(|t| TabId::try_from(t).ok()).ok_or("Servo did not create a tab")?;
        self.client.tell(&Event::Opened { tab: id, opener: None, url: String::new() });
        let deadline = Instant::now() + Duration::from_secs(5);
        while !self.client.loaded.lock().unwrap().contains(&id) {
            if Instant::now() > deadline {
                self.discard_id(id);
                return Err("Servo did not open the tab in time.".into());
            }
            sleep(5);
        }
        Ok(self.control(id))
    }

    fn adopt(&self, id: &str) -> Res<Arc<Tab>> {
        Ok(self.control(tab_id(id)?))
    }

    fn describe(&self) -> Res<HashMap<String, TabInfo>> {
        let infos = self.client.infos.lock().unwrap();
        Ok(infos.iter().map(|(id, i)| (id.to_string(), TabInfo { title: i.title.clone(), url: i.url.clone() })).collect())
    }

    fn request_close(&self, tab: &Tab) {
        if let Ok(id) = tab_id(&tab.id) {
            self.discard_id(id);
        }
    }

    fn alive(&self, id: &str) -> bool {
        tab_id(id).is_ok_and(|tab| self.client.request(Request::State { tab }, Duration::from_secs(5)).is_ok())
    }

    fn release(&self, tab: &Tab, close: bool) {
        let Ok(id) = tab_id(&tab.id) else { return };
        self.client.pages.lock().unwrap().remove(&id);
        if close {
            self.discard_id(id);
        }
    }

    fn discard(&self, id: &str) {
        if let Ok(id) = tab_id(id) {
            self.discard_id(id);
        }
    }

    fn shutdown(&self) {
        let _ = self.client.request(Request::Shutdown, Duration::from_secs(5));
        let mut child = self.client.child.lock().unwrap();
        let deadline = Instant::now() + Duration::from_secs(3);
        while Instant::now() < deadline {
            if matches!(child.try_wait(), Ok(Some(_))) {
                return;
            }
            sleep(50);
        }
        let _ = child.kill();
    }
}

impl ServoBackend {
    fn discard_id(&self, tab: TabId) {
        if self.client.request(Request::Close { tab }, Duration::from_secs(5)).is_ok() {
            self.client.infos.lock().unwrap().remove(&tab);
            self.client.pages.lock().unwrap().remove(&tab);
            self.client.tell(&Event::Closed { tab });
        }
    }
}

pub struct ServoDriver {
    client: Arc<Client>,
    id: TabId,
    aborted: Arc<AtomicBool>,
    /// Counts committed documents, so a navigation can wait for its own.
    commits: AtomicU64,
    /// The token of the document the tab was last seen holding.
    document: Mutex<String>,
}

/// A token each document gets on first sight. A page restored from the back-forward cache keeps
/// its own, and `pushState` keeps the current one, as Chrome counts documents.
const DOCUMENT_TOKEN: &str = "globalThis.__ewerDocument || (globalThis.__ewerDocument = performance.timeOrigin + ':' + Math.random())";

/// Wraps a call so that its result, a thrown error or a promise comes back as JSON text: Servo
/// returns plain values only and does not wait for promises.
fn wrapped(call: &str) -> String {
    format!(
        "(() => {{ try {{ const r = {call}; \
         if (r && typeof r.then === 'function') {{ \
           const s = globalThis.__ewerAsync || (globalThis.__ewerAsync = {{n: 0}}); const k = ++s.n; s[k] = null; \
           r.then(v => {{ s[k] = {{v: v === undefined ? null : v}}; }}, e => {{ s[k] = {{e: String(e && e.message || e)}}; }}); \
           return JSON.stringify({{wait: k}}); }} \
         return JSON.stringify({{v: r === undefined ? null : r}}); \
         }} catch (e) {{ return JSON.stringify({{e: String(e && e.message || e)}}); }} }})()"
    )
}

fn arguments(args: &[Value]) -> String {
    args.iter().map(Value::to_string).collect::<Vec<_>>().join(",")
}

impl ServoDriver {
    fn request(&self, request: Request) -> Res<Value> {
        check(&self.aborted)?;
        self.client.request(request, COMMAND_LIMIT)
    }

    /// Whether the tab still holds the document last seen, recording the new one if not. Servo
    /// reports loads, URL changes and history steps in no fixed order, so the page itself says.
    fn same_document(&self) -> Res<bool> {
        let mut document = self.document.lock().unwrap();
        let script = DOCUMENT_TOKEN.to_owned();
        let token = self.client.request(Request::Evaluate { tab: self.id, script }, Duration::from_secs(3))?;
        let token = token.as_str().unwrap_or("").to_owned();
        if token.is_empty() || *document == token {
            return Ok(true);
        }
        *document = token;
        Ok(false)
    }

    /// Look again, off the reader thread, after something that may have replaced the document.
    fn recheck(self: Arc<Self>, tab: Option<Arc<Tab>>) {
        thread::spawn(move || {
            if self.same_document() == Ok(false) {
                self.commits.fetch_add(1, Ordering::SeqCst);
                if let Some(tab) = tab {
                    tab.signal(Signal::Committed);
                }
            }
        });
    }

    fn run(&self, script: String) -> Res<Value> {
        let reply = self.request(Request::Evaluate { tab: self.id, script })?;
        let outcome: Value = serde_json::from_str(reply.as_str().unwrap_or("null")).unwrap_or(Value::Null);
        if let Some(error) = outcome["e"].as_str() {
            return Err(error.to_owned());
        }
        let Some(key) = outcome["wait"].as_u64() else { return Ok(outcome["v"].clone()) };
        let deadline = Instant::now() + COMMAND_LIMIT;
        // Most promises the tools wait on settle within a few ms, so ask at once and back off.
        let mut pause = 1;
        let poll = format!("(() => {{ const s = globalThis.__ewerAsync, r = s && s[{key}]; if (r) delete s[{key}]; return JSON.stringify(r === undefined ? {{e: 'The page was replaced.'}} : r); }})()");
        while Instant::now() < deadline {
            let reply = self.request(Request::Evaluate { tab: self.id, script: poll.clone() })?;
            let outcome: Value = serde_json::from_str(reply.as_str().unwrap_or("null")).unwrap_or(Value::Null);
            if let Some(error) = outcome["e"].as_str() {
                return Err(error.to_owned());
            }
            if !outcome.is_null() {
                return Ok(outcome["v"].clone());
            }
            sleep(pause);
            pause = (pause * 2).min(15);
        }
        Err(BUSY.into())
    }

    /// `call` run after `servo_dom.js` has made sure `__ewer` belongs to this document.
    fn with_dom(&self, call: &str) -> Res<Value> {
        // The work counter goes in with the first read of the page, before any action on it.
        self.run(format!("{}\n{}\n{}", scripts::PAGE_WORK, scripts::SERVO_DOM, wrapped(call)))
    }

    fn node_call(&self, node: &str, function: &str, args: &[Value]) -> Res<Value> {
        let node: i64 = node.parse().map_err(|_| "No such element.".to_owned())?;
        self.with_dom(&format!(
            "(() => {{ const el = __ewer.node({node}); if (!el) throw Error('The element is no longer on the page.'); return ({function}).apply(el, [{}]); }})()",
            arguments(args)
        ))
    }

    fn state(&self) -> Res<Value> {
        self.request(Request::State { tab: self.id })
    }
}

fn modifiers(bits: u32) -> protocol::Modifiers {
    protocol::Modifiers { alt: bits & 1 != 0, ctrl: bits & 2 != 0, meta: bits & 4 != 0, shift: bits & 8 != 0 }
}

impl Driver for ServoDriver {
    fn evaluate(&self, function: &str, args: &[Value]) -> Res<Value> {
        self.run(wrapped(&format!("({function})({})", arguments(args))))
    }

    fn decorate(&self, expression: &str) {
        if check(&self.aborted).is_ok() {
            let script = format!("(() => {{ {expression}; return null; }})()");
            let _ = self.client.request(Request::Evaluate { tab: self.id, script }, Duration::from_secs(1));
        }
    }

    fn wait_idle(&self, elapsed: Duration, limit: Duration) -> Res<bool> {
        let call = format!(
            "(() => {{ {}\n return globalThis.__ewerWork.wait({},{}); }})()",
            scripts::PAGE_WORK,
            elapsed.as_millis(),
            limit.as_millis()
        );
        Ok(self.run(wrapped(&call))?["idle"] == true)
    }

    fn resolve(&self, node: i64) -> Res<String> {
        let found = self.with_dom(&format!("__ewer.node({node}) !== null"))?;
        if found == true {
            Ok(node.to_string())
        } else {
            Err("No such element.".into())
        }
    }

    fn call_on(&self, handle: &str, function: &str, args: &[Value]) -> Res<Value> {
        self.node_call(handle, function, args)
    }

    fn release(&self, _handle: &str) {}

    fn scroll_into_view(&self, node: i64) -> Res<()> {
        const IF_NEEDED: &str = "function () { const r = this.getBoundingClientRect(); \
            if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) \
            this.scrollIntoView({block: 'center', inline: 'center', behavior: 'instant'}); }";
        self.node_call(&node.to_string(), IF_NEEDED, &[]).map(|_| ())
    }

    fn focus(&self, node: i64) -> Res<()> {
        self.node_call(&node.to_string(), "function () { this.focus(); }", &[]).map(|_| ())
    }

    fn mouse(&self, event: &Mouse) -> Res<()> {
        let action = match event.kind {
            MouseKind::Move => protocol::MouseAction::Move,
            MouseKind::Press => protocol::MouseAction::Down,
            MouseKind::Release => protocol::MouseAction::Up,
        };
        let button = match event.button {
            Button::Left => protocol::Button::Left,
            Button::Right => protocol::Button::Right,
        };
        self.request(Request::Mouse {
            tab: self.id,
            action,
            x: event.x,
            y: event.y,
            button,
            modifiers: modifiers(event.modifiers),
        })
        .map(|_| ())
    }

    fn key(&self, key: &Key) -> Res<()> {
        self.request(Request::Key { tab: self.id, key: key.key.clone(), modifiers: modifiers(key.modifiers) }).map(|_| ())
    }

    fn insert_text(&self, text: &str) -> Res<()> {
        self.request(Request::InsertText { tab: self.id, text: text.to_owned() }).map(|_| ())
    }

    fn page_model(&self) -> Res<(Vec<Value>, Layout)> {
        let text = self.with_dom("__ewer.tree()")?;
        let report: Value = serde_json::from_str(text.as_str().unwrap_or("")).map_err(|_| "Reading the page failed.".to_owned())?;
        Ok(outline::from_page(&report))
    }

    fn committed(&self) -> Res<()> {
        let deadline = Instant::now() + Duration::from_secs(15);
        while Instant::now() < deadline {
            let state = self.state()?;
            let url = state["url"].as_str().unwrap_or("");
            if !url.is_empty() && url != "about:blank" {
                http_url(url)?;
                return Ok(());
            }
            sleep(60);
        }
        Err("Timed out waiting for the page to commit. Inspect the tab, then retry.".into())
    }

    fn navigate(&self, url: &str) -> Res<()> {
        let before = self.commits.load(Ordering::SeqCst);
        self.request(Request::Navigate { tab: self.id, url: http_url(url)? })?;
        let deadline = Instant::now() + Duration::from_secs(15);
        while self.commits.load(Ordering::SeqCst) == before {
            check(&self.aborted)?;
            if Instant::now() > deadline {
                return Err("The website did not respond in time.".into());
            }
            sleep(20);
        }
        self.committed()
    }

    fn history(&self, direction: &str) -> Res<()> {
        let back = direction == "back";
        let state = self.state()?;
        if state[if back { "back" } else { "forward" }] != true {
            return Err(format!("No page to go {direction} to."));
        }
        let before = self.commits.load(Ordering::SeqCst);
        self.request(Request::History { tab: self.id, delta: if back { -1 } else { 1 } })?;
        let deadline = Instant::now() + Duration::from_secs(15);
        while self.commits.load(Ordering::SeqCst) == before {
            check(&self.aborted)?;
            if Instant::now() > deadline {
                return Err("The website did not respond in time.".into());
            }
            sleep(20);
        }
        // A new tab starts on a blank page, which Servo keeps in its history. It is not worth
        // going back to, so step forward again.
        if back && self.state()?["url"] == "about:blank" {
            let _ = self.request(Request::History { tab: self.id, delta: 1 });
            return Err("No page to go back to.".into());
        }
        Ok(())
    }

    fn screenshot(&self) -> Res<String> {
        let reply = self.request(Request::Screenshot { tab: self.id })?;
        Ok(reply["jpeg"].as_str().unwrap_or("").to_owned())
    }

    fn upload(&self, _path: &str, _open: &mut dyn FnMut() -> Res<()>) -> Res<Instant> {
        Err("Servo cannot attach files yet. Use a Chrome tab for uploads.".into())
    }

    fn answer_dialog(&self, accept: bool) {
        let (client, tab) = (Arc::clone(&self.client), self.id);
        thread::spawn(move || {
            let _ = client.request(Request::Dialog { tab, accept, text: None }, Duration::from_secs(5));
        });
    }
}
