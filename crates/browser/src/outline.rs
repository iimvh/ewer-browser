//! Turns Chrome's accessibility tree into the text outline an agent reads.
//!
//! Depth-first over `childIds` gives document order. Nameless generic wrappers are flattened,
//! consecutive text joins into one line, and links inside prose are inlined as `[name](uid)`.

use serde_json::Value;
use std::collections::{HashMap, HashSet};

const INTERACTIVE: &[&str] = &[
    "button", "link", "textbox", "searchbox", "combobox", "checkbox", "radio", "switch", "slider", "spinbutton", "tab",
    "menuitem", "menuitemcheckbox", "menuitemradio", "option", "listbox", "treeitem", "MenuListOption",
    "DisclosureTriangle", "ColorWell", "Date", "DateTime", "InputTime", "PopUpButton", "ToggleButton",
];
const LANDMARK: &[&str] = &[
    "main", "navigation", "banner", "contentinfo", "complementary", "form", "search", "dialog", "alertdialog", "alert",
    "tablist", "menu", "menubar", "tree", "grid", "toolbar",
];
const NAMED_ONLY: &[&str] = &["region", "group", "table", "article", "figure", "image", "img", "radiogroup", "list", "status"];
const SHOWN_PROPS: &[&str] =
    &["checked", "pressed", "expanded", "selected", "disabled", "required", "invalid", "focused", "level"];
const PROSE: &[&str] = &[
    "paragraph", "blockquote", "definition", "caption", "Abbr", "emphasis", "strong", "superscript", "subscript", "mark",
    "code", "time",
];
const NOT_CONTROLS: &[&str] = &["RootWebArea", "WebArea", "paragraph", "Iframe", "IframePresentational"];

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Text,
    Mixed,
    Act,
    Struct,
}

#[derive(Clone, Debug)]
pub struct Line {
    pub depth: usize,
    /// Index of the enclosing line, or -1.
    pub parent: i64,
    pub kind: Kind,
    pub s: String,
    /// Backend node id, used to find the element's position on the page.
    pub id: Option<i64>,
}

/// What `DOMSnapshot` told us about the page layout.
#[derive(Default)]
pub struct Layout {
    /// Top edge of each laid-out element, in page pixels.
    pub top: HashMap<i64, f64>,
    /// Elements that look clickable only through `cursor: pointer`, with a label for each.
    pub pointers: HashMap<i64, String>,
    /// What each element answers to besides a plain click: `dblclick`, `context`, or `click` for
    /// elements the accessibility tree does not know are clickable.
    pub gestures: HashMap<i64, String>,
}

/// The elements an outline made addressable, by uid.
#[derive(Default)]
pub struct Registry {
    pub nodes: HashSet<String>,
    pub names: HashMap<String, String>,
}

/// Collapse whitespace and cut to `max` characters, marking the cut with an ellipsis.
pub fn clean(text: &str, max: usize) -> String {
    let joined = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if joined.chars().count() > max {
        let mut cut: String = joined.chars().take(max - 1).collect();
        cut.push('…');
        cut
    } else {
        joined
    }
}

fn truthy(value: Option<&Value>) -> bool {
    match value {
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Number(n)) => n.as_f64().is_some_and(|n| n != 0.0),
        Some(Value::Null) | None => false,
        Some(_) => true,
    }
}

struct Node<'a> {
    raw: &'a Value,
}

impl<'a> Node<'a> {
    fn role(&self) -> &'a str {
        self.raw["role"]["value"].as_str().unwrap_or("")
    }
    fn backend(&self) -> Option<i64> {
        self.raw["backendDOMNodeId"].as_i64()
    }
    fn children(&self) -> Vec<&'a str> {
        self.raw["childIds"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default()
    }
}

struct Builder<'a> {
    by_id: HashMap<&'a str, Node<'a>>,
    layout: &'a Layout,
    registry: &'a mut Registry,
    lines: Vec<Line>,
    run: Option<usize>,
}

impl<'a> Builder<'a> {
    fn has_interactive_child(&self, node: &Node, depth: usize) -> bool {
        if depth > 6 {
            return true;
        }
        node.children().iter().any(|id| {
            self.by_id
                .get(id)
                .is_some_and(|c| INTERACTIVE.contains(&c.role()) || self.has_interactive_child(c, depth + 1))
        })
    }

    fn register(&mut self, node: &Node, name: &str, role: &str) -> String {
        let uid = format!("e{}", node.backend().unwrap_or(0));
        self.registry.nodes.insert(uid.clone());
        self.registry.names.insert(uid.clone(), if name.is_empty() { role.to_owned() } else { name.to_owned() });
        uid
    }

    fn emit(&mut self, line: Line) -> usize {
        self.run = None;
        self.lines.push(line);
        self.lines.len() - 1
    }

