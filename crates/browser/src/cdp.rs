//! Chrome through the DevTools protocol: one session per tab, and the browser's target events.

use crate::{
    driver::{Backend, Button, Driver, Mouse, MouseKind, Notice, Signal, Sink, TabInfo},
    keys::Key,
    outline::{clean, Layout},
    page::http_url,
    scripts,
    tab::{check, sleep, Res, Tab, COMMAND_LIMIT, TOO_LARGE},
};
use ewer_cdp::{Browser, Event};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{atomic::AtomicBool, Arc, Mutex, Weak},
    thread,
    time::{Duration, Instant},
};

const LIMIT: Duration = Duration::from_secs(15);

type Route = (Arc<CdpDriver>, Weak<Tab>);

pub struct CdpBackend {
    cdp: Arc<Browser>,
    /// Tabs under control by session id, for routing their events.
    routes: Mutex<HashMap<String, Route>>,
}

impl CdpBackend {
    pub fn new(cdp: Arc<Browser>) -> Arc<CdpBackend> {
        Arc::new(CdpBackend { cdp, routes: Mutex::default() })
    }

    pub fn browser(&self) -> &Arc<Browser> {
        &self.cdp
    }

    /// Attach to `target` and switch on the domains the waiting rules rely on.
    fn attach(&self, target: &str) -> Res<Arc<Tab>> {
        let session = self.cdp.attach(target)?;
        let aborted = Arc::new(AtomicBool::new(false));
        let driver = Arc::new(CdpDriver {
            cdp: Arc::clone(&self.cdp),
            session,
            aborted: Arc::clone(&aborted),
            frames: Mutex::default(),
        });
        let setup = || -> Res<()> {
            driver.command("Emulation.setFocusEmulationEnabled", json!({"enabled":true}))?;
            driver.command("Page.enable", json!({}))?;
            driver.command("Network.enable", json!({"maxPostDataSize":0}))?;
            // Before the page's own scripts, so timers they keep a reference to are wrapped too.
            driver.command("Page.addScriptToEvaluateOnNewDocument", json!({"source":scripts::PAGE_WORK}))?;
            let tree = driver.command("Page.getFrameTree", json!({}))?;
            driver.frames.lock().unwrap().main = tree["frameTree"]["frame"]["id"].as_str().unwrap_or("").to_owned();
            Ok(())
        };
        setup().inspect_err(|_| {
            let _ = self.cdp.call("", "Target.detachFromTarget", json!({"sessionId":driver.session}), Duration::from_secs(2));
        })?;
        let tab = Tab::new(target, Arc::clone(&driver) as Arc<dyn Driver>, aborted);
        self.routes.lock().unwrap().insert(driver.session.clone(), (driver, Arc::downgrade(&tab)));
        Ok(tab)
    }

    fn on_event(&self, event: &Event, sink: &Sink) {
        if !event.session.is_empty() {
            let route = self.routes.lock().unwrap().get(&event.session).cloned();
            if let Some((driver, tab)) = route {
                if let Some(tab) = tab.upgrade() {
                    for signal in driver.translate(event) {
                        tab.signal(signal);
                    }
                }
            }
            return;
        }
        let info = &event.params["targetInfo"];
        match event.method.as_str() {
            "Target.targetDestroyed" => {
                let id = event.params["targetId"].as_str().unwrap_or("");
                self.routes.lock().unwrap().retain(|_, (_, tab)| tab.upgrade().is_some_and(|t| t.id != id));
                sink(Notice::Gone(id.to_owned()));
            }
            "Target.targetCreated" if info["type"] == "page" => {
                let (Some(id), Some(opener)) = (info["targetId"].as_str(), info["openerId"].as_str()) else { return };
                let url = info["url"].as_str().unwrap_or("").to_owned();
                sink(Notice::Created { id: id.to_owned(), opener: opener.to_owned(), url });
            }
            _ => {}
        }
    }

    fn session_of(&self, tab: &Tab) -> Option<String> {
        let routes = self.routes.lock().unwrap();
        routes.iter().find(|(_, (_, t))| t.upgrade().is_some_and(|t| t.id == tab.id)).map(|(s, _)| s.clone())
    }
}

