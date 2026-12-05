//! What an agent can do to a page: act on an element, press keys, scroll, look, navigate.

use crate::{
    keys,
    outline::clean,
    scripts,
    tab::{sleep, unpack, Res, Tab},
};
use serde_json::{json, Value};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

/// The tools a batch may run. `upload_file` is left out on purpose: the host checks its upload
/// roots by tool name, and a step inside a batch would never reach that check.
pub const BATCH_TOOLS: [&str; 5] = ["click", "hover", "fill", "select_option", "press_key"];

pub const MAX_BATCH: usize = 12;

pub enum Output {
    Text(String),
    /// Base64 JPEG.
    Image(String),
}

fn text(t: String) -> Res<Output> {
    Ok(Output::Text(t))
}

fn quoted(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_default()
}

fn verb(name: &str) -> &'static str {
    match name {
        "click" => "Click",
        "hover" => "Hover",
        "fill" => "Enter",
        "select_option" => "Select",
        _ => "Upload file",
    }
}

impl Tab {
    fn indicator(&self, lifetime: u32) -> String {
        format!("({})({lifetime})", scripts::CONTROL_INDICATOR)
    }

    /// Draw the "in control" frame in the page. Cosmetic, so a failure is ignored.
    fn show_indicator(&self, lifetime: u32) {
        let world = self.state().world;
        if let Some(context) = world {
            let _ = self.command("Runtime.evaluate", json!({"contextId":context,"expression":self.indicator(lifetime)}));
        }
    }

    /// Label the pointer where an action has no target of its own (keys, scrolling).
    pub(crate) fn caption(&self, label: &str) {
        let at = self.evaluate(scripts::CURSOR_POSITION, &[]).ok();
        if let Some(p) = at {
            let _ = self.evaluate(scripts::DRAW_POINTER, &[p["x"].clone(), p["y"].clone(), json!({"caption":label})]);
        }
    }

    fn node_action(&self, object: &str, function: &str, values: &[Value]) -> Res<Value> {
        let arguments: Vec<Value> = values.iter().map(|v| json!({"value":v})).collect();
        let reply = self.command(
            "Runtime.callFunctionOn",
            json!({"objectId":object,"functionDeclaration":function,"arguments":arguments,"returnByValue":true,"awaitPromise":true}),
        )?;
        unpack(&reply)
    }

    fn type_visibly(&self, value: &str) -> Res<()> {
        if value.chars().count() > 300 {
            self.command("Input.insertText", json!({"text":value}))?;
            return Ok(());
        }
        let chars: Vec<char> = value.chars().collect();
        let steps = chars.len().clamp(1, 24);
        let size = chars.len().div_ceil(steps);
        for (n, chunk) in chars.chunks(size).enumerate() {
            self.command("Input.insertText", json!({"text":chunk.iter().collect::<String>()}))?;
            if (n + 1) * size < chars.len() {
                sleep(14);
            }
        }
        Ok(())
    }

