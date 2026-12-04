//! Reading a page: layout facts, the outline, and navigation.

use crate::{
    outline::{self, clean, Layout, Line},
    scripts,
    snapshot::{self, Previous, Snapshot, Viewport},
    tab::{sleep, Cached, Res, Tab, TOO_LARGE},
};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    thread,
    time::{Duration, Instant},
};

/// An HTTP(S) address without credentials. Anything else is refused before Chrome sees it.
pub fn http_url(input: &str) -> Res<String> {
    let bad = || "Expected an HTTP(S) URL without credentials.".to_owned();
    if input.len() > 8192 || input.chars().any(|c| c.is_control() || c == ' ') {
        return Err("Expected an HTTP(S) URL.".into());
    }
    let rest = input
        .strip_prefix("https://")
        .or_else(|| input.strip_prefix("http://"))
        .or_else(|| input.get(..8).filter(|p| p.eq_ignore_ascii_case("https://")).map(|_| &input[8..]))
        .or_else(|| input.get(..7).filter(|p| p.eq_ignore_ascii_case("http://")).map(|_| &input[7..]))
        .ok_or_else(bad)?;
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return Err(bad());
    }
    Ok(input.to_owned())
}

pub struct PageInfo {
    pub url: String,
    pub title: String,
    pub y: f64,
    pub vh: f64,
    pub height: f64,
    pub stamp: f64,
}

impl Tab {
    pub fn page_info(&self) -> Res<PageInfo> {
        let v = self.evaluate(scripts::PAGE_INFO, &[])?;
        Ok(PageInfo {
            url: v["url"].as_str().unwrap_or("").to_owned(),
            title: v["title"].as_str().unwrap_or("").to_owned(),
            y: v["y"].as_f64().unwrap_or(0.0),
            vh: v["vh"].as_f64().unwrap_or(0.0),
            height: v["height"].as_f64().unwrap_or(0.0),
            stamp: v["stamp"].as_f64().unwrap_or(0.0),
        })
    }

    /// The frame once it holds a committed page, optionally the one made by navigation `loader`.
    pub fn current_frame(&self, loader: Option<&str>) -> Res<Value> {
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

    pub fn navigate_to(&self, url: &str) -> Res<Value> {
        let result = self.command("Page.navigate", json!({"url":http_url(url)?}))?;
        if result["isDownload"] == true {
            return Err("Destination started a download.".into());
        }
        if let Some(text) = result["errorText"].as_str() {
            return Err(text.to_owned());
        }
        Ok(result)
    }

    pub fn history(&self, direction: &str) -> Res<()> {
        let h = self.command("Page.getNavigationHistory", json!({}))?;
        let index = h["currentIndex"].as_i64().unwrap_or(0) + if direction == "back" { -1 } else { 1 };
        let entry = usize::try_from(index).ok().and_then(|i| h["entries"].get(i)).filter(|e| e["url"] != "about:blank");
        // A tab the agent opened starts on a blank page that is not worth going back to.
        let Some(entry) = entry else { return Err(format!("No page to go {direction} to.")) };
        http_url(entry["url"].as_str().unwrap_or(""))?;
        self.command("Page.navigateToHistoryEntry", json!({"entryId":entry["id"]}))?;
        Ok(())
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

    /// Small pages are always read afresh. A slow outline is reused while no observed DOM has
    /// changed, which leaves only closed shadow roots on very large pages unnoticed.
    fn outline_for(&self, info: &PageInfo) -> Res<Vec<Line>> {
        {
            let state = self.state();
            if let Some(c) = &state.outline {
                if c.world == state.world && c.stamp == info.stamp {
                    return Ok(c.lines.clone());
                }
            }
        }
        let started = Instant::now();
        let (tree, layout) = thread::scope(|s| {
            let tree = s.spawn(|| self.command("Accessibility.getFullAXTree", json!({})));
            let layout = self.page_layout();
            (tree.join().unwrap_or_else(|_| Err("Reading the page failed.".into())), layout)
        });
        let (tree, layout) = (tree?, layout?);
        let nodes = tree["nodes"].as_array().cloned().unwrap_or_default();
        let mut state = self.state();
        state.layout = layout;
        let mut registry = std::mem::take(&mut state.registry);
        let lines = outline::build(&nodes, &state.layout, &mut registry);
        state.registry = registry;
        state.outline = (started.elapsed() >= Duration::from_millis(400))
            .then(|| Cached { world: state.world, stamp: info.stamp, lines: lines.clone() });
        Ok(lines)
    }

    /// The page as text. `find` narrows it to matching lines.
    pub fn snapshot(&self, find: Option<&str>) -> Res<Snapshot> {
        self.ready()?;
        let info = self.page_info()?;
        http_url(&info.url)?;
        let mut lines = self.outline_for(&info)?;
        let mut header = vec![
            format!("Page: {}", clean(&info.title, 200)),
            format!("URL: {}", info.url),
            format!("Viewport: {}-{} of {}px", info.y as i64, (info.y + info.vh) as i64, info.height as i64),
        ];
        if let Some(query) = find {
            let text = format!("{}\n{}", header.join("\n"), snapshot::find(&lines, query));
            return Ok(Snapshot { header, url: info.url, lines: Vec::new(), text });
        }
        let keep: Option<HashSet<usize>> = {
            let state = self.state();
            snapshot::fit_budget(&mut lines, &state.layout, &Viewport { y: info.y, height: info.vh })
        };
        let rendered = snapshot::render(&lines, keep.as_ref());
        if keep.is_some() {
            header.push("(Trimmed to the area around the viewport; … marks omitted lines. Scroll or use snapshot with find for the rest.)".into());
        }
        let text = format!("{}\n{}", header.join("\n"), rendered.join("\n"));
        Ok(Snapshot { header, url: info.url, lines: rendered, text })
    }

    /// Report an action's effect: the whole outline on a new URL, otherwise only what changed.
    pub fn report(&self, headline: &str, whole: bool) -> Res<String> {
        let snap = self.snapshot(None)?;
        let previous = self.state().last.replace(Previous { url: snap.url.clone(), lines: snap.lines.clone() });
        Ok(snapshot::report(headline, &snap, previous.as_ref(), whole))
    }

    /// Like `report`, but a page too large to outline is still reported as opened.
    pub fn report_or_large(&self, headline: &str) -> Res<String> {
        self.report(headline, false).or_else(|e| if e == TOO_LARGE { Ok(TOO_LARGE.to_owned()) } else { Err(e) })
    }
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


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn http_url_accepts_web_addresses_only() {
        assert!(http_url("https://example.com/a?b=1").is_ok());
        assert!(http_url("HTTP://example.com").is_ok());
        for bad in ["file:///c:/x", "javascript:alert(1)", "https://user:pw@example.com", "https://", "example.com", "https://a b.com"] {
            assert!(http_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn colours_parse() {
        assert_eq!(parse_colour("rgb(255, 0, 16)"), "#ff0010");
        assert_eq!(parse_colour("rgba(1, 2, 3, 0)"), "");
        assert_eq!(parse_colour("transparent"), "");
    }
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
