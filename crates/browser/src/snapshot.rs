//! Fitting an outline into the token budget, rendering it, and describing what changed.

use crate::outline::{Kind, Layout, Line};
use std::collections::{HashMap, HashSet};

/// About 5.5k tokens. Pages above this are trimmed around the viewport.
pub const BUDGET: usize = 20000;

pub struct Viewport {
    pub y: f64,
    pub height: f64,
}

fn cost(line: &Line) -> usize {
    line.s.chars().count() + line.depth * 2 + 1
}

/// Cut long text lines. Returns the lines to keep when the outline is over budget, or `None`
/// when everything fits.
///
/// Everything near the viewport is kept first, then interactive elements and landmarks by
/// distance from its centre, then text, always together with their ancestors.
pub fn fit_budget(lines: &mut [Line], layout: &Layout, view: &Viewport) -> Option<HashSet<usize>> {
    for line in lines.iter_mut() {
        if line.kind == Kind::Text && line.s.chars().count() > 160 {
            line.s = line.s.chars().take(159).collect::<String>() + "…";
        }
    }
    if lines.iter().map(cost).sum::<usize>() <= BUDGET {
        return None;
    }
    let (from, to, center) = (view.y - view.height * 0.5, view.y + view.height * 1.5, view.y + view.height / 2.0);
    let mut y = 0.0;
    let mut ranked: Vec<(usize, u8, f64)> = lines
        .iter()
        .enumerate()
        .map(|(i, line)| {
            if let Some(top) = line.id.and_then(|id| layout.top.get(&id)) {
                y = *top;
            }
            let near = y >= from && y <= to;
            (i, if near { 0 } else if line.kind == Kind::Text { 2 } else { 1 }, (y - center).abs())
        })
        .collect();
    ranked.sort_by(|a, b| a.1.cmp(&b.1).then(a.2.total_cmp(&b.2)));
    let mut keep = HashSet::new();
    let mut used = 0usize;
    for (i, _, _) in ranked {
        let mut chain = Vec::new();
        let mut j = i as i64;
        while j >= 0 && !keep.contains(&(j as usize)) {
            chain.push(j as usize);
            j = lines[j as usize].parent;
        }
        // Each kept run after a gap also pays for one "…" marker.
        let price: usize = chain.iter().map(|&j| cost(&lines[j])).sum::<usize>() + chain.len() * 2;
        if used + price > BUDGET {
            if used as f64 > BUDGET as f64 * 0.97 {
                break;
            }
            continue;
        }
        used += price;
        keep.extend(chain);
    }
    Some(keep)
}

pub fn render(lines: &[Line], keep: Option<&HashSet<usize>>) -> Vec<String> {
    let mut out = Vec::new();
    let mut skipped = false;
    for (i, line) in lines.iter().enumerate() {
        if keep.is_some_and(|k| !k.contains(&i)) {
            skipped = true;
            continue;
        }
        if skipped {
            out.push(format!("{}…", "  ".repeat(line.depth)));
            skipped = false;
        }
        out.push(format!("{}{}", "  ".repeat(line.depth), line.s));
    }
    if skipped {
        out.push("…".into());
    }
    out
}

/// Lines that contain `query`, up to 60, each with its ancestors. Returns the text to show.
pub fn find(lines: &[Line], query: &str) -> String {
    let query = query.to_lowercase();
    let mut keep = HashSet::new();
    let mut matches = 0;
    for (i, line) in lines.iter().enumerate() {
        if matches >= 60 || !line.s.to_lowercase().contains(&query) {
            continue;
        }
        matches += 1;
        let mut j = i as i64;
        while j >= 0 && !keep.contains(&(j as usize)) {
            keep.insert(j as usize);
            j = lines[j as usize].parent;
        }
    }
    let quoted = serde_json::to_string(&query).unwrap_or_default();
    if matches == 0 {
        return format!("No element contains {quoted}.");
    }
    format!("{}{} matches for {quoted}:\n{}", matches, if matches >= 60 { "+" } else { "" }, render(lines, Some(&keep)).join("\n"))
}

