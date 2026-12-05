//! The tabs the window shows, kept from the events the browser sends.
use ewer_servo_protocol::Event;
use serde_json::{json, Value};

#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    pub id: u64,
    pub title: String,
    pub url: String,
    pub loading: bool,
}

#[derive(Debug, Default)]
pub struct Tabs {
    rows: Vec<Row>,
    active: Option<u64>,
}

impl Tabs {
    /// Take an event in. True when something the window shows has changed.
    pub fn apply(&mut self, event: &Event) -> bool {
        let before = (self.rows.clone(), self.active);
        match event {
            Event::Opened { tab, url, .. } => {
                let id = u64::from(*tab);
                if !self.rows.iter().any(|r| r.id == id) {
                    self.rows.push(Row { id, title: String::new(), url: url.clone(), loading: false });
                }
                // The browser shows a new tab at once.
                self.active = Some(id);
            }
            Event::Closed { tab } | Event::Crashed { tab, .. } => {
                let id = u64::from(*tab);
                self.rows.retain(|r| r.id != id);
                if self.active == Some(id) {
                    self.active = self.rows.last().map(|r| r.id);
                }
            }
            Event::LoadStarted { tab } => self.with(*tab, |r| r.loading = true),
            Event::UrlChanged { tab, url } => self.with(*tab, |r| r.url = url.clone()),
            Event::TitleChanged { tab, title } => self.with(*tab, |r| r.title = title.clone()),
            Event::LoadComplete { tab, url, title } => self.with(*tab, |r| {
                r.loading = false;
                r.url = url.clone();
                r.title = title.clone();
            }),
            _ => {}
        }
        (self.rows.clone(), self.active) != before
    }

    /// The user chose a tab.
    pub fn show(&mut self, id: u64) {
        if self.rows.iter().any(|r| r.id == id) {
            self.active = Some(id);
        }
    }

    fn with(&mut self, tab: impl Into<u64>, change: impl FnOnce(&mut Row)) {
        let id = tab.into();
        if let Some(row) = self.rows.iter_mut().find(|r| r.id == id) {
            change(row);
        }
    }

    #[cfg(test)]
    pub fn active(&self) -> Option<u64> {
        self.active
    }

    pub fn json(&self, notice: Option<&str>) -> Value {
        let rows: Vec<Value> =
            self.rows.iter().map(|r| json!({"id":r.id,"title":r.title,"url":r.url,"loading":r.loading})).collect();
        let mut message = json!({"type":"tabs","tabs":rows,"active":self.active});
        if let Some(notice) = notice {
            message["notice"] = json!(notice);
        }
        message
    }
}

/// What a person typed in the address bar, as an address to load: a full address stays as it
/// is, something that looks like a site gets `https://`, and anything else is searched for.
pub fn address(typed: &str) -> String {
    let typed = typed.trim();
    let has_scheme = typed.split_once("://").is_some_and(|(scheme, _)| {
        !scheme.is_empty() && scheme.chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c))
    }) || typed.starts_with("about:")
        || typed.starts_with("data:");
    if has_scheme {
        return typed.to_owned();
    }
    let host = typed.split(['/', '?', '#']).next().unwrap_or("");
    let site = !typed.contains(char::is_whitespace)
        && (host.contains('.') || host.starts_with("localhost") || host.starts_with("127.0.0.1"))
        && !host.starts_with('.')
        && !host.ends_with('.');
    if site {
        let local = host.starts_with("localhost") || host.starts_with("127.0.0.1");
        return format!("{}://{typed}", if local { "http" } else { "https" });
    }
    let mut query = String::new();
    for byte in typed.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => query.push(byte as char),
            b' ' => query.push('+'),
            other => query.push_str(&format!("%{other:02X}")),
        }
    }
    format!("https://duckduckgo.com/?q={query}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn opened(tab: u32) -> Event {
        Event::Opened { tab, opener: None, url: String::new() }
    }

    #[test]
    fn a_new_tab_is_shown_and_closing_it_shows_the_one_before() {
        let mut tabs = Tabs::default();
        assert!(tabs.apply(&opened(1)));
        assert!(tabs.apply(&opened(2)));
        assert_eq!(tabs.active(), Some(2));
        tabs.show(1);
        assert_eq!(tabs.active(), Some(1));
        assert!(tabs.apply(&Event::Closed { tab: 1 }));
        assert_eq!(tabs.active(), Some(2));
        assert!(tabs.apply(&Event::Closed { tab: 2 }));
        assert_eq!(tabs.active(), None);
        assert!(!tabs.apply(&Event::Closed { tab: 2 }), "closing a tab twice changed something");
    }

    #[test]
    fn loads_update_the_row_and_an_unknown_tab_is_ignored() {
        let mut tabs = Tabs::default();
        tabs.apply(&opened(3));
        assert!(tabs.apply(&Event::LoadStarted { tab: 3 }));
        assert!(!tabs.apply(&Event::LoadStarted { tab: 3 }), "the same news changed the window twice");
        tabs.apply(&Event::LoadComplete { tab: 3, url: "https://a.b/".into(), title: "A".into() });
        let json = tabs.json(None);
        assert_eq!(json["tabs"][0], json!({"id":3,"title":"A","url":"https://a.b/","loading":false}));
        assert!(!tabs.apply(&Event::TitleChanged { tab: 9, title: "x".into() }));
    }

    #[test]
    fn typed_text_becomes_an_address_or_a_search() {
        assert_eq!(address("https://a.b/c"), "https://a.b/c");
        assert_eq!(address("  example.com/page "), "https://example.com/page");
        assert_eq!(address("localhost:3000"), "http://localhost:3000");
        assert_eq!(address("about:blank"), "about:blank");
        assert_eq!(address("servo browser"), "https://duckduckgo.com/?q=servo+browser");
        assert_eq!(address("what is 1+1?"), "https://duckduckgo.com/?q=what+is+1%2B1%3F");
        assert_eq!(address("a.b c"), "https://duckduckgo.com/?q=a.b+c", "a sentence with a dot is not a site");
    }
}
