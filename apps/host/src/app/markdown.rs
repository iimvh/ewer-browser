//! Markdown in an agent's reply: headings, lists, tables, quotes, code and links. Images show
//! as links and HTML as text, as in the side panel before it.

use super::theme;
use eframe::egui::{self, Color32, RichText, Ui};
use pulldown_cmark::{Alignment, Event, HeadingLevel, Options, Parser, Tag, TagEnd};

/// A piece of inline text with the style it carries.
#[derive(Clone, Default)]
struct Run {
    text: String,
    bold: bool,
    italic: bool,
    code: bool,
    link: Option<String>,
}

/// A block that has been read but not yet drawn.
enum Block {
    Paragraph(Vec<Run>),
    Heading(u8, Vec<Run>),
    Code(String),
    Rule,
    Quote(Vec<Block>),
    List { ordered: Option<u64>, items: Vec<Vec<Block>> },
    Table { head: Vec<Vec<Run>>, rows: Vec<Vec<Vec<Run>>>, align: Vec<Alignment> },
}

/// Containers being filled while their contents are read.
enum Open {
    Quote(Vec<Block>),
    List { ordered: Option<u64>, items: Vec<Vec<Block>> },
    Item(Vec<Block>),
}

fn parse(text: &str) -> Vec<Block> {
    let options = Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS;
    let (mut root, mut stack): (Vec<Block>, Vec<Open>) = (Vec::new(), Vec::new());
    let (mut inline, mut style) = (Vec::<Run>::new(), Run::default());
    let mut code: Option<String> = None;
    let mut heading: Option<u8> = None;
    let mut table: Option<(Vec<Alignment>, Vec<Vec<Run>>, Vec<Vec<Vec<Run>>>, Vec<Vec<Run>>, bool)> = None;

    fn place(root: &mut Vec<Block>, stack: &mut [Open], block: Block) {
        match stack.last_mut() {
            Some(Open::Quote(blocks)) | Some(Open::Item(blocks)) => blocks.push(block),
            _ => root.push(block),
        }
    }
    fn flush(inline: &mut Vec<Run>, root: &mut Vec<Block>, stack: &mut [Open]) {
        if !inline.is_empty() {
            place(root, stack, Block::Paragraph(std::mem::take(inline)));
        }
    }

    for event in Parser::new_ext(text, options) {
        match event {
            Event::Start(tag) => match tag {
                Tag::Paragraph => {}
                Tag::Heading { level, .. } => {
                    flush(&mut inline, &mut root, &mut stack);
                    heading = Some(match level {
                        HeadingLevel::H1 => 1,
                        HeadingLevel::H2 => 2,
                        HeadingLevel::H3 => 3,
                        _ => 4,
                    });
                }
                Tag::BlockQuote(_) => {
                    flush(&mut inline, &mut root, &mut stack);
                    stack.push(Open::Quote(Vec::new()));
                }
                Tag::CodeBlock(_) => {
                    flush(&mut inline, &mut root, &mut stack);
                    code = Some(String::new());
                }
                Tag::List(start) => {
                    flush(&mut inline, &mut root, &mut stack);
                    stack.push(Open::List { ordered: start, items: Vec::new() });
                }
                Tag::Item => stack.push(Open::Item(Vec::new())),
                Tag::Emphasis => style.italic = true,
                Tag::Strong => style.bold = true,
                Tag::Link { dest_url, .. } => style.link = Some(dest_url.to_string()),
                Tag::Image { dest_url, .. } => {
                    style.link = Some(dest_url.to_string());
                    inline.push(Run { text: "image: ".into(), ..Run::default() });
                }
                Tag::Table(align) => table = Some((align, Vec::new(), Vec::new(), Vec::new(), true)),
                Tag::TableHead | Tag::TableRow | Tag::TableCell => {}
                _ => {}
            },
            Event::End(tag) => match tag {
                TagEnd::Paragraph => flush(&mut inline, &mut root, &mut stack),
                TagEnd::Heading(_) => {
                    if let Some(level) = heading.take() {
                        place(&mut root, &mut stack, Block::Heading(level, std::mem::take(&mut inline)));
                    }
                }
                TagEnd::BlockQuote(_) => {
                    flush(&mut inline, &mut root, &mut stack);
                    if let Some(Open::Quote(blocks)) = stack.pop() {
                        place(&mut root, &mut stack, Block::Quote(blocks));
                    }
                }
                TagEnd::CodeBlock => {
                    if let Some(text) = code.take() {
                        place(&mut root, &mut stack, Block::Code(text.trim_end_matches('\n').to_owned()));
                    }
                }
                TagEnd::List(_) => {
                    if let Some(Open::List { ordered, items }) = stack.pop() {
                        place(&mut root, &mut stack, Block::List { ordered, items });
                    }
                }
                TagEnd::Item => {
                    flush(&mut inline, &mut root, &mut stack);
                    if let Some(Open::Item(blocks)) = stack.pop() {
                        if let Some(Open::List { items, .. }) = stack.last_mut() {
                            items.push(blocks);
                        }
                    }
                }
                TagEnd::Emphasis => style.italic = false,
                TagEnd::Strong => style.bold = false,
                TagEnd::Link | TagEnd::Image => style.link = None,
                TagEnd::TableCell => {
                    if let Some((_, head, rows, row, is_head)) = &mut table {
                        let _ = (head, rows, is_head);
                        row.push(std::mem::take(&mut inline));
                    }
                }
                TagEnd::TableHead => {
                    if let Some((_, head, _, row, is_head)) = &mut table {
                        *head = std::mem::take(row);
                        *is_head = false;
                    }
                }
                TagEnd::TableRow => {
                    if let Some((_, _, rows, row, _)) = &mut table {
                        rows.push(std::mem::take(row));
                    }
                }
                TagEnd::Table => {
                    if let Some((align, head, rows, _, _)) = table.take() {
                        place(&mut root, &mut stack, Block::Table { head, rows, align });
                    }
                }
                _ => {}
            },
            Event::Text(text) => match &mut code {
                Some(buffer) => buffer.push_str(&text),
                None => inline.push(Run { text: text.to_string(), ..style.clone() }),
            },
            Event::Code(text) => inline.push(Run { text: text.to_string(), code: true, ..style.clone() }),
            Event::Html(text) | Event::InlineHtml(text) => inline.push(Run { text: text.to_string(), ..style.clone() }),
            Event::SoftBreak => inline.push(Run { text: " ".into(), ..style.clone() }),
            Event::HardBreak => inline.push(Run { text: "\n".into(), ..style.clone() }),
            Event::Rule => {
                flush(&mut inline, &mut root, &mut stack);
                place(&mut root, &mut stack, Block::Rule);
            }
            Event::TaskListMarker(done) => inline.push(Run { text: if done { "☑ " } else { "☐ " }.into(), ..Run::default() }),
            _ => {}
        }
    }
    flush(&mut inline, &mut root, &mut stack);
    root
}