/// What the previous report on this tab showed.
pub struct Previous {
    pub url: String,
    pub lines: Vec<String>,
}

pub struct Snapshot {
    pub header: Vec<String>,
    pub url: String,
    pub lines: Vec<String>,
    pub text: String,
}

/// Describe an action's effect: the whole outline on a new URL, otherwise only what changed.
pub fn report(headline: &str, snap: &Snapshot, previous: Option<&Previous>, whole: bool) -> String {
    let lead = if headline.is_empty() { String::new() } else { format!("{headline}\n") };
    let Some(previous) = previous.filter(|p| !whole && p.url == snap.url) else {
        return format!("{lead}{}", snap.text);
    };
    let mut counts: HashMap<&str, usize> = HashMap::new();
    for line in &previous.lines {
        *counts.entry(line).or_default() += 1;
    }
    let mut added: Vec<&str> = Vec::new();
    for line in &snap.lines {
        match counts.get_mut(line.as_str()) {
            Some(n) if *n > 0 => *n -= 1,
            _ => {
                if !line.trim_start().starts_with('…') {
                    added.push(line);
                }
            }
        }
    }
    let removed: usize = counts.values().sum();
    let header = snap.header.join("\n");
    if added.is_empty() && removed == 0 {
        return format!("{lead}{header}\nNo change in the page outline.");
    }
    if added.len() + removed > (snap.lines.len() as f64 * 0.5).max(12.0) as usize {
        return format!("{lead}{}", snap.text);
    }
    format!(
        "{lead}{header}\nChanged: {} lines added, {removed} removed. New or changed lines:\n{}",
        added.len(),
        added.join("\n")
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(depth: usize, parent: i64, kind: Kind, s: &str) -> Line {
        Line { depth, parent, kind, s: s.into(), id: None }
    }

    #[test]
    fn render_marks_gaps() {
        let lines = vec![line(0, -1, Kind::Struct, "a"), line(1, 0, Kind::Text, "b"), line(0, -1, Kind::Struct, "c")];
        let keep: HashSet<usize> = [0, 2].into();
        assert_eq!(render(&lines, Some(&keep)), ["a", "…", "c"]);
        assert_eq!(render(&lines, None), ["a", "  b", "c"]);
    }

    #[test]
    fn find_keeps_ancestors() {
        let lines = vec![line(0, -1, Kind::Struct, "form"), line(1, 0, Kind::Act, "[e1] button \"Save\""), line(0, -1, Kind::Struct, "x")];
        let text = find(&lines, "save");
        assert!(text.starts_with("1 matches"), "{text}");
        assert!(text.contains("form") && text.contains("Save"));
        assert_eq!(find(&lines, "nope"), "No element contains \"nope\".");
    }

    fn snap(lines: &[&str]) -> Snapshot {
        let lines: Vec<String> = lines.iter().map(|s| s.to_string()).collect();
        let header = vec!["Page: t".to_owned(), "URL: u".to_owned()];
        Snapshot { text: [header.clone(), lines.clone()].concat().join("\n"), header, url: "u".into(), lines }
    }

    #[test]
    fn report_reads_only_the_difference() {
        let before = snap(&["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n"]);
        let previous = Previous { url: "u".into(), lines: before.lines.clone() };
        let mut after = before.lines.clone();
        after.push("NEW".into());
        let after = snap(&after.iter().map(String::as_str).collect::<Vec<_>>());
        let text = report("Clicked.", &after, Some(&previous), false);
        assert!(text.contains("1 lines added, 0 removed") && text.ends_with("NEW"), "{text}");
        assert!(report("", &before, Some(&previous), false).ends_with("No change in the page outline."));
        assert!(report("", &before, Some(&previous), true).contains("\na\n"));
    }
}
