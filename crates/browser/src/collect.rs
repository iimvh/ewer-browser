//! The `collect` tool: read every item of the page's main list or table, following Next links,
//! Load more buttons and scrolling, then filter and count them.

use crate::{scripts, tab::Tab};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashSet},
    time::{Duration, Instant},
};

type Res<T> = Result<T, String>;

/// Stays under the host's 45 s deadline.
const TIME: Duration = Duration::from_secs(36);

struct Record {
    text: String,
    cells: Option<Vec<String>>,
    page: usize,
}

struct Found {
    records: Vec<(String, Option<Vec<String>>)>,
    skipped: usize,
    header: Option<Vec<String>>,
    lock: Value,
    next: Option<String>,
    more: bool,
    declared: Option<u64>,
}

fn strings(value: &Value) -> Option<Vec<String>> {
    value.as_array().map(|a| a.iter().map(|s| s.as_str().unwrap_or("").to_owned()).collect())
}

fn parse(raw: &Value) -> Found {
    Found {
        records: raw["records"]
            .as_array()
            .map(|a| a.iter().map(|r| (r["text"].as_str().unwrap_or("").to_owned(), strings(&r["cells"]))).collect())
            .unwrap_or_default(),
        skipped: raw["skipped"].as_u64().unwrap_or(0) as usize,
        header: strings(&raw["header"]),
        lock: raw["lock"].clone(),
        next: raw["next"].as_str().map(str::to_owned),
        more: raw["more"] == true,
        declared: raw["declared"].as_u64(),
    }
}

/// The first price (with a currency sign) in `text`, else its first number.
fn number(text: &str) -> Option<f64> {
    let read = |from: usize| -> Option<f64> {
        let rest = &text[from..];
        let start = rest.find(|c: char| c.is_ascii_digit() || c == '-').filter(|_| true)?;
        let tail = &rest[start..];
        let mut end = 0;
        let mut dot = false;
        for (i, c) in tail.char_indices() {
            if c.is_ascii_digit() || c == ',' || (c == '-' && i == 0) || (c == '.' && !dot && tail[i + 1..].starts_with(|d: char| d.is_ascii_digit())) {
                dot |= c == '.';
                end = i + c.len_utf8();
            } else {
                break;
            }
        }
        tail[..end].replace(',', "").parse().ok()
    };
    let sign = text.find(['$', '£', '€']);
    sign.and_then(|i| read(i + text[i..].chars().next().map_or(1, char::len_utf8))).or_else(|| read(0))
}

pub struct Outcome<'a> {
    pub header: Option<Vec<String>>,
    pub pages: usize,
    pub stop: &'a str,
    pub natural: bool,
    pub declared: Option<u64>,
    pub set: String,
    pub skipped: usize,
}