    fn append(&mut self, depth: usize, parent: i64, piece: &str, kind: Kind, id: Option<i64>) {
        if let Some(i) = self.run {
            let run = &mut self.lines[i];
            if run.depth == depth && run.parent == parent && run.s.chars().count() < 900 {
                let glue = piece.chars().next().is_some_and(|c| ",.;:!?)]".contains(c));
                if !glue {
                    run.s.push(' ');
                }
                run.s.push_str(piece);
                if kind == Kind::Mixed {
                    run.kind = Kind::Mixed;
                }
                return;
            }
        }
        self.lines.push(Line { depth, parent, kind, s: piece.to_owned(), id });
        self.run = Some(self.lines.len() - 1);
    }

    fn visit_children(&mut self, node: &Node<'a>, depth: usize, parent: i64, context: &str, prose: bool, inside: bool) {
        for id in node.children() {
            self.visit(id, depth, parent, context, prose, inside);
        }
    }

    fn visit(&mut self, id: &str, depth: usize, parent: i64, context: &str, prose: bool, inside: bool) {
        let Some(&Node { raw }) = self.by_id.get(id) else { return };
        let node = Node { raw };
        let mut role = node.role().to_owned();
        let mut name = clean(node.raw["name"]["value"].as_str().unwrap_or(""), 160);
        let props: HashMap<&str, &Value> = node.raw["properties"]
            .as_array()
            .map(|a| a.iter().filter_map(|p| Some((p["name"].as_str()?, &p["value"]["value"]))).collect())
            .unwrap_or_default();
        let mut interactive = INTERACTIVE.contains(&role.as_str())
            || (truthy(props.get("focusable").copied()) && !name.is_empty() && !NOT_CONTROLS.contains(&role.as_str()));
        let structural = role == "heading"
            || LANDMARK.contains(&role.as_str())
            || (NAMED_ONLY.contains(&role.as_str()) && !name.is_empty())
            || role == "Iframe";
        // Plain divs with cursor:pointer are controls in web apps, even when the tree ignores them.
        let pointer = if interactive || structural || inside {
            None
        } else {
            node.backend().and_then(|b| self.layout.pointers.get(&b))
        };
        let gesture = node.backend().and_then(|b| self.layout.gestures.get(&b)).map(String::as_str).unwrap_or("");
        if let Some(pointer) = pointer.filter(|p| !name.is_empty() || !p.is_empty()) {
            role = "clickable".into();
            if name.is_empty() {
                name = pointer.clone();
            }
            interactive = true;
        } else if node.raw["ignored"].as_bool() == Some(true) {
            self.visit_children(&node, depth, parent, context, prose, inside);
            return;
        }
        if role == "InlineTextBox" || role == "LineBreak" {
            return;
        }
        if role == "StaticText" {
            if !name.is_empty() && !context.contains(&name.to_lowercase()) {
                self.append(depth, parent, &name, Kind::Text, node.backend());
            }
            return;
        }
        let in_run = self.run.is_some_and(|i| self.lines[i].depth == depth && self.lines[i].parent == parent);
        if role == "link"
            && !name.is_empty()
            && node.backend().is_some()
            && (prose || in_run)
            && !self.has_interactive_child(&node, 0)
        {
            let uid = self.register(&node, &name, &role);
            self.append(depth, parent, &format!("[{name}]({uid})"), Kind::Mixed, node.backend());
            return;
        }
        if !interactive && !structural {
            let flows = prose || PROSE.contains(&role.as_str());
            self.visit_children(&node, depth, parent, context, flows, inside);
            if matches!(role.as_str(), "paragraph" | "listitem" | "row") {
                self.run = None;
            }
            return;
        }
        let mut shown: Vec<String> = Vec::new();
        for p in SHOWN_PROPS {
            let Some(v) = props.get(p).copied().filter(|v| !v.is_null() && **v != Value::Bool(false) && v.as_str() != Some("false")) else {
                continue;
            };
            shown.push(if *p == "level" {
                format!("h{}", as_text(v))
            } else if *v == Value::Bool(true) || v.as_str() == Some("true") {
                (*p).to_owned()
            } else {
                format!("{p}={}", as_text(v))
            });
        }
        let value = node.raw["value"]["value"].clone();
        let value_text = if value.is_null() { String::new() } else { as_text(&value) };
        if !value_text.is_empty() && value_text != name {
            shown.push(format!("value={}", json_string(&clean(&value_text, 200))));
        }
        let mut s = String::from(if role == "Iframe" { "iframe (contents not readable)" } else { &role });
        if !name.is_empty() {
            s.push(' ');
            s.push_str(&json_string(&name));
        }
        if !shown.is_empty() {
            s.push(' ');
            s.push_str(&shown.join(" "));
        }
        if role == "clickable" {
            let tag = gesture_tag(gesture);
            if !tag.is_empty() {
                s.push(' ');
                s.push_str(tag);
            }
        }
        if interactive && node.backend().is_some() {
            let uid = self.register(&node, &name, &role);
            s = format!("[{uid}] {s}");
        }
        let index = self.emit(Line {
            depth,
            parent,
            kind: if interactive { Kind::Act } else { Kind::Struct },
            s,
            id: node.backend(),
        });
        let child_context = format!("{name} {value_text}").to_lowercase();
        self.visit_children(&node, depth + 1, index as i64, &child_context, false, inside || interactive);
        self.run = None;
    }
}

