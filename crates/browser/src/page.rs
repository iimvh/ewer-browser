//! Reading a page: layout facts, the outline, and navigation.

use crate::{
    outline::{self, clean, Line},
    scripts,
    snapshot::{self, Previous, Snapshot, Viewport},
    tab::{Cached, Res, Tab, TOO_LARGE},
};
use std::{
    collections::HashSet,
    time::{Duration, Instant},
};

/// An HTTP(S) address without credentials. Anything else is refused before the engine sees it.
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

    /// Small pages are always read afresh. A slow outline is reused while no observed DOM has
    /// changed, which leaves only closed shadow roots on very large pages unnoticed.
    fn outline_for(&self, info: &PageInfo) -> Res<Vec<Line>> {
        {
            let state = self.state();
            if let Some(c) = &state.outline {
                if c.document == state.committed && c.stamp == info.stamp {
                    return Ok(c.lines.clone());
                }
            }
        }
        let started = Instant::now();
        let (nodes, layout) = self.driver.page_model()?;
        let mut state = self.state();
        state.layout = layout;
        let mut registry = std::mem::take(&mut state.registry);
        let lines = outline::build(&nodes, &state.layout, &mut registry);
        state.registry = registry;
        state.outline = (started.elapsed() >= Duration::from_millis(400))
            .then(|| Cached { document: state.committed, stamp: info.stamp, lines: lines.clone() });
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
}