/// Filtering, counting and extremes. Pure, so it needs no page.
fn summarize(records: &[Record], outcome: &Outcome, args: &Value) -> Res<String> {
    let mut column: Option<usize> = None;
    if let Some(wanted) = args["column"].as_str() {
        let header = outcome.header.clone().unwrap_or_default();
        column = header.iter().position(|h| h.to_lowercase().contains(&wanted.to_lowercase()));
        if column.is_none() {
            return Err(format!(
                "No column matches {wanted:?}. Columns: {}",
                if header.is_empty() { "none, this is not a table".to_owned() } else { header.join(" | ") }
            ));
        }
    }
    let value = |r: &Record| match column {
        Some(c) => number(r.cells.as_ref().and_then(|cells| cells.get(c)).map_or("", String::as_str)),
        None => number(&r.text),
    };
    let needle = args["contains"].as_str().map(str::to_lowercase);
    let (min, max) = (args["min"].as_f64(), args["max"].as_f64());
    let filtering = needle.is_some() || min.is_some() || max.is_some();
    let matched: Vec<&Record> = records
        .iter()
        .filter(|r| {
            if needle.as_ref().is_some_and(|n| !r.text.to_lowercase().contains(n)) {
                return false;
            }
            if min.is_none() && max.is_none() {
                return true;
            }
            value(r).is_some_and(|v| min.is_none_or(|m| v >= m) && max.is_none_or(|m| v <= m))
        })
        .collect();
    let total = records.len() as u64;
    let completeness = match (outcome.declared, outcome.natural) {
        (Some(d), _) if d == total => format!("proven: the count equals the total the page states ({d})"),
        (Some(d), _) => format!("partial: the page states {d} results"),
        (None, true) => "likely: nothing on the page offers more items".to_owned(),
        (None, false) => "partial: stopped before the end".to_owned(),
    };
    let first: String = records.first().map(|r| r.text.chars().take(200).collect()).unwrap_or_default();
    let mut lines = vec![
        format!("Collected {} records from {} page(s).", records.len(), outcome.pages),
        format!("Stopped: {}.", outcome.stop),
        format!("Completeness: {completeness}."),
        format!("Record set: {}. First record: {}", outcome.set, json!(first)),
    ];
    if outcome.skipped > 0 {
        lines.push(format!(
            "Warning: {} other elements beside these records have a different shape and were not counted.",
            outcome.skipped
        ));
    }
    if let Some(header) = &outcome.header {
        lines.push(format!("Columns: {}", header.join(" | ")));
    }
    if filtering {
        let mut per_page: BTreeMap<usize, usize> = BTreeMap::new();
        for r in &matched {
            *per_page.entry(r.page).or_default() += 1;
        }
        let spread = per_page.iter().map(|(p, n)| format!("page {p}: {n}")).collect::<Vec<_>>().join(", ");
        lines.push(format!(
            "Matched: {} of {}. Matched per page: {}",
            matched.len(),
            records.len(),
            if spread.is_empty() { "none".to_owned() } else { spread }
        ));
    }
    let shown = |r: &Record| -> String {
        r.cells.as_ref().map_or_else(|| r.text.clone(), |c| c.join(" | ")).chars().take(220).collect()
    };
    let mut numbered: Vec<(f64, &Record)> = matched.iter().filter_map(|r| value(r).map(|v| (v, *r))).collect();
    numbered.sort_by(|a, b| a.0.total_cmp(&b.0));
    if numbered.len() > 1 {
        lines.push(format!("Lowest number: {}", shown(numbered[0].1)));
        lines.push(format!("Highest number: {}", shown(numbered[numbered.len() - 1].1)));
    }
    lines.push(format!(
        "{}{}:",
        if filtering { "Matched records" } else { "Records" },
        if matched.len() > 60 { " (first 60; narrow with contains, column, min or max)" } else { "" }
    ));
    for (i, r) in matched.iter().take(60).enumerate() {
        lines.push(format!("{}. {}", i + 1, shown(r)));
    }
    Ok(lines.join("\n"))
}

impl Tab {
    fn harvest(&self, lock: &Value, press: Option<&str>) -> Res<Found> {
        Ok(parse(&self.evaluate(scripts::HARVEST, &[lock.clone(), press.map_or(Value::Null, |p| json!(p))])?))
    }