impl Backend for CdpBackend {
    fn listen(self: Arc<Self>, sink: Sink) -> Res<()> {
        let events = self.cdp.events();
        self.cdp.call("", "Target.setDiscoverTargets", json!({"discover":true}), LIMIT)?;
        let weak = Arc::downgrade(&self);
        thread::spawn(move || {
            for event in events {
                let Some(backend) = weak.upgrade() else { break };
                backend.on_event(&event, &sink);
            }
        });
        Ok(())
    }

    fn open(&self) -> Res<Arc<Tab>> {
        // In a window of the person's own, the tab opens behind the one they are using. Headless
        // Chrome draws only the front tab of a window and gives a hidden one no frames, so a
        // screenshot of it stalls or fails. With no person to disturb, each tab gets its own window.
        let placement = if self.cdp.headless() { json!({"newWindow":true}) } else { json!({"background":true}) };
        let mut target = json!({"url":"about:blank"});
        target.as_object_mut().unwrap().extend(placement.as_object().unwrap().clone());
        let created = self.cdp.call("", "Target.createTarget", target, LIMIT)?;
        let target = created["targetId"].as_str().ok_or("Chrome did not create a tab")?.to_owned();
        self.attach(&target).inspect_err(|_| self.discard(&target))
    }

    fn adopt(&self, id: &str) -> Res<Arc<Tab>> {
        self.attach(id)
    }

    fn describe(&self) -> Res<HashMap<String, TabInfo>> {
        let targets = self.cdp.call("", "Target.getTargets", json!({}), LIMIT)?;
        let infos = targets["targetInfos"].as_array().cloned().unwrap_or_default();
        Ok(infos
            .iter()
            .filter_map(|i| {
                let info = TabInfo {
                    title: i["title"].as_str().unwrap_or("").to_owned(),
                    url: i["url"].as_str().unwrap_or("").to_owned(),
                };
                Some((i["targetId"].as_str()?.to_owned(), info))
            })
            .collect())
    }

    fn request_close(&self, tab: &Tab) {
        if let Some(session) = self.session_of(tab) {
            let _ = self.cdp.call(&session, "Page.close", json!({}), Duration::from_secs(5));
        }
    }

    fn alive(&self, id: &str) -> bool {
        self.cdp
            .call("", "Target.getTargets", json!({}), LIMIT)
            .map(|t| t["targetInfos"].as_array().is_some_and(|a| a.iter().any(|i| i["targetId"] == id)))
            .unwrap_or(false)
    }

    fn release(&self, tab: &Tab, close: bool) {
        if let Some(session) = self.session_of(tab) {
            self.routes.lock().unwrap().remove(&session);
            let _ = self.cdp.call("", "Target.detachFromTarget", json!({"sessionId":session}), Duration::from_secs(2));
        }
        if close {
            self.discard(&tab.id);
        }
    }

    fn discard(&self, id: &str) {
        let _ = self.cdp.call("", "Target.closeTarget", json!({"targetId":id}), Duration::from_secs(3));
    }

    fn shutdown(&self) {
        self.cdp.close();
    }
}

#[derive(Default)]
struct Frames {
    main: String,
    /// Execution context of the isolated world for the current document.
    world: Option<i64>,
    /// Counts committed documents, so a world made for an old one is not kept.
    generation: u64,
}

pub struct CdpDriver {
    cdp: Arc<Browser>,
    session: String,
    aborted: Arc<AtomicBool>,
    frames: Mutex<Frames>,
}

impl CdpDriver {
    fn command(&self, method: &str, params: Value) -> Res<Value> {
        check(&self.aborted)?;
        self.cdp.call(&self.session, method, params, COMMAND_LIMIT).map_err(|e| {
            if !e.ends_with("timed out") {
                return e;
            }
            match method {
                "Accessibility.getFullAXTree" | "DOMSnapshot.captureSnapshot" => TOO_LARGE.to_owned(),
                "Page.navigate" => "The website did not respond in time.".to_owned(),
                _ => "Chrome did not answer. The page may be busy or showing a dialog.".to_owned(),
            }
        })
    }