fn rich(run: &Run, size: f32, strong: bool) -> RichText {
    let mut text = RichText::new(run.text.as_str()).size(size);
    if run.code {
        text = text.monospace().background_color(theme::RAISED).color(theme::TEXT);
    } else {
        text = text.color(theme::TEXT);
    }
    if run.bold || strong {
        text = text.strong();
    }
    if run.italic {
        text = text.italics();
    }
    text
}

/// Only web links open; a model's reply must not launch other things.
fn safe(url: &str) -> bool {
    url.starts_with("https://") || url.starts_with("http://")
}

fn inline(ui: &mut Ui, runs: &[Run], size: f32, strong: bool) {
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing.x = 0.0;
        for run in runs {
            match &run.link {
                Some(url) if safe(url) => {
                    ui.hyperlink_to(rich(run, size, strong).underline(), url);
                }
                Some(_) => {
                    ui.label(rich(run, size, strong).underline());
                }
                None => {
                    ui.label(rich(run, size, strong));
                }
            }
        }
    });
}

fn draw(ui: &mut Ui, blocks: &[Block], size: f32) {
    for (i, block) in blocks.iter().enumerate() {
        if i > 0 {
            ui.add_space(6.0);
        }
        match block {
            Block::Paragraph(runs) => inline(ui, runs, size, false),
            Block::Heading(level, runs) => {
                let scale = match level {
                    1 => 1.5,
                    2 => 1.3,
                    3 => 1.15,
                    _ => 1.05,
                };
                inline(ui, runs, size * scale, true);
            }
            Block::Code(text) => {
                egui::Frame::new().fill(theme::SURFACE).stroke(theme::line()).corner_radius(8).inner_margin(10).show(ui, |ui| {
                    ui.set_width(ui.available_width());
                    egui::ScrollArea::horizontal().id_salt(text.as_ptr() as usize).show(ui, |ui| {
                        ui.add(egui::Label::new(RichText::new(text.as_str()).monospace().size(size - 1.0).color(theme::TEXT)).extend());
                    });
                });
            }
            Block::Rule => {
                ui.separator();
            }
            Block::Quote(inner) => {
                ui.horizontal(|ui| {
                    let (rect, _) = ui.allocate_exact_size(egui::vec2(3.0, 0.0), egui::Sense::hover());
                    let start = rect.min;
                    ui.vertical(|ui| {
                        ui.add_space(0.0);
                        draw(ui, inner, size);
                        let bottom = ui.min_rect().bottom();
                        ui.painter().line_segment(
                            [egui::pos2(start.x + 1.0, ui.min_rect().top()), egui::pos2(start.x + 1.0, bottom)],
                            egui::Stroke::new(2.0, theme::TEXT_3),
                        );
                    });
                });
            }
            Block::List { ordered, items } => {
                for (n, item) in items.iter().enumerate() {
                    ui.horizontal_top(|ui| {
                        let marker = match ordered {
                            Some(start) => format!("{}.", start + n as u64),
                            None => "•".to_owned(),
                        };
                        ui.add_sized([22.0, 0.0], egui::Label::new(RichText::new(marker).size(size).color(theme::TEXT_2)));
                        ui.vertical(|ui| draw(ui, item, size));
                    });
                }
            }
            Block::Table { head, rows, align } => {
                egui::ScrollArea::horizontal().id_salt(("table", i, head.len())).show(ui, |ui| {
                    egui::Grid::new(("grid", i, head.len(), rows.len())).striped(true).spacing([14.0, 6.0]).show(ui, |ui| {
                        let cell = |ui: &mut Ui, runs: &[Run], strong: bool, column: usize| {
                            let right = matches!(align.get(column), Some(Alignment::Right));
                            ui.with_layout(egui::Layout::top_down(if right { egui::Align::Max } else { egui::Align::Min }), |ui| {
                                // A cell keeps to one line, so the grid sizes the column to fit it.
                                ui.horizontal(|ui| {
                                    ui.spacing_mut().item_spacing.x = 0.0;
                                    for run in runs {
                                        ui.add(egui::Label::new(rich(run, size - 1.0, strong)).wrap_mode(egui::TextWrapMode::Extend));
                                    }
                                });
                            });
                        };
                        for (c, runs) in head.iter().enumerate() {
                            cell(ui, runs, true, c);
                        }
                        ui.end_row();
                        for row in rows {
                            for (c, runs) in row.iter().enumerate() {
                                cell(ui, runs, false, c);
                            }
                            ui.end_row();
                        }
                    });
                });
            }
        }
    }
}