    pub fn collect(&self, args: &Value) -> Res<String> {
        let started = Instant::now();
        let max_pages = args["max_pages"].as_u64().unwrap_or(30) as usize;
        let mut all: Vec<Record> = Vec::new();
        let mut visited: HashSet<String> = HashSet::new();
        // Records of the open page by text. The largest number seen at once survives lists that
        // drop old rows, and keeps real duplicates.
        let (mut skipped_here, mut skipped) = (0usize, 0usize);
        let mut here: Vec<(String, Option<Vec<String>>, usize)> = Vec::new();
        let (mut lock, mut header, mut declared) = (Value::Null, None, None);
        let (mut pages, mut quiet, mut natural) = (1usize, 0usize, false);
        let stop: String;
        let merge = |found: &Found, here: &mut Vec<(String, Option<Vec<String>>, usize)>| -> usize {
            let mut counts: Vec<(String, Option<Vec<String>>, usize)> = Vec::new();
            for (text, cells) in &found.records {
                match counts.iter_mut().find(|c| &c.0 == text) {
                    Some(c) => c.2 += 1,
                    None => counts.push((text.clone(), cells.clone(), 1)),
                }
            }
            let mut added = 0;
            for (text, cells, n) in counts {
                match here.iter_mut().find(|h| h.0 == text) {
                    Some(h) if n > h.2 => {
                        added += n - h.2;
                        h.2 = n;
                    }
                    Some(_) => {}
                    None => {
                        added += n;
                        here.push((text, cells, n));
                    }
                }
            }
            added
        };
        self.caption("Collect items");
        self.ready()?;
        let start = self.page_info()?.url;
        loop {
            if self.aborted() {
                return Err("Browser control stopped.".into());
            }
            let found = self.harvest(&lock, None)?;
            if lock.is_null() {
                lock = found.lock.clone();
            }
            header = header.or_else(|| found.header.clone());
            declared = declared.or(found.declared);
            skipped_here = skipped_here.max(found.skipped);
            merge(&found, &mut here);
            if lock.is_null() {
                return Err("No list or table with repeated items on this page.".into());
            }
            if started.elapsed() > TIME {
                stop = "time limit reached".into();
                break;
            }
            if let Some(next) = found.next.clone() {
                if visited.contains(&next) {
                    stop = "the Next link leads to a page already read".into();
                    natural = true;
                    break;
                }
                if pages >= max_pages {
                    stop = "max_pages reached".into();
                    break;
                }
                visited.insert(next.clone());
                skipped += std::mem::take(&mut skipped_here);
                for (text, cells, n) in std::mem::take(&mut here) {
                    for _ in 0..n {
                        all.push(Record { text: text.clone(), cells: cells.clone(), page: pages });
                    }
                }
                let since = Instant::now();
                let result = self.navigate_to(&next)?;
                self.current_frame(result["loaderId"].as_str())?;
                self.settle(since)?;
                self.ready()?;
                pages += 1;
                continue;
            }
            let since = Instant::now();
            self.harvest(&lock, Some(if found.more { "more" } else { "scroll" }))?;
            std::thread::sleep(Duration::from_millis(500));
            self.settle(since)?;
            let again = self.harvest(&lock, None)?;
            if merge(&again, &mut here) > 0 {
                quiet = 0;
                continue;
            }
            quiet += 1;
            if quiet >= if found.more { 1 } else { 2 } {
                stop = if found.more {
                    "the Load more button added nothing"
                } else if !visited.is_empty() {
                    "no further Next link"
                } else {
                    "scrolling added nothing"
                }
                .into();
                natural = true;
                break;
            }
        }
        skipped += skipped_here;
        for (text, cells, n) in here {
            for _ in 0..n {
                all.push(Record { text: text.clone(), cells: cells.clone(), page: pages });
            }
        }
        let set = format!("{} inside {}", lock["child"].as_str().unwrap_or(""), lock["parent"].as_str().unwrap_or(""));
        // A second call must see the whole list again, so leave the tab where the list begins.
        if !visited.is_empty() {
            let since = Instant::now();
            let result = self.navigate_to(&start)?;
            self.current_frame(result["loaderId"].as_str())?;
            self.settle(since)?;
        }
        {
            let mut state = self.state();
            state.outline = None;
            state.last = None;
        }
        let outcome = Outcome { header, pages, stop: &stop, natural, declared, set, skipped };
        Ok(format!("The tab is on the page where the list starts: {start}\n{}", summarize(&all, &outcome, args)?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rows(items: &[(&str, usize)]) -> Vec<Record> {
        items.iter().map(|(t, p)| Record { text: (*t).to_owned(), cells: None, page: *p }).collect()
    }

    fn outcome() -> Outcome<'static> {
        Outcome { header: None, pages: 2, stop: "no further Next link", natural: true, declared: None, set: "li inside ul".into(), skipped: 0 }
    }

    #[test]
    fn numbers_prefer_a_price_and_ignore_thousands_separators() {
        assert_eq!(number("Lenovo 2 units $1,299.50 now"), Some(1299.5));
        assert_eq!(number("12 left, 3 sold"), Some(12.0));
        assert_eq!(number("no digits"), None);
    }

    #[test]
    fn it_filters_counts_and_names_the_extremes() {
        let records = rows(&[("Pen $2", 1), ("Book $12", 1), ("Desk $120", 2), ("Pen case $5", 2)]);
        let out = summarize(&records, &outcome(), &json!({"contains":"pen"})).unwrap();
        assert!(out.contains("Matched: 2 of 4. Matched per page: page 1: 1, page 2: 1"), "{out}");
        let out = summarize(&records, &outcome(), &json!({"min":10})).unwrap();
        assert!(out.contains("Matched: 2 of 4") && out.contains("Highest number: Desk $120"), "{out}");
        assert!(out.contains("Completeness: likely"));
    }

    #[test]
    fn a_declared_total_proves_completeness_and_an_unknown_column_is_an_error() {
        let records = rows(&[("a", 1), ("b", 1)]);
        let mut found = outcome();
        found.declared = Some(2);
        assert!(summarize(&records, &found, &json!({})).unwrap().contains("proven"));
        let err = summarize(&records, &found, &json!({"column":"price"})).unwrap_err();
        assert!(err.contains("not a table"), "{err}");
    }
}