    /// What a protocol event for this tab means to the waiting rules.
    fn translate(&self, event: &Event) -> Vec<Signal> {
        let params = &event.params;
        let mut frames = self.frames.lock().unwrap();
        let main = params["frameId"].as_str() == Some(frames.main.as_str());
        let id = || params["requestId"].as_str().unwrap_or("").to_owned();
        let signal = match event.method.as_str() {
            "Page.javascriptDialogOpening" => Signal::DialogOpened(params.clone()),
            "Page.javascriptDialogClosed" => Signal::DialogClosed,
            "Page.frameRequestedNavigation" if main && params["disposition"] == "currentTab" => Signal::Loading,
            "Page.frameStartedLoading" if main => Signal::Loading,
            "Page.frameStoppedLoading" if main => Signal::Stopped,
            "Page.frameNavigated" if params["frame"]["parentId"].is_null() => {
                frames.main = params["frame"]["id"].as_str().unwrap_or("").to_owned();
                frames.world = None;
                frames.generation += 1;
                Signal::Committed
            }
            "Network.requestWillBeSent" if matches!(params["type"].as_str(), Some("XHR" | "Fetch" | "Document")) => {
                Signal::RequestStarted(id())
            }
            "Network.responseReceived" | "Network.dataReceived" => Signal::RequestHeard(id()),
            "Network.loadingFinished" | "Network.loadingFailed" => Signal::RequestDone(id()),
            _ => return Vec::new(),
        };
        vec![signal]
    }

    /// Run `expression` in the tab's isolated world.
    fn eval_in(&self, context: i64, expression: &str) -> Res<Value> {
        let reply = self.command(
            "Runtime.evaluate",
            json!({"contextId":context,"expression":expression,"returnByValue":true,"awaitPromise":true}),
        )?;
        unpack(&reply)
    }

    /// One isolated world per document: the overlay and mutation observer live in it, and
    /// page scripts cannot see or tamper with it.
    fn world(&self) -> Res<i64> {
        let version = {
            let frames = self.frames.lock().unwrap();
            if let Some(world) = frames.world {
                return Ok(world);
            }
            frames.generation
        };
        let tree = self.command("Page.getFrameTree", json!({}))?;
        let created = self.command(
            "Page.createIsolatedWorld",
            json!({"frameId":tree["frameTree"]["frame"]["id"],"worldName":"Ewer Browser"}),
        )?;
        let context = created["executionContextId"].as_i64().ok_or("Chrome returned no execution context")?;
        let mut frames = self.frames.lock().unwrap();
        if frames.generation == version {
            frames.world = Some(context);
        }
        Ok(context)
    }

    /// The frame once it holds a committed page, optionally the one made by navigation `loader`.
    fn current_frame(&self, loader: Option<&str>) -> Res<Value> {
        let deadline = Instant::now() + Duration::from_secs(15);
        while Instant::now() < deadline {
            let frame = self.command("Page.getFrameTree", json!({}))?["frameTree"]["frame"].clone();
            if frame["unreachableUrl"].is_string() {
                return Err("Chrome could not load the page.".into());
            }
            let url = frame["url"].as_str().unwrap_or("");
            if !url.is_empty()
                && url != ":"
                && url != "about:blank"
                && loader.is_none_or(|l| frame["loaderId"].as_str() == Some(l))
            {
                http_url(url)?;
                return Ok(frame);
            }
            sleep(60);
        }
        Err("Timed out waiting for the page to commit. Inspect the tab, then retry.".into())
    }