/// How an element that is not a button or link wants to be used, from its listeners.
fn gesture_tag(kinds: &str) -> &'static str {
    let has = |kind: &str| kinds.split(',').any(|k| k == kind);
    match (has("click"), has("dblclick"), has("context")) {
        (false, true, _) => "double-click only",
        (true, true, _) => "click or double-click",
        (false, false, true) => "right-click only",
        _ => "",
    }
}

fn as_text(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn json_string(text: &str) -> String {
    serde_json::to_string(text).unwrap_or_default()
}

/// The nodes and layout that `servo_dom.js` reports for a page, for an engine without Chrome's
/// accessibility and DOM snapshot commands. Element ids stand in for backend node ids.
pub fn from_page(report: &Value) -> (Vec<Value>, Layout) {
    fn keyed<T>(map: &Value, read: impl Fn(&Value) -> Option<T>) -> HashMap<i64, T> {
        map.as_object()
            .map(|m| m.iter().filter_map(|(k, v)| Some((k.parse().ok()?, read(v)?))).collect())
            .unwrap_or_default()
    }
    let text = |v: &Value| v.as_str().map(str::to_owned);
    let layout = Layout {
        top: keyed(&report["top"], Value::as_f64),
        pointers: keyed(&report["pointers"], text),
        gestures: keyed(&report["gestures"], text),
    };
    (report["nodes"].as_array().cloned().unwrap_or_default(), layout)
}

/// Build the outline lines for the nodes of `Accessibility.getFullAXTree`.
pub fn build(nodes: &[Value], layout: &Layout, registry: &mut Registry) -> Vec<Line> {
    let by_id: HashMap<&str, Node> =
        nodes.iter().filter_map(|n| Some((n["nodeId"].as_str()?, Node { raw: n }))).collect();
    let root = nodes.iter().find(|n| n["parentId"].is_null()).or(nodes.first());
    let mut builder = Builder { by_id, layout, registry, lines: Vec::new(), run: None };
    if let Some(root) = root {
        let node = Node { raw: root };
        let context = clean(root["name"]["value"].as_str().unwrap_or(""), 160).to_lowercase();
        builder.visit_children(&node, 0, -1, &context, false, false);
    }
    builder.lines
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn tree() -> Vec<Value> {
        vec![
            json!({"nodeId":"1","role":{"value":"RootWebArea"},"name":{"value":"Demo"},"childIds":["2","3","6"]}),
            json!({"nodeId":"2","parentId":"1","role":{"value":"heading"},"name":{"value":"Welcome"},"properties":[{"name":"level","value":{"value":1}}],"childIds":["9"],"backendDOMNodeId":10}),
            json!({"nodeId":"9","parentId":"2","role":{"value":"StaticText"},"name":{"value":"Welcome"},"childIds":[],"backendDOMNodeId":11}),
            json!({"nodeId":"3","parentId":"1","role":{"value":"paragraph"},"name":{"value":""},"childIds":["4","5","7"],"backendDOMNodeId":12}),
            json!({"nodeId":"4","parentId":"3","role":{"value":"StaticText"},"name":{"value":"Read the"},"childIds":[],"backendDOMNodeId":13}),
            json!({"nodeId":"5","parentId":"3","role":{"value":"link"},"name":{"value":"docs"},"childIds":[],"backendDOMNodeId":14}),
            json!({"nodeId":"7","parentId":"3","role":{"value":"StaticText"},"name":{"value":"."},"childIds":[],"backendDOMNodeId":15}),
            json!({"nodeId":"6","parentId":"1","role":{"value":"button"},"name":{"value":"Save"},"properties":[{"name":"disabled","value":{"value":true}}],"childIds":[],"backendDOMNodeId":20}),
        ]
    }

    #[test]
    fn reads_headings_inline_links_and_controls() {
        let mut registry = Registry::default();
        let lines = build(&tree(), &Layout::default(), &mut registry);
        let text: Vec<&str> = lines.iter().map(|l| l.s.as_str()).collect();
        assert_eq!(text, ["heading \"Welcome\" h1", "Read the [docs](e14).", "[e20] button \"Save\" disabled"]);
        assert!(registry.nodes.contains("e14") && registry.nodes.contains("e20"));
        assert_eq!(registry.names["e20"], "Save");
    }

    #[test]
    fn outlines_the_tree_a_servo_page_reports() {
        // Written by tests/servo/verify-servo.mjs from the page /form there.
        let report: Value = serde_json::from_str(include_str!("../tests/fixtures/servo-form-tree.json")).unwrap();
        let (nodes, layout) = from_page(&report);
        let mut registry = Registry::default();
        let lines = build(&nodes, &layout, &mut registry);
        let text = lines.iter().map(|l| format!("{}{}", "  ".repeat(l.depth), l.s)).collect::<Vec<_>>().join("\n");
        println!("{text}");
        assert_eq!(text, include_str!("../tests/fixtures/servo-form-outline.txt").trim_end());
    }

    #[test]
    fn clean_collapses_and_truncates() {
        assert_eq!(clean("  a \n b  ", 10), "a b");
        assert_eq!(clean("abcdef", 4), "abc…");
    }
}
