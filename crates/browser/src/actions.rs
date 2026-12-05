//! What an agent can do to a page: act on an element, press keys, scroll, look, navigate.

use crate::{
    driver::{Button, Mouse, MouseKind},
    keys,
    outline::clean,
    page::http_url,
    scripts,
    tab::{sleep, Res, Tab},
};
use serde_json::{json, Value};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::Instant,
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
        if !self.aborted() {
            self.driver.decorate(&self.indicator(lifetime));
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
        self.check()?;
        self.driver.call_on(object, function, values)
    }

    fn type_visibly(&self, value: &str) -> Res<()> {
        if value.chars().count() > 300 {
            return self.driver.insert_text(value);
        }
        let chars: Vec<char> = value.chars().collect();
        let steps = chars.len().clamp(1, 24);
        let size = chars.len().div_ceil(steps);
        for (n, chunk) in chars.chunks(size).enumerate() {
            self.driver.insert_text(&chunk.iter().collect::<String>())?;
            if (n + 1) * size < chars.len() {
                sleep(14);
            }
        }
        Ok(())
    }

    pub fn press_key(&self, input: &str) -> Res<()> {
        let key = keys::parse(input)?;
        self.check()?;
        self.driver.key(&key)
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
        self.check()?;
        let object = self.driver.resolve(backend).map_err(|e| {
            if self.aborted() {
                e
            } else {
                format!("Element {uid} no longer exists. Take a snapshot.")
            }
        })?;
        let since = Instant::now();
        let version = self.state().committed;
        let result = self.element_steps(name, args, &object, backend, since, version, &label);
        self.driver.release(&object);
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
        let _ = self.driver.scroll_into_view(backend);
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
        let modifiers = if name == "click" { at["modifiers"].as_u64().unwrap_or(0) as u32 } else { 0 };
        let (x, y) = (at["x"].as_f64().unwrap_or(0.0), at["y"].as_f64().unwrap_or(0.0));
        let mouse = |kind: MouseKind, button: Button, count: u32| -> Res<()> {
            self.check()?;
            self.driver.mouse(&Mouse { kind, x, y, button, count, modifiers })
        };
        mouse(MouseKind::Move, Button::Left, 0)?;
        let mut expected = Value::Null;
        match name {
            "click" | "upload_file" => {
                // A double click is two clicks, the second one counted as such, like a real mouse sends it.
                let right = name == "click" && args["button"] == "right";
                let button = if right { Button::Right } else { Button::Left };
                for count in 1..=if name == "click" && args["double"] == true { 2 } else { 1 } {
                    mouse(MouseKind::Press, button, count)?;
                    mouse(MouseKind::Release, button, count)?;
                }
            }
            "fill" => {
                let value = args["value"].as_str().unwrap_or("");
                self.check()?;
                self.driver.focus(backend)?;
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

    fn upload_file(&self, args: &Value) -> Res<String> {
        let path = args["path"].as_str().unwrap_or("");
        self.check()?;
        let since = self.driver.upload(path, &mut || self.element_action("upload_file", args).map(|_| ()))?;
        self.settle(since)?;
        let file = path.rsplit(['/', '\\']).next().unwrap_or(path);
        let uid = args["uid"].as_str().unwrap_or("");
        let label = clean(self.state().registry.names.get(uid).map_or("", String::as_str), 40);
        self.report(&format!("Attached {} through {} ({uid}).", quoted(file), quoted(&label)), false)
    }

    fn scroll(&self, args: &Value) -> Res<String> {
        let since = Instant::now();
        if let Some(uid) = args["uid"].as_str() {
            let backend = self.backend_id(uid)?;
            self.check()?;
            self.driver.scroll_into_view(backend)?;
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

    pub(crate) fn navigate(&self, url: &str) -> Res<()> {
        let url = http_url(url)?;
        self.check()?;
        self.driver.navigate(&url)
    }

    /// The tab a link or script opened for the first time: load it and describe it.
    pub fn open_page(&self, url: &str) -> Res<String> {
        let since = Instant::now();
        self.navigate(url)?;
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
        self.check()?;
        self.driver.committed()?;
        match name {
            "navigate" => {
                self.state().last = None;
                let since = Instant::now();
                let url = args["url"].as_str().unwrap_or("");
                if url == "back" || url == "forward" {
                    self.check()?;
                    self.driver.history(url)?;
                } else {
                    self.navigate(url)?;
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
                self.check()?;
                let data = self.driver.screenshot()?;
                if data.len() > 7 * 1024 * 1024 {
                    return Err("Screenshot exceeds the transport limit.".into());
                }
                Ok(Output::Image(data))
            }
            _ => Err("Unknown tab action.".into()),
        }
    }
}