    /// Elements that answer to clicks through listeners, keyed by backend node id with their gestures.
    /// Any failure leaves the outline without them rather than without a page.
    fn listener_targets(&self) -> HashMap<i64, String> {
        let mut found = HashMap::new();
        let Ok(reply) = self.command(
            "Runtime.evaluate",
            json!({"expression":scripts::LISTENERS,"includeCommandLineAPI":true,"returnByValue":false,"silent":true}),
        ) else {
            return found;
        };
        let Some(array) = reply["result"]["objectId"].as_str() else { return found };
        let kinds = self
            .command(
                "Runtime.callFunctionOn",
                json!({"objectId":array,"functionDeclaration":"function(){return JSON.stringify(this.kinds||[])}","returnByValue":true}),
            )
            .ok()
            .and_then(|r| r["result"]["value"].as_str().and_then(|s| serde_json::from_str::<Vec<String>>(s).ok()))
            .unwrap_or_default();
        if let Ok(properties) = self.command("Runtime.getProperties", json!({"objectId":array,"ownProperties":true})) {
            for property in properties["result"].as_array().into_iter().flatten() {
                let Some(index) = property["name"].as_str().and_then(|n| n.parse::<usize>().ok()) else { continue };
                let Some(object) = property["value"]["objectId"].as_str() else { continue };
                if let Ok(described) = self.command("DOM.describeNode", json!({"objectId":object})) {
                    if let (Some(id), Some(kind)) = (described["node"]["backendNodeId"].as_i64(), kinds.get(index)) {
                        found.insert(id, kind.clone());
                    }
                }
            }
        }
        let _ = self.command("Runtime.releaseObject", json!({"objectId":array}));
        found
    }

    /// One DOM snapshot per outline build: element tops for the budget, and pointer roots
    /// (cursor:pointer under a parent without it) mapped to a label.
    fn page_layout(&self) -> Res<Layout> {
        let snap = self.command(
            "DOMSnapshot.captureSnapshot",
            json!({"computedStyles":["cursor","background-color"]}),
        )?;
        let strings: Vec<&str> = snap["strings"].as_array().map(|a| a.iter().map(|s| s.as_str().unwrap_or("")).collect()).unwrap_or_default();
        let text = |i: &Value| i.as_i64().filter(|i| *i >= 0).and_then(|i| strings.get(i as usize).copied()).unwrap_or("");
        let doc = &snap["documents"][0];
        let (nodes, layout) = (&doc["nodes"], &doc["layout"]);
        let ints = |v: &Value| -> Vec<i64> { v.as_array().map(|a| a.iter().map(|x| x.as_i64().unwrap_or(-1)).collect()).unwrap_or_default() };
        let (backend, kinds, parents) = (ints(&nodes["backendNodeId"]), ints(&nodes["nodeType"]), ints(&nodes["parentIndex"]));
        let mut out = Layout { gestures: self.listener_targets(), ..Layout::default() };
        let mut boxed: HashMap<usize, usize> = HashMap::new();
        for (i, node) in ints(&layout["nodeIndex"]).iter().enumerate() {
            let b = &layout["bounds"][i];
            if b[3].as_f64().unwrap_or(0.0) > 0.0 || b[2].as_f64().unwrap_or(0.0) > 0.0 {
                if let (Some(id), Some(top)) = (backend.get(*node as usize), b[1].as_f64()) {
                    out.top.insert(*id, top);
                }
            }
            boxed.insert(*node as usize, i);
        }
        let style = |node: usize, k: usize| boxed.get(&node).map(|i| text(&layout["styles"][*i][k])).unwrap_or("");
        let pointer = |node: i64| node >= 0 && style(node as usize, 0) == "pointer";
        let listens = |node: usize| backend.get(node).is_some_and(|b| out.gestures.contains_key(b));
        // Nodes come in document order, so a parent's owning root is known before its children.
        let mut owner: Vec<Option<usize>> = vec![None; parents.len()];
        let mut contents: HashMap<usize, String> = HashMap::new();
        let mut order: Vec<usize> = Vec::new();
        for (node, &parent) in parents.iter().enumerate() {
            if kinds[node] == 1 && ((pointer(node as i64) && !pointer(parent)) || listens(node)) {
                owner[node] = Some(node);
                contents.insert(node, String::new());
                order.push(node);
            } else {
                owner[node] = usize::try_from(parent).ok().and_then(|p| owner[p]);
            }
            if kinds[node] == 3 && boxed.contains_key(&node) {
                if let Some(root) = owner[node].filter(|r| contents.contains_key(r)) {
                    let piece = text(&nodes["nodeValue"][node]);
                    let entry = contents.get_mut(&root).unwrap();
                    entry.push(' ');
                    entry.push_str(piece);
                }
            }
        }
        for node in order {
            let attrs = nodes["attributes"][node].as_array().cloned().unwrap_or_default();
            let attr = |name: &str| -> String {
                attrs.chunks(2).find(|c| text(&c[0]) == name).map(|c| clean(text(c.get(1).unwrap_or(&Value::Null)), 160)).unwrap_or_default()
            };
            let colour = parse_colour(style(node, 1));
            let label = ["aria-label", "title", "data-tooltip", "alt"]
                .iter()
                .map(|n| attr(n))
                .find(|s| !s.is_empty())
                .unwrap_or_else(|| {
                    let content = clean(&contents[&node], 160);
                    if !content.is_empty() {
                        content
                    } else if let Some(near) = nearby_text(node, &parents, &kinds, &boxed, &nodes["nodeValue"], &strings) {
                        near
                    } else {
                        colour
                    }
                });
            out.pointers.insert(backend[node], label);
        }
        Ok(out)
    }
}