    pub fn press_key(&self, input: &str) -> Res<()> {
        let key = keys::parse(input)?;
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

    fn backend_id(&self, uid: &str) -> Res<i64> {
        if !self.state().registry.nodes.contains(uid) {
            return Err(format!("Unknown uid {uid} for the current page. Take a snapshot."));
        }
        uid[1..].parse().map_err(|_| format!("Unknown uid {uid} for the current page. Take a snapshot."))
    }

    fn element_action(&self, name: &str, args: &Value) -> Res<String> {
        let headline = self.element_step(name, args)?;
        self.report(&headline, false)
    }

    /// Act on one element and say what was done, without reading the page afterwards.
    fn element_step(&self, name: &str, args: &Value) -> Res<String> {
        let uid = args["uid"].as_str().unwrap_or("");
        let backend = self.backend_id(uid)?;
        let label = clean(self.state().registry.names.get(uid).map_or("", String::as_str), 40);
        let context = self.world()?;
        let object = self
            .command("DOM.resolveNode", json!({"backendNodeId":backend,"executionContextId":context}))
            .map_err(|_| format!("Element {uid} no longer exists. Take a snapshot."))?["object"]["objectId"]
            .as_str()
            .ok_or_else(|| format!("Element {uid} no longer exists. Take a snapshot."))?
            .to_owned();
        let since = Instant::now();
        let version = self.state().committed;
        let result = self.element_steps(name, args, &object, backend, since, version, &label);
        let _ = self.command("Runtime.releaseObject", json!({"objectId":object}));
        let detail = result?;
        Ok(format!("{name} {} ({uid}){detail} done.", quoted(&label)))
    }

    fn key_step(&self, args: &Value) -> Res<String> {
        let key = args["key"].as_str().unwrap_or("");
        self.caption(&format!("Key {key}"));
        let since = Instant::now();
        self.press_key(key)?;
        self.settle(since)?;
        Ok(format!("Pressed {key}."))
    }

    /// Run steps in order on this tab and read the page once, at the end. The steps use uids from
    /// the last read, which stay valid while the document does. A step that fails stops the batch,
    /// and so does one that loads a new document, because the uids after it would be stale.
    fn batch(&self, args: &Value) -> Res<String> {
        let steps = args["steps"].as_array().ok_or("steps must be an array.")?;
        if steps.is_empty() || steps.len() > MAX_BATCH {
            return Err(format!("A batch takes 1 to {MAX_BATCH} steps."));
        }
        // Refuse a batch with a bad step before any step runs, so it never stops half done.
        for (n, step) in steps.iter().enumerate() {
            let tool = step["tool"].as_str().unwrap_or("");
            if !BATCH_TOOLS.contains(&tool) {
                return Err(format!("Step {} uses {}, which a batch cannot run. A batch runs {}.", n + 1, quoted(tool), BATCH_TOOLS.join(", ")));
            }
        }
        let mut lines: Vec<String> = Vec::new();
        let mut stopped: Option<(String, bool)> = None;
        for (n, step) in steps.iter().enumerate() {
            let tool = step["tool"].as_str().unwrap_or("");
            let document = self.state().committed;
            let done = if tool == "press_key" { self.key_step(step) } else { self.element_step(tool, step) };
            match done {
                Ok(line) => lines.push(format!("{}. {line}", n + 1)),
                Err(e) => {
                    stopped = Some((format!("Step {} ({tool}) failed: {e} Steps {} to {} were not run.", n + 1, n + 1, steps.len()), true));
                    break;
                }
            }
            let left = steps.len() - n - 1;
            if left > 0 && self.state().committed != document {
                stopped = Some((format!("The page loaded a new document after step {}, so its uids are stale. {left} steps were not run. Read the page, then continue.", n + 1), false));
                break;
            }
        }
        let headline = match &stopped {
            Some((why, _)) => format!("{}\n{why}", lines.join("\n")),
            None => format!("{}\nBatch done: {} steps.", lines.join("\n"), steps.len()),
        };
        match stopped {
            Some((_, true)) => Err(format!("{headline}\n{}", self.report_or_large("").unwrap_or_default())),
            _ => self.report_or_large(&headline),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn element_steps(&self, name: &str, args: &Value, object: &str, backend: i64, since: Instant, version: u64, label: &str) -> Res<String> {
        let mut detail = String::new();
        let _ = self.command("DOM.scrollIntoViewIfNeeded", json!({"backendNodeId":backend}));
        // A sticky header or footer can cover an element left at the edge of the viewport.
        let point = |s: &Tab| s.node_action(object, scripts::VISIBLE_POINT, &[]);
        let mut at = point(self).or_else(|_| {
            self.node_action(object, scripts::CENTRE, &[])?;
            point(self)
        })?;
        let caption = format!("{} “{label}”", verb(name));
        for attempt in 1.. {
            let moved = self.evaluate(
                scripts::DRAW_POINTER,
                &[at["x"].clone(), at["y"].clone(), json!({"pulse":name != "hover","caption":caption})],
            )?;
            sleep(moved.as_u64().unwrap_or(0));
            let checked = point(self)?;
            let near = |k: &str| (checked[k].as_f64().unwrap_or(0.0) - at[k].as_f64().unwrap_or(0.0)).abs() <= 2.0;
            let settled = near("x") && near("y");
            at = checked;
            if settled {
                break;
            }
            if attempt == 3 {
                return Err("Target is still moving. Take another snapshot.".into());
            }
        }
        let modifiers = if name == "click" { at["modifiers"].as_u64().unwrap_or(0) } else { 0 };
        let mouse = |kind: &str, extra: Value| -> Res<()> {
            let mut p = json!({"type":kind,"x":at["x"],"y":at["y"],"modifiers":modifiers});
            if let (Some(base), Some(add)) = (p.as_object_mut(), extra.as_object()) {
                base.extend(add.clone());
            }
            self.command("Input.dispatchMouseEvent", p).map(|_| ())
        };
        mouse("mouseMoved", json!({}))?;
        let mut expected = Value::Null;
        match name {
            "click" | "upload_file" => {
                // A double click is two clicks, the second one counted as such, like a real mouse sends it.
                let right = name == "click" && args["button"] == "right";
                let (button, held) = if right { ("right", 2) } else { ("left", 1) };
                for count in 1..=if name == "click" && args["double"] == true { 2 } else { 1 } {
                    mouse("mousePressed", json!({"button":button,"buttons":held,"clickCount":count}))?;
                    mouse("mouseReleased", json!({"button":button,"buttons":0,"clickCount":count}))?;
                }
            }
            "fill" => {
                let value = args["value"].as_str().unwrap_or("");
                self.command("DOM.focus", json!({"backendNodeId":backend}))?;
                expected = self.node_action(object, scripts::PREPARE_TEXT, &[json!(value)])?;
                let wanted = expected["value"].as_str().unwrap_or("");
                if expected["mode"] == "set" {
                    self.node_action(object, scripts::SET_VALUE, &[json!(wanted)])?;
                } else if wanted.is_empty() {
                    self.press_key("Backspace")?;
                } else {
                    self.type_visibly(wanted)?;
                }
            }
            "select_option" => {
                expected = self.node_action(object, scripts::CHOOSE_OPTION, &[args["value"].clone()])?;
                detail = format!(" {}", quoted(expected["label"].as_str().unwrap_or("")));
            }
            _ => {}
        }
        self.settle(since)?;
        if name == "fill" || name == "select_option" {
            if self.state().committed != version {
                return Err("The page changed before the requested value could be verified. Take another snapshot.".into());
            }
            if name == "select_option" {
                self.node_action(object, scripts::VERIFY_OPTION, &[expected])?;
            } else {
                let submit = args["submit"] == true;
                let value = expected["value"].clone();
                self.node_action(object, scripts::VERIFY_TEXT, &[value, json!(submit)])?;
                if submit {
                    let submitted = Instant::now();
                    self.press_key("Enter")?;
                    self.settle(submitted)?;
                }
            }
        }
        Ok(detail)
    }

    // Pages open the picker from script after a click. Intercepting it keeps the native dialog
    // away and names the input that asked for the file.
    fn upload_file(&self, args: &Value) -> Res<String> {
        let events = self.cdp.events();
        self.command("Page.setInterceptFileChooserDialog", json!({"enabled":true}))?;
        let outcome = (|| -> Res<()> {
            self.element_action("upload_file", args).map(|_| ())?;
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
            self.command("DOM.setFileInputFiles", json!({"files":[args["path"]],"backendNodeId":backend}))?;
            self.settle(since)
        })();
        let _ = self.command("Page.setInterceptFileChooserDialog", json!({"enabled":false}));
        outcome?;
        let path = args["path"].as_str().unwrap_or("");
        let file = path.rsplit(['/', '\\']).next().unwrap_or(path);
        let uid = args["uid"].as_str().unwrap_or("");
        let label = clean(self.state().registry.names.get(uid).map_or("", String::as_str), 40);
        self.report(&format!("Attached {} through {} ({uid}).", quoted(file), quoted(&label)), false)
    }

    fn scroll(&self, args: &Value) -> Res<String> {
        let since = Instant::now();
        if let Some(uid) = args["uid"].as_str() {
            let backend = self.backend_id(uid)?;
            self.command("DOM.scrollIntoViewIfNeeded", json!({"backendNodeId":backend}))?;
            let label = clean(self.state().registry.names.get(uid).map_or("", String::as_str), 40);
            self.caption(&format!("Scroll to “{label}”"));
        } else {
            let pixels = args["pixels"].as_i64().filter(|p| p.abs() <= 5000).ok_or("Invalid scroll distance.")?;
            let at = self.evaluate(scripts::SCROLL_ORIGIN, &[])?;
            let shown = json!({"caption":if pixels > 0 {"Scroll down"} else {"Scroll up"}});
            let moved = self.evaluate(scripts::DRAW_POINTER, &[at["x"].clone(), at["y"].clone(), shown])?;
            sleep(moved.as_u64().unwrap_or(0));
            self.evaluate(scripts::SCROLL_BY, &[json!(pixels)])?;
        }
        // Smooth scrolling animates; wait for the position to stop moving.
        let mut last = -1.0;
        for _ in 0..20 {
            sleep(60);
            let now = self.evaluate(scripts::SCROLL_Y, &[])?.as_f64().unwrap_or(0.0);
            if now == last {
                break;
            }
            last = now;
        }
        self.settle(since)?;
        self.report("Scrolled.", true)
    }

    /// The tab a link or script opened for the first time: load it and describe it.
    pub fn open_page(&self, url: &str) -> Res<String> {
        let since = Instant::now();
        let result = self.navigate_to(url)?;
        self.current_frame(result["loaderId"].as_str())?;
        self.settle(since)?;
        // The page did open. Keep the tab so the agent can still look at it.
        self.report_or_large("")
    }

    /// Run one tool on this tab. A dialog the page opens meanwhile is answered here.
    pub fn act(&self, name: &str, args: &Value) -> Res<Output> {
        self.check()?;
        {
            let mut state = self.state();
            state.notes.clear();
            state.running = true;
            if let Some(dialog) = state.dialog.clone() {
                state.running = false;
                let message = clean(dialog["message"].as_str().unwrap_or(""), 200);
                return Err(format!("A dialog is open on this page: {}. Ask the user to close it, then try again.", quoted(&message)));
            }
        }
        // Keeps the frame on screen while the action runs, and until the page replaces it.
        let done = AtomicBool::new(false);
        let outcome = std::thread::scope(|s| {
            s.spawn(|| {
                while !done.load(Ordering::Relaxed) {
                    self.show_indicator(3500);
                    for _ in 0..6 {
                        if done.load(Ordering::Relaxed) {
                            return;
                        }
                        sleep(100);
                    }
                }
            });
            let result = self.run_action(name, args);
            done.store(true, Ordering::Relaxed);
            result
        });
        let notes = {
            let mut state = self.state();
            state.running = false;
            std::mem::take(&mut state.notes)
        };
        if !self.aborted() {
            // Leave short actions visible long enough to notice.
            self.show_indicator(1200);
        }
        match outcome {
            Ok(Output::Text(body)) if !notes.is_empty() => {
                let (head, rest) = body.split_once('\n').unwrap_or((&body, ""));
                let mut parts = vec![head.to_owned()];
                parts.extend(notes);
                if !rest.is_empty() {
                    parts.push(rest.to_owned());
                }
                text(parts.join("\n"))
            }
            Err(e) if !notes.is_empty() => Err(format!("{e}\n{}", notes.join("\n"))),
            other => other,
        }
    }

    fn run_action(&self, name: &str, args: &Value) -> Res<Output> {
        // Values typed into fields and focus changes do not mutate the DOM, so writes always re-read.
        if !matches!(name, "snapshot" | "scroll" | "screenshot") {
            self.state().outline = None;
        }
        self.current_frame(None)?;
        match name {
            "navigate" => {
                self.state().last = None;
                let since = Instant::now();
                let url = args["url"].as_str().unwrap_or("");
                if url == "back" || url == "forward" {
                    self.history(url)?;
                } else {
                    let result = self.navigate_to(url)?;
                    self.current_frame(result["loaderId"].as_str())?;
                }
                self.settle(since)?;
                text(self.report("Navigated.", false)?)
            }
            "snapshot" => {
                self.caption("Read page");
                let find = args["find"].as_str();
                let snap = self.snapshot(find)?;
                if find.is_none() {
                    self.state().last = Some(crate::snapshot::Previous { url: snap.url.clone(), lines: snap.lines.clone() });
                }
                text(snap.text)
            }
            "click" | "hover" | "fill" | "select_option" => text(self.element_action(name, args)?),
            "upload_file" => text(self.upload_file(args)?),
            "press_key" => {
                let headline = self.key_step(args)?;
                text(self.report(&headline, false)?)
            }
            "batch" => text(self.batch(args)?),
            "scroll" => text(self.scroll(args)?),
            "collect" => text(self.collect(args)?),
            "screenshot" => {
                let reply = self.command("Page.captureScreenshot", json!({"format":"jpeg","quality":80,"captureBeyondViewport":false}))?;
                let data = reply["data"].as_str().unwrap_or("").to_owned();
                if data.len() > 7 * 1024 * 1024 {
                    return Err("Screenshot exceeds the transport limit.".into());
                }
                Ok(Output::Image(data))
            }
            _ => Err("Unknown tab action.".into()),
        }
    }
}