pub fn show(ui: &mut Ui, text: &str) {
    ui.scope(|ui| {
        ui.visuals_mut().hyperlink_color = Color32::from_rgb(0xf6, 0xf6, 0xf7);
        draw(ui, &parse(text), 13.5);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_block_kinds_an_agent_writes() {
        let blocks = parse("# Title\n\nSome **bold** and `code` with a [link](https://a.test).\n\n- one\n- two\n\n1. first\n\n> quoted\n\n```\nlet x = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n");
        let kinds: Vec<&str> = blocks
            .iter()
            .map(|b| match b {
                Block::Heading(..) => "heading",
                Block::Paragraph(_) => "paragraph",
                Block::List { ordered: None, .. } => "bullets",
                Block::List { .. } => "numbers",
                Block::Quote(_) => "quote",
                Block::Code(_) => "code",
                Block::Table { .. } => "table",
                Block::Rule => "rule",
            })
            .collect();
        assert_eq!(kinds, ["heading", "paragraph", "bullets", "numbers", "quote", "code", "table"]);
        let Block::Paragraph(runs) = &blocks[1] else { panic!() };
        assert!(runs.iter().any(|r| r.bold && r.text == "bold"));
        assert!(runs.iter().any(|r| r.code && r.text == "code"));
        assert!(runs.iter().any(|r| r.link.as_deref() == Some("https://a.test")));
        let Block::Table { head, rows, .. } = &blocks[6] else { panic!() };
        assert_eq!((head.len(), rows.len(), rows[0].len()), (2, 1, 2));
    }

    #[test]
    fn only_web_links_are_followed() {
        assert!(safe("https://a.test") && safe("http://a.test"));
        assert!(!safe("file:///c:/x") && !safe("javascript:alert(1)") && !safe("ms-settings:"));
    }
}