impl Driver for CdpDriver {
    fn evaluate(&self, function: &str, args: &[Value]) -> Res<Value> {
        let arguments: Vec<String> = args.iter().map(Value::to_string).collect();
        let expression = format!("({function})({})", arguments.join(","));
        for attempt in 0.. {
            let context = self.world()?;
            match self.eval_in(context, &expression) {
                Ok(value) => return Ok(value),
                // The document was replaced since the world was created.
                Err(e) if attempt < 3 && e.to_lowercase().contains("context") => {
                    let mut frames = self.frames.lock().unwrap();
                    if frames.world == Some(context) {
                        frames.world = None;
                    }
                    drop(frames);
                    sleep(50);
                }
                Err(e) => return Err(e),
            }
        }
        unreachable!()
    }

    fn decorate(&self, expression: &str) {
        let world = self.frames.lock().unwrap().world;
        if let Some(context) = world {
            let _ = self.command("Runtime.evaluate", json!({"contextId":context,"expression":expression}));
        }
    }

    // In the page's own world: the counters there see the page's timers. Installs the counter
    // first, for a page that loaded before this tab was attached.
    fn wait_idle(&self, elapsed: Duration, limit: Duration) -> Res<bool> {
        let expression =
            format!("{}\nglobalThis.__ewerWork.wait({},{})", scripts::PAGE_WORK, elapsed.as_millis(), limit.as_millis());
        let reply =
            self.command("Runtime.evaluate", json!({"expression":expression,"returnByValue":true,"awaitPromise":true}))?;
        Ok(unpack(&reply)?["idle"] == true)
    }

    fn resolve(&self, node: i64) -> Res<String> {
        let context = self.world()?;
        let reply = self.command("DOM.resolveNode", json!({"backendNodeId":node,"executionContextId":context}))?;
        reply["object"]["objectId"].as_str().map(str::to_owned).ok_or_else(|| "No such element.".to_owned())
    }

    fn call_on(&self, handle: &str, function: &str, args: &[Value]) -> Res<Value> {
        let arguments: Vec<Value> = args.iter().map(|v| json!({"value":v})).collect();
        let reply = self.command(
            "Runtime.callFunctionOn",
            json!({"objectId":handle,"functionDeclaration":function,"arguments":arguments,"returnByValue":true,"awaitPromise":true}),
        )?;
        unpack(&reply)
    }

    fn release(&self, handle: &str) {
        let _ = self.command("Runtime.releaseObject", json!({"objectId":handle}));
    }

    fn scroll_into_view(&self, node: i64) -> Res<()> {
        self.command("DOM.scrollIntoViewIfNeeded", json!({"backendNodeId":node})).map(|_| ())
    }

    fn focus(&self, node: i64) -> Res<()> {
        self.command("DOM.focus", json!({"backendNodeId":node})).map(|_| ())
    }

    fn mouse(&self, event: &Mouse) -> Res<()> {
        let mut p = json!({"x":event.x,"y":event.y,"modifiers":event.modifiers});
        let (button, held) = match event.button {
            Button::Left => ("left", 1),
            Button::Right => ("right", 2),
        };
        match event.kind {
            MouseKind::Move => p["type"] = json!("mouseMoved"),
            MouseKind::Press => {
                p["type"] = json!("mousePressed");
                p["button"] = json!(button);
                p["buttons"] = json!(held);
                p["clickCount"] = json!(event.count);
            }
            MouseKind::Release => {
                p["type"] = json!("mouseReleased");
                p["button"] = json!(button);
                p["buttons"] = json!(0);
                p["clickCount"] = json!(event.count);
            }
        }
        self.command("Input.dispatchMouseEvent", p).map(|_| ())
    }

    fn key(&self, key: &Key) -> Res<()> {
        let typed = !key.text.is_empty() && key.modifiers & 7 == 0;
        let mut down = json!({"type":if typed {"keyDown"} else {"rawKeyDown"},"key":key.key,"code":key.code,
            "windowsVirtualKeyCode":key.virtual_code,"modifiers":key.modifiers});
        if typed {
            down["text"] = json!(key.text);
        }
        self.command("Input.dispatchKeyEvent", down)?;
        self.command(
            "Input.dispatchKeyEvent",
            json!({"type":"keyUp","key":key.key,"code":key.code,"windowsVirtualKeyCode":key.virtual_code,"modifiers":key.modifiers}),
        )?;
        Ok(())
    }

    fn insert_text(&self, text: &str) -> Res<()> {
        self.command("Input.insertText", json!({"text":text})).map(|_| ())
    }

    fn page_model(&self) -> Res<(Vec<Value>, Layout)> {
        let (tree, layout) = thread::scope(|s| {
            let tree = s.spawn(|| self.command("Accessibility.getFullAXTree", json!({})));
            let layout = self.page_layout();
            (tree.join().unwrap_or_else(|_| Err("Reading the page failed.".into())), layout)
        });
        let (tree, layout) = (tree?, layout?);
        Ok((tree["nodes"].as_array().cloned().unwrap_or_default(), layout))
    }

    fn committed(&self) -> Res<()> {
        self.current_frame(None).map(|_| ())
    }

    fn navigate(&self, url: &str) -> Res<()> {
        let result = self.command("Page.navigate", json!({"url":http_url(url)?}))?;
        if result["isDownload"] == true {
            return Err("Destination started a download.".into());
        }
        if let Some(text) = result["errorText"].as_str() {
            return Err(text.to_owned());
        }
        self.current_frame(result["loaderId"].as_str()).map(|_| ())
    }

    fn history(&self, direction: &str) -> Res<()> {
        let h = self.command("Page.getNavigationHistory", json!({}))?;
        let index = h["currentIndex"].as_i64().unwrap_or(0) + if direction == "back" { -1 } else { 1 };
        let entry = usize::try_from(index).ok().and_then(|i| h["entries"].get(i)).filter(|e| e["url"] != "about:blank");
        // A tab the agent opened starts on a blank page that is not worth going back to.
        let Some(entry) = entry else { return Err(format!("No page to go {direction} to.")) };
        http_url(entry["url"].as_str().unwrap_or(""))?;
        self.command("Page.navigateToHistoryEntry", json!({"entryId":entry["id"]}))?;
        Ok(())
    }

    fn screenshot(&self) -> Res<String> {
        let reply = self.command("Page.captureScreenshot", json!({"format":"jpeg","quality":80,"captureBeyondViewport":false}))?;
        Ok(reply["data"].as_str().unwrap_or("").to_owned())
    }

    // Pages open the picker from script after a click. Intercepting it keeps the native dialog
    // away and names the input that asked for the file.
    fn upload(&self, path: &str, open: &mut dyn FnMut() -> Res<()>) -> Res<Instant> {
        let events = self.cdp.events();
        self.command("Page.setInterceptFileChooserDialog", json!({"enabled":true}))?;
        let outcome = (|| -> Res<Instant> {
            open()?;
            let deadline = Instant::now() + Duration::from_secs(5);
            let backend = loop {
                let left = deadline.saturating_duration_since(Instant::now());
                match events.recv_timeout(left) {
                    Ok(e) if e.session == self.session && e.method == "Page.fileChooserOpened" => break e.params["backendNodeId"].as_i64(),
                    Ok(_) => {}
                    Err(_) => return Err("No file picker opened. Pass the uid of the button or file input that opens it.".into()),
                }
            };
            let backend = backend.ok_or("The picker is not tied to a file input on this page.")?;
            let since = Instant::now();
            self.command("DOM.setFileInputFiles", json!({"files":[path],"backendNodeId":backend}))?;
            Ok(since)
        })();
        let _ = self.command("Page.setInterceptFileChooserDialog", json!({"enabled":false}));
        outcome
    }

    fn answer_dialog(&self, accept: bool) {
        // Not through `command`: the dialog must be answered even while control is stopping.
        let (cdp, session) = (Arc::clone(&self.cdp), self.session.clone());
        thread::spawn(move || {
            let _ = cdp.call(&session, "Page.handleJavaScriptDialog", json!({"accept":accept}), Duration::from_secs(5));
        });
    }
}

pub fn unpack(reply: &Value) -> Res<Value> {
    if let Some(details) = reply.get("exceptionDetails") {
        let description = details["exception"]["description"].as_str().and_then(|d| d.lines().next());
        return Err(description.or(details["text"].as_str()).unwrap_or("Script error").to_owned());
    }
    Ok(reply["result"]["value"].clone())
}

fn parse_colour(value: &str) -> String {
    let inner = value.strip_prefix("rgba(").or_else(|| value.strip_prefix("rgb(")).and_then(|v| v.strip_suffix(')'));
    let Some(inner) = inner else { return String::new() };
    let parts: Vec<&str> = inner.split(", ").collect();
    if parts.len() < 3 || parts.len() > 4 {
        return String::new();
    }
    let alpha: f64 = parts.get(3).map_or(1.0, |a| a.parse().unwrap_or(0.0));
    let channels: Vec<u8> = parts[..3].iter().filter_map(|p| p.parse().ok()).collect();
    if alpha <= 0.0 || channels.len() != 3 {
        return String::new();
    }
    format!("#{:02x}{:02x}{:02x}", channels[0], channels[1], channels[2])
}

/// The text of the closest enclosing element that has any, for a control with no label of its own,
/// such as an icon button in a table row. Looks up at most three levels and gives at most 60 characters.
fn nearby_text(
    node: usize,
    parents: &[i64],
    kinds: &[i64],
    boxed: &HashMap<usize, usize>,
    values: &Value,
    strings: &[&str],
) -> Option<String> {
    let text = |i: usize| values[i].as_i64().filter(|v| *v >= 0).and_then(|v| strings.get(v as usize).copied()).unwrap_or("");
    let mut up = usize::try_from(parents[node]).ok()?;
    for _ in 0..3 {
        // Nodes are in document order, so a subtree is the run of nodes that descend from `up`.
        let mut words = String::new();
        for i in up + 1..parents.len() {
            let mut at = i as i64;
            while at > up as i64 {
                at = parents[at as usize];
            }
            if at != up as i64 {
                break;
            }
            if kinds[i] == 3 && boxed.contains_key(&i) {
                words.push(' ');
                words.push_str(text(i));
            }
        }
        let words = clean(&words, 60);
        if !words.is_empty() {
            return Some(words);
        }
        up = usize::try_from(parents[up]).ok()?;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colours_parse() {
        assert_eq!(parse_colour("rgb(255, 0, 16)"), "#ff0010");
        assert_eq!(parse_colour("rgba(1, 2, 3, 0)"), "");
        assert_eq!(parse_colour("transparent"), "");
    }
}
