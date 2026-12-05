//! The chat window.

mod shell;
mod sheet;

use super::{
    markdown,
    model::{Message, Model},
    slash::Suggestion,
    theme,
};
use sheet::{Kind, Sheet};
use shell::TabView;
use crate::backend::Backend;
use crate::bridge::location::{self, Need};
use eframe::egui::{self, Align, Color32, Key, Layout, Modifiers, RichText, Sense, Stroke, Ui};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{mpsc::Receiver, Arc},
};

/// The question asked before the browser may keep logins: where the profile lives.
struct Prompt {
    need: Need,
    path: String,
    error: Option<String>,
    /// The folder dialog runs on its own thread so the window keeps drawing.
    picking: Option<Receiver<Option<PathBuf>>>,
}

impl Prompt {
    fn new(need: Need) -> Prompt {
        let path = match &need {
            Need::Choice => location::default(),
            Need::Reach(path) => path.clone(),
        };
        Prompt { need, path: path.display().to_string(), error: None, picking: None }
    }
}

const EXAMPLES: [&str; 3] = [
    "Open github.com/trending and summarize the top 5 repos",
    "Find the “tokio” crate on docs.rs and report its latest version",
    "Open en.wikipedia.org and read today’s featured article",
];

pub struct App {
    model: Model,
    backend: Arc<Backend>,
    events: Receiver<Value>,
    input: String,
    /// Step groups (by the index of their first message) and results the user opened.
    expanded: HashSet<usize>,
    open_results: HashSet<String>,
    /// Options picked in a question that has not been sent yet, by message index and question.
    picks: HashMap<(usize, String), Vec<String>>,
    folders_open: bool,
    history_open: bool,
    sheet: Option<Sheet>,
    path_input: String,
    stick: bool,
    focus_input: bool,
    /// Move the text cursor to the end of the message on the next frame.
    cursor_to_end: bool,
    /// The `/` menu: the entry chosen, whether it was closed with Esc, and the text it was made for.
    slash_index: usize,
    slash_closed: bool,
    slash_text: String,
    slash_scroll: bool,
    slash_hover: bool,
    location: Option<Prompt>,
    // The browser inside the window.
    chat_open: bool,
    pickers_open: bool,
    tabs: Vec<TabView>,
    active_tab: Option<u64>,
    address: String,
    address_of: Option<(Option<u64>, String)>,
    address_editing: bool,
    /// Where Servo's window was last put, in pixels, so it moves only when the page area does.
    placed: Option<[i32; 4]>,
    notice: Option<String>,
    window_given: bool,
}

impl App {
    pub fn new(model: Model, backend: Arc<Backend>, events: Receiver<Value>) -> App {
        let app = App::blank(model, backend, events);
        #[cfg(debug_assertions)]
        let app = app.previewed();
        app
    }

    /// Debug builds only: open on a given screen so it can be photographed without clicking.
    /// `ZIC_PREVIEW` is `slash`, `skills` or `mcp`.
    #[cfg(debug_assertions)]
    fn previewed(mut self) -> App {
        match std::env::var("ZIC_PREVIEW").as_deref() {
            Ok("slash") => self.input = "/".into(),
            Ok("skills") => self.open_sheet(Kind::Skills),
            Ok("mcp") => self.open_sheet(Kind::Mcp),
            _ => {}
        }
        self
    }

    fn blank(model: Model, backend: Arc<Backend>, events: Receiver<Value>) -> App {
        App {
            model,
            backend,
            events,
            input: String::new(),
            expanded: HashSet::new(),
            open_results: HashSet::new(),
            picks: HashMap::new(),
            folders_open: false,
            history_open: false,
            sheet: None,
            path_input: String::new(),
            stick: true,
            focus_input: true,
            cursor_to_end: false,
            slash_index: 0,
            slash_closed: false,
            slash_text: String::new(),
            slash_scroll: false,
            slash_hover: false,
            location: location::need().map(Prompt::new),
            chat_open: true,
            pickers_open: false,
            tabs: Vec::new(),
            active_tab: None,
            address: String::new(),
            address_of: None,
            address_editing: false,
            placed: None,
            notice: None,
            window_given: false,
        }
    }

    fn status(&self) -> (Color32, String) {
        let chat = &self.model.chat;
        if chat.agents.is_empty() {
            return (theme::TEXT_3, "Checking…".into());
        }
        match self.model.agent() {
            Some(agent) if agent.loading => (theme::TEXT_3, format!("Loading {} models…", agent.label)),
            Some(agent) if !agent.available => (theme::TEXT_3, format!("{} CLI not found", agent.label)),
            Some(agent) if chat.running => (theme::TEXT, format!("{} is working", agent.label)),
            Some(agent) => (theme::TEXT, format!("Ready · {}", agent.label)),
            None => (theme::TEXT_3, "No agent available".into()),
        }
    }

    fn header(&mut self, ui: &mut Ui) {
        ui.horizontal(|ui| {
            let logo = logo(ui.ctx());
            ui.image((logo.id(), egui::vec2(32.0, 32.0)));
            ui.vertical(|ui| {
                ui.spacing_mut().item_spacing.y = 0.0;
                ui.label(RichText::new("Zic Chat").size(15.0).strong());
                let (colour, text) = self.status();
                ui.horizontal(|ui| {
                    let (dot, _) = ui.allocate_exact_size(egui::vec2(8.0, 8.0), Sense::hover());
                    ui.painter().circle_filled(dot.center(), 3.0, colour);
                    ui.label(RichText::new(text).size(12.0).color(theme::TEXT_2));
                });
            });
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let busy = self.model.working();
                if ui.add_enabled(!busy, egui::Button::new("New chat")).clicked() {
                    self.model.new_chat();
                }
                if ui.add_enabled(!busy, egui::Button::new("History")).clicked() {
                    self.history_open = true;
                }
            });
        });
    }

    fn folders(&mut self, ui: &mut Ui) {
        let name = self.model.selected().map(|w| w.name.clone());
        let busy = self.model.working() || self.model.is_running();
        ui.horizontal(|ui| {
            let label = match &name {
                Some(name) => format!("{name}   ·   workspace"),
                None => "No workspace selected   ·   Browser-only chat".to_owned(),
            };
            let response = ui.add(egui::Button::new(RichText::new(format!("      {label}")).size(12.5)).min_size(egui::vec2(0.0, 30.0)));
            caret(ui, response.rect.left_center() + egui::vec2(14.0, 0.0), self.folders_open);
            if response.clicked() {
                self.folders_open = !self.folders_open;
            }
            if ui.add_enabled(!busy, egui::Button::new("Add folder")).clicked() {
                self.model.pick_workspace();
            }
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if ui.button("MCP").clicked() {
                    self.open_sheet(Kind::Mcp);
                }
                if ui.button("Skills").clicked() {
                    self.open_sheet(Kind::Skills);
                }
            });
        });
        if self.folders_open {
            egui::Frame::new().fill(theme::SURFACE).stroke(theme::line()).corner_radius(12).inner_margin(10).show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.label(RichText::new("Saved folders").size(12.0).color(theme::TEXT_2));
                let mut choose = None;
                let mut remove = None;
                for item in &self.model.workspaces {
                    ui.horizontal(|ui| {
                        let current = self.model.chat.workspace_id.as_deref() == Some(item.id.as_str());
                        if ui.add_enabled(!busy, egui::Button::selectable(current, item.name.as_str())).on_hover_text(item.path.as_str()).clicked() {
                            choose = Some(item.id.clone());
                        }
                        if ui.add_enabled(!busy, egui::Button::new("Remove")).clicked() {
                            remove = Some(item.id.clone());
                        }
                    });
                }
                if self.model.workspaces.is_empty() {
                    ui.label(RichText::new("No folders yet. Add one to let the agent work on your code.").color(theme::TEXT_3));
                }
                if self.model.workspace_path {
                    ui.horizontal(|ui| {
                        ui.add(egui::TextEdit::singleline(&mut self.path_input).hint_text("/path/to/folder").desired_width(ui.available_width() - 70.0));
                        if ui.add_enabled(!busy, egui::Button::new("Open")).clicked() {
                            let path = std::mem::take(&mut self.path_input);
                            self.model.enter_workspace(&path);
                        }
                    });
                }
                if self.model.chat.workspace_id.is_some() && ui.add_enabled(!busy, egui::Button::new("Browser chat")).clicked() {
                    self.model.select_workspace(None);
                    self.folders_open = false;
                }
                if let Some(id) = choose {
                    self.model.select_workspace(Some(&id));
                    self.folders_open = false;
                }
                if let Some(id) = remove {
                    self.model.remove_workspace(&id);
                }
            });
        }
        let notice = self.model.workspace_error.as_ref().or(self.model.workspace_issue.as_ref()).map(|i| i.message.clone());
        if let Some(message) = notice {
            ui.add_space(4.0);
            egui::Frame::new().fill(theme::SURFACE).stroke(theme::line_strong()).corner_radius(10).inner_margin(8).show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.label(RichText::new(message).size(12.5).color(theme::TEXT));
            });
        }
    }

    fn empty(&mut self, ui: &mut Ui) {
        ui.add_space(40.0);
        ui.vertical_centered(|ui| {
            ui.label(RichText::new("Give your agent a task").size(22.0).strong());
            ui.add_space(4.0);
            ui.label(RichText::new("Ask the agent to work in a browser it controls. Every action shows in the chat.").color(theme::TEXT_2));
        });
        ui.add_space(18.0);
        for example in EXAMPLES {
            let width = ui.available_width();
            if ui.add_sized([width, 36.0], egui::Button::new(RichText::new(example).size(13.0)).corner_radius(12)).clicked() {
                self.input = example.to_owned();
                self.focus_input = true;
            }
        }
    }

    fn log(&mut self, ui: &mut Ui) {
        let messages = self.model.chat.messages.clone();
        let running = self.model.chat.running;
        if messages.is_empty() {
            self.empty(ui);
            return;
        }
        let mut index = 0;
        while index < messages.len() {
            match &messages[index] {
                Message::Tool { .. } => {
                    let start = index;
                    while index < messages.len() && matches!(messages[index], Message::Tool { .. }) {
                        index += 1;
                    }
                    let live = running && index == messages.len();
                    self.steps(ui, start, &messages[start..index], live);
                    continue;
                }
                Message::User { text } => {
                    ui.add_space(6.0);
                    ui.with_layout(Layout::top_down(Align::Min), |ui| {
                        egui::Frame::new().fill(theme::RAISED).stroke(theme::line()).corner_radius(14).inner_margin(10).show(ui, |ui| {
                            ui.set_max_width(ui.available_width());
                            ui.add(egui::Label::new(RichText::new(text.as_str()).size(13.5)).selectable(true));
                        });
                    });
                }
                Message::Assistant { text, .. } => {
                    ui.add_space(6.0);
                    markdown::show(ui, text);
                }
                Message::Notice { text } => {
                    ui.add_space(4.0);
                    ui.vertical_centered(|ui| ui.label(RichText::new(text.as_str()).size(12.0).color(theme::TEXT_3)));
                }
                Message::Error { text } => {
                    ui.add_space(6.0);
                    egui::Frame::new().fill(theme::SURFACE).stroke(theme::line_strong()).corner_radius(10).inner_margin(9).show(ui, |ui| {
                        ui.set_width(ui.available_width());
                        ui.add(egui::Label::new(RichText::new(text.as_str()).size(13.0)).selectable(true));
                    });
                }
                Message::Meta { model, effort, ms, cost, context } => {
                    let mut parts = vec![model.clone()];
                    if let Some(effort) = effort {
                        parts.push(effort.clone());
                    }
                    if let Some(ms) = ms {
                        parts.push(format!("{:.1}s", *ms as f64 / 1000.0));
                    }
                    if let Some(cost) = cost.filter(|c| *c > 0.0) {
                        parts.push(format!("${cost:.4}"));
                    }
                    if let Some((used, window)) = context {
                        parts.push(super::model::context_share(*used, *window));
                    }
                    ui.label(RichText::new(parts.join(" · ")).size(11.5).color(theme::TEXT_3));
                }
                Message::Question { .. } => self.question(ui, index, &messages[index]),
            }
            index += 1;
        }
        if running && !matches!(messages.last(), Some(Message::Assistant { closed: false, .. } | Message::Tool { .. })) {
            let waiting = messages.iter().any(|m| matches!(m, Message::Question { state, .. } if state == "pending"));
            if !waiting {
                ui.add_space(6.0);
                ui.horizontal(|ui| {
                    ui.add(egui::Spinner::new().size(14.0).color(theme::TEXT_2));
                    ui.label(RichText::new("Thinking…").color(theme::TEXT_2));
                });
            }
        }
    }

    fn steps(&mut self, ui: &mut Ui, start: usize, tools: &[Message], live: bool) {
        let open = self.expanded.contains(&start);
        ui.add_space(4.0);
        egui::Frame::new().fill(theme::SURFACE).stroke(theme::line()).corner_radius(12).inner_margin(8).show(ui, |ui| {
            ui.set_width(ui.available_width());
            let last = tools.last();
            let head = match (live, last) {
                (true, Some(tool)) => step_label(tool),
                _ => format!("{} step{}", tools.len(), if tools.len() == 1 { "" } else { "s" }),
            };
            let failed = tools.iter().filter(|t| matches!(t, Message::Tool { state, .. } if state == "error")).count();
            ui.horizontal(|ui| {
                if live {
                    ui.add(egui::Spinner::new().size(12.0).color(theme::TEXT_2));
                }
                let response = ui.add(egui::Button::new(RichText::new(format!("     {head}")).size(12.5)).frame(false));
                caret(ui, response.rect.left_center() + egui::vec2(8.0, 0.0), open);
                if response.clicked() {
                    if open {
                        self.expanded.remove(&start);
                    } else {
                        self.expanded.insert(start);
                    }
                }
                if failed > 0 {
                    ui.label(RichText::new(format!("{failed} failed")).size(11.5).color(theme::TEXT_3));
                }
            });
            if !open {
                return;
            }
            for tool in tools {
                let Message::Tool { id, name, state, result, input, exit_code } = tool else { continue };
                ui.horizontal(|ui| {
                    mark(ui, state);
                    ui.label(RichText::new(verb(name)).size(12.5).strong());
                    let target = tool_target(name, input, result.as_deref());
                    if !target.is_empty() {
                        // Cut at the edge of the chat: a long address must not make the chat wider.
                        ui.add(egui::Label::new(RichText::new(clip(&target, 200)).size(12.5).color(theme::TEXT_2)).truncate()).on_hover_text(&target);
                    }
                });
                let shown = self.open_results.contains(id);
                let has_text = result.as_ref().is_some_and(|r| !r.is_empty());
                if has_text || name == "command_execution" {
                    ui.horizontal(|ui| {
                        ui.add_space(22.0);
                        let label = if shown { "Hide result" } else { "Show result" };
                        if ui.add(egui::Button::new(RichText::new(label).size(11.5).color(theme::TEXT_3)).frame(false)).clicked() {
                            if shown {
                                self.open_results.remove(id);
                            } else {
                                self.open_results.insert(id.clone());
                            }
                        }
                    });
                    if shown {
                        let mut parts = Vec::new();
                        if name == "command_execution" {
                            parts.extend(input["command"].as_str().map(str::to_owned));
                        }
                        if let Some(code) = exit_code {
                            parts.push(format!("Exit code {code}"));
                        }
                        parts.extend(result.clone());
                        let text = parts.join("\n");
                        egui::Frame::new().fill(theme::BG).corner_radius(8).inner_margin(8).show(ui, |ui| {
                            egui::ScrollArea::vertical().id_salt(id).max_height(220.0).show(ui, |ui| {
                                ui.set_width(ui.available_width());
                                ui.add(egui::Label::new(RichText::new(clip(&text, 6000)).monospace().size(12.0)).selectable(true));
                            });
                        });
                    }
                }
            }
        });
    }

    fn question(&mut self, ui: &mut Ui, index: usize, message: &Message) {
        let Message::Question { id, kind, title, questions, plan, state, answers } = message else { return };
        let pending = state == "pending";
        let is_plan = kind.as_deref() == Some("plan");
        let heading = title.clone().unwrap_or_else(|| {
            match kind.as_deref() {
                Some("plan") => "Plan",
                Some("permission") => "Permission",
                _ => "Question",
            }
            .to_owned()
        });
        ui.add_space(6.0);
        egui::Frame::new().fill(theme::SURFACE).stroke(theme::line_strong()).corner_radius(12).inner_margin(10).show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(RichText::new(heading).strong());
            if let Some(plan) = plan.as_ref().filter(|_| is_plan) {
                markdown::show(ui, plan);
            }
            let list = questions.as_array().cloned().unwrap_or_default();
            for question in &list {
                let qid = question["id"].to_string().trim_matches('"').to_owned();
                let multiple = question["multiple"] == true;
                ui.add_space(4.0);
                ui.label(RichText::new(question["prompt"].as_str().unwrap_or("")).size(13.0));
                if multiple && pending {
                    ui.label(RichText::new("Pick one or more.").size(11.5).color(theme::TEXT_3));
                }
                let chosen: Vec<String> = if pending {
                    self.picks.get(&(index, qid.clone())).cloned().unwrap_or_default()
                } else {
                    answers
                        .as_array()
                        .and_then(|a| a.iter().find(|a| a["question"] == qid.as_str()))
                        .and_then(|a| a["options"].as_array())
                        .map(|o| o.iter().filter_map(|x| x.as_str().map(str::to_owned)).collect())
                        .unwrap_or_default()
                };
                for option in question["options"].as_array().cloned().unwrap_or_default() {
                    let oid = option["id"].to_string().trim_matches('"').to_owned();
                    let label = option["label"].as_str().unwrap_or("");
                    let on = chosen.contains(&oid);
                    if ui.add_enabled(pending, egui::Button::selectable(on, label)).clicked() {
                        let mut next = chosen.clone();
                        if !multiple {
                            next = vec![oid];
                        } else if on {
                            next.retain(|o| *o != oid);
                        } else {
                            next.push(oid);
                        }
                        self.picks.insert((index, qid.clone()), next);
                    }
                }
            }
            if pending {
                ui.add_space(6.0);
                ui.horizontal(|ui| {
                    let answers: Vec<(String, Vec<String>)> = list
                        .iter()
                        .map(|q| {
                            let qid = q["id"].to_string().trim_matches('"').to_owned();
                            let picked = self.picks.get(&(index, qid.clone())).cloned().unwrap_or_default();
                            (qid, picked)
                        })
                        .collect();
                    let ready = is_plan || answers.iter().all(|(_, o)| !o.is_empty());
                    if ui.add_enabled(ready, primary(if is_plan { "Approve" } else { "Send answer" })).clicked() {
                        self.model.answer(id, answers, false);
                    }
                    if ui.button("Skip").clicked() {
                        self.model.answer(id, Vec::new(), true);
                    }
                });
            } else {
                ui.label(RichText::new(state.as_str()).size(11.5).color(theme::TEXT_3));
            }
        });
    }

    fn composer(&mut self, ui: &mut Ui) {
        let shown = egui::Frame::new().fill(theme::SURFACE).stroke(theme::line()).corner_radius(16).inner_margin(10).show(ui, |ui| {
            ui.set_width(ui.available_width());
            let id = egui::Id::NULL.with("composer-input");
            let focused = ui.ctx().memory(|m| m.has_focus(id));
            let editable = self.model.agent().is_some_and(|a| a.available);
            let blocked = !editable || self.model.is_running() || self.model.working();
            // Typing changes what the menu offers and brings the first choice back.
            if self.input != self.slash_text {
                self.slash_text = self.input.clone();
                self.slash_index = 0;
                self.slash_closed = false;
            }
            if !blocked && self.input.trim_start().starts_with('/') {
                self.model.ensure_library();
            }
            let items = if blocked || self.slash_closed || !(focused || self.slash_hover) {
                Vec::new()
            } else {
                self.model.suggestions(&self.input)
            };
            self.slash_index = self.slash_index.min(items.len().saturating_sub(1));
            let mut chosen = None;
            if focused && !items.is_empty() {
                let (up, down, tab, escape) = ui.input_mut(|i| {
                    (
                        i.consume_key(Modifiers::NONE, Key::ArrowUp),
                        i.consume_key(Modifiers::NONE, Key::ArrowDown),
                        i.consume_key(Modifiers::NONE, Key::Tab),
                        i.consume_key(Modifiers::NONE, Key::Escape),
                    )
                });
                if up || down {
                    let len = items.len();
                    self.slash_index = if up { (self.slash_index + len - 1) % len } else { (self.slash_index + 1) % len };
                    self.slash_scroll = true;
                }
                if escape {
                    self.slash_closed = true;
                }
                if tab {
                    chosen = Some(self.slash_index);
                }
            }
            let mut submit = focused && ui.input_mut(|i| i.consume_key(Modifiers::NONE, Key::Enter));
            if submit && !items.is_empty() {
                chosen = Some(self.slash_index);
                submit = false;
            }
            let hint = if editable { "Ask the agent…  Type / for commands" } else { "No agent CLI is available" };
            let edit = egui::TextEdit::multiline(&mut self.input)
                .id(id)
                .hint_text(hint)
                .desired_rows(2)
                .desired_width(f32::INFINITY)
                .frame(egui::Frame::NONE)
                .lock_focus(true);
            ui.add_enabled(editable, edit);
            if self.focus_input {
                ui.memory_mut(|m| m.request_focus(id));
                self.focus_input = false;
            }
            if std::mem::take(&mut self.cursor_to_end) {
                if let Some(mut state) = egui::TextEdit::load_state(ui.ctx(), id) {
                    let end = egui::text::CCursor::new(self.input.chars().count());
                    state.cursor.set_char_range(Some(egui::text::CCursorRange::one(end)));
                    state.store(ui.ctx(), id);
                }
            }
            ui.add_space(4.0);
            if ui.available_width() < 470.0 {
                // A narrow chat: one chip says what answers, and opens the three pickers.
                let summary = self.summary();
                ui.horizontal(|ui| {
                    let colour = if self.pickers_open { theme::TEXT } else { theme::MID };
                    let chip = egui::Button::new(RichText::new(summary).size(12.0).color(colour)).frame(false);
                    if ui.add(chip).on_hover_text("Agent, model and effort").clicked() {
                        self.pickers_open = !self.pickers_open;
                    }
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| self.send_or_stop(ui, submit));
                });
                if self.pickers_open {
                    ui.horizontal_wrapped(|ui| self.toolbar(ui));
                }
            } else {
                ui.horizontal(|ui| {
                    self.toolbar(ui);
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| self.send_or_stop(ui, submit));
                });
            }
            (items, chosen)
        });
        let (items, mut chosen) = shown.inner;
        if let Some(index) = self.slash_menu(ui, shown.response.rect, &items) {
            chosen = Some(index);
        }
        if let Some(item) = chosen.and_then(|i| items.get(i)) {
            self.apply(item);
        }
    }

    /// "Codex CLI · gpt-5.6-luna · low", what the next message goes to.
    fn summary(&self) -> String {
        let chat = &self.model.chat;
        let agent = self.model.offered().iter().find(|a| a.name == chat.agent).map_or(chat.agent.clone(), |a| a.label.clone());
        let mut parts = vec![agent, chat.model.clone()];
        parts.extend(chat.effort.clone());
        parts.join(" \u{00B7} ")
    }

    fn send_or_stop(&mut self, ui: &mut Ui, submit: bool) {
        if self.model.is_running() {
            if ui.add(egui::Button::new(RichText::new("Stop").strong())).clicked() {
                self.model.stop();
            }
        } else {
            let can = self.model.can_send() && !self.input.trim().is_empty();
            let clicked = ui.add_enabled(can || self.input.trim().starts_with('/'), primary("Send")).clicked();
            if clicked || (submit && !self.input.trim().is_empty()) {
                self.send();
            }
        }
    }

    /// The `/` menu above the composer. Returns the entry the mouse clicked.
    fn slash_menu(&mut self, ui: &mut Ui, composer: egui::Rect, items: &[Suggestion]) -> Option<usize> {
        self.slash_hover = false;
        if items.is_empty() {
            return None;
        }
        let mut clicked = None;
        let scroll = std::mem::take(&mut self.slash_scroll);
        let area = egui::Area::new(egui::Id::NULL.with("slash-menu"))
            .order(egui::Order::Foreground)
            .pivot(egui::Align2::LEFT_BOTTOM)
            .fixed_pos(composer.left_top() - egui::vec2(0.0, 6.0))
            .show(ui.ctx(), |ui| {
                egui::Frame::new().fill(theme::SURFACE).stroke(theme::line_strong()).corner_radius(12).inner_margin(6).show(ui, |ui| {
                    ui.set_width(composer.width() - 14.0);
                    egui::ScrollArea::vertical().max_height(230.0).auto_shrink([false, true]).show(ui, |ui| {
                        for (index, item) in items.iter().enumerate() {
                            let (rect, response) = ui.allocate_exact_size(egui::vec2(ui.available_width(), 32.0), Sense::click());
                            if index == self.slash_index {
                                ui.painter().rect_filled(rect, 8, theme::RAISED);
                                if scroll {
                                    response.scroll_to_me(None);
                                }
                            } else if response.hovered() {
                                ui.painter().rect_filled(rect, 8, theme::SURFACE.gamma_multiply(1.6));
                            }
                            let painter = ui.painter_at(rect);
                            let name = painter.text(
                                egui::pos2(rect.left() + 10.0, rect.center().y + 2.0),
                                egui::Align2::LEFT_CENTER,
                                &item.value,
                                egui::FontId::monospace(12.5),
                                theme::TEXT,
                            );
                            let after = name.right() + 12.0;
                            painter.text(
                                egui::pos2(after, rect.center().y),
                                egui::Align2::LEFT_CENTER,
                                clip(&item.description, 90),
                                egui::FontId::proportional(12.0),
                                theme::TEXT_3,
                            );
                            if response.clicked() {
                                clicked = Some(index);
                            }
                        }
                    });
                });
            });
        // Clicking the menu takes focus from the box, so the menu stays while the pointer is on it.
        self.slash_hover = ui.input(|i| i.pointer.hover_pos()).is_some_and(|p| area.response.rect.contains(p));
        clicked
    }

    /// Take a suggestion: finish the text for the user to add to, or send it.
    fn apply(&mut self, item: &Suggestion) {
        if item.complete {
            self.input = format!("{} ", item.value);
            self.cursor_to_end = true;
            self.focus_input = true;
        } else {
            self.input.clear();
            self.submit(item.value.clone());
        }
    }

    fn send(&mut self) {
        let text = std::mem::take(&mut self.input);
        self.submit(text);
    }

    /// Cursor's `/resume` and `/mcp` open a page here. Anything else goes to the model.
    fn submit(&mut self, text: String) {
        if self.model.chat.agent == "cursor" {
            match text.trim().to_lowercase().as_str() {
                "/resume" => {
                    self.history_open = true;
                    return;
                }
                "/mcp" => {
                    self.open_sheet(Kind::Mcp);
                    return;
                }
                _ => {}
            }
        }
        let context = self.backend.context(&self.model.chat.id);
        self.model.send(&text, context);
        self.stick = true;
        self.focus_input = true;
    }

    fn toolbar(&mut self, ui: &mut Ui) {
        let enabled = !self.model.is_running() && !self.model.working();
        let offered: Vec<(String, String)> = self.model.offered().iter().map(|a| (a.name.clone(), a.label.clone())).collect();
        let current = self.model.chat.agent.clone();
        let (mut agent, mut model, mut effort) = (current.clone(), self.model.chat.model.clone(), self.model.chat.effort.clone());
        let label = offered.iter().find(|(n, _)| *n == current).map_or(current.clone(), |(_, l)| l.clone());
        ui.add_enabled_ui(enabled, |ui| {
            egui::ComboBox::from_id_salt("agent").selected_text(label).width(90.0).show_ui(ui, |ui| {
                for (name, text) in &offered {
                    ui.selectable_value(&mut agent, name.clone(), text.as_str());
                }
            });
            let models = self.model.agent().map(|a| a.models.clone()).unwrap_or_default();
            egui::ComboBox::from_id_salt("model").selected_text(model.clone()).width(130.0).show_ui(ui, |ui| {
                for m in &models {
                    ui.selectable_value(&mut model, m.id.clone(), m.id.as_str());
                }
            });
            let efforts = models.iter().find(|m| m.id == model).map(|m| m.efforts.clone()).unwrap_or_default();
            if !efforts.is_empty() {
                egui::ComboBox::from_id_salt("effort")
                    .selected_text(effort.clone().unwrap_or_else(|| "Default".into()))
                    .width(90.0)
                    .show_ui(ui, |ui| {
                        ui.selectable_value(&mut effort, None, "Default");
                        for e in &efforts {
                            ui.selectable_value(&mut effort, Some(e.clone()), e.as_str());
                        }
                    });
            }
        });
        if agent != current || model != self.model.chat.model || effort != self.model.chat.effort {
            self.model.settings(&agent, &model, effort.as_deref());
        }
    }

    fn history(&mut self, ui: &mut Ui) {
        if !self.history_open {
            return;
        }
        let now = super::store::now_ms();
        let busy = self.model.working() || self.model.is_running();
        let (mut open, mut delete) = (None, None);
        let response = egui::Modal::new(egui::Id::NULL.with("history")).show(ui.ctx(), |ui| {
            ui.set_width(ui.available_width().min(440.0));
            ui.label(RichText::new("History").size(16.0).strong());
            ui.add_space(6.0);
            if self.model.history.is_empty() {
                ui.label(RichText::new("Finished chats appear here.").color(theme::TEXT_3));
            }
            egui::ScrollArea::vertical().max_height(380.0).show(ui, |ui| {
                for entry in &self.model.history {
                    egui::Frame::new().fill(theme::RAISED).corner_radius(10).inner_margin(8).show(ui, |ui| {
                        ui.set_width(ui.available_width());
                        ui.horizontal(|ui| {
                            ui.vertical(|ui| {
                                ui.set_max_width(ui.available_width() - 150.0);
                                ui.add(egui::Label::new(RichText::new(clip(&entry.title, 70)).size(13.0)).truncate());
                                let place = entry.workspace_name.clone().unwrap_or_else(|| "Browser".into());
                                ui.label(
                                    RichText::new(format!("{} · {} · {}", place, entry.model, ago(now, entry.updated_at)))
                                        .size(11.5)
                                        .color(theme::TEXT_3),
                                );
                            });
                            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                if ui.add_enabled(!busy, egui::Button::new("Delete")).clicked() {
                                    delete = Some(entry.id.clone());
                                }
                                if ui.add_enabled(!busy, primary("Open")).clicked() {
                                    open = Some(entry.id.clone());
                                }
                            });
                        });
                    });
                    ui.add_space(4.0);
                }
            });
            ui.add_space(8.0);
            ui.button("Close").clicked()
        });
        if let Some(id) = open {
            self.model.open_history(&id);
            self.history_open = false;
            self.stick = true;
        }
        if let Some(id) = delete {
            self.model.delete_history(&id);
        }
        if response.inner || response.should_close() {
            self.history_open = false;
        }
    }

    fn location_prompt(&mut self, ui: &mut Ui) {
        let Some(prompt) = self.location.as_mut() else { return };
        if let Some(picking) = &prompt.picking {
            match picking.try_recv() {
                Ok(chosen) => {
                    prompt.picking = None;
                    if let Some(path) = chosen {
                        prompt.path = path.display().to_string();
                        prompt.error = None;
                    }
                }
                Err(std::sync::mpsc::TryRecvError::Empty) => ui.ctx().request_repaint_after(std::time::Duration::from_millis(100)),
                Err(_) => prompt.picking = None,
            }
        }
        let (title, text) = match &prompt.need {
            Need::Choice => (
                "Where should Zic keep your profile?",
                "Your logins and site data are stored here, so you stay signed in. Files are encrypted for your Windows account where Windows allows it.".to_owned(),
            ),
            Need::Reach(path) => (
                "Zic cannot find your profile",
                format!(
                    "It was in {}. If that is on a drive that is not plugged in, connect it and press Continue. Choosing another folder starts without your logins.",
                    path.display()
                ),
            ),
        };
        let mut chosen = false;
        let mut pick = false;
        egui::Modal::new(egui::Id::NULL.with("location")).show(ui.ctx(), |ui| {
            ui.set_width(380.0);
            ui.label(RichText::new(title).size(16.0).strong());
            ui.add_space(6.0);
            ui.label(RichText::new(text).color(theme::TEXT_2));
            ui.add_space(10.0);
            ui.add(egui::TextEdit::singleline(&mut prompt.path).desired_width(f32::INFINITY));
            if let Some(error) = &prompt.error {
                ui.add_space(4.0);
                ui.label(RichText::new(error).color(theme::TEXT_2));
            }
            ui.add_space(12.0);
            ui.horizontal(|ui| {
                chosen = ui.add(primary("Continue")).clicked();
                pick = ui.add_enabled(prompt.picking.is_none(), egui::Button::new("Choose…")).clicked();
            });
        });
        if pick {
            let (send, receive) = std::sync::mpsc::channel();
            prompt.picking = Some(receive);
            std::thread::spawn(move || {
                let _ = send.send(crate::workspace::pick_folder().ok().flatten());
            });
        }
        if chosen {
            match location::choose(Path::new(prompt.path.trim())) {
                Ok(()) => self.location = None,
                Err(e) => prompt.error = Some(e),
            }
        }
    }

    fn confirmation(&mut self, ui: &mut Ui) {
        let Some(confirm) = self.model.confirm.clone() else { return };
        let (title, text, action) = if confirm.remove {
            ("Remove folder", "Removing this folder ends the current chat. Its messages are not kept.", "Remove and start a new chat")
        } else {
            ("Start a new chat", "Changing the folder starts a new chat. The current messages are not kept.", "Start new chat")
        };
        let response = egui::Modal::new(egui::Id::NULL.with("confirm")).show(ui.ctx(), |ui| {
            ui.set_width(320.0);
            ui.label(RichText::new(title).size(16.0).strong());
            ui.add_space(6.0);
            ui.label(RichText::new(text).color(theme::TEXT_2));
            ui.add_space(12.0);
            let mut answer = None;
            ui.horizontal(|ui| {
                if ui.add(primary(action)).clicked() {
                    answer = Some(true);
                }
                if ui.button("Cancel").clicked() {
                    answer = Some(false);
                }
            });
            answer
        });
        let answer = response.inner.or(response.should_close().then_some(false));
        if let Some(accept) = answer {
            self.model.resolve_confirm(accept);
        }
    }
}

impl eframe::App for App {
    fn logic(&mut self, _ctx: &egui::Context, _frame: &mut eframe::Frame) {
        while let Ok(event) = self.events.try_recv() {
            if event["type"] == "tabs" {
                self.apply_tabs(&event);
            } else {
                self.model.on_backend(&event);
            }
        }
        self.model.flush();
    }

    fn ui(&mut self, ui: &mut Ui, frame: &mut eframe::Frame) {
        self.give_window(frame);
        let was = self.model.chat.messages.len();
        if self.backend.embeds() {
            self.shell(ui);
        } else {
            self.classic(ui);
        }
        self.confirmation(ui);
        self.location_prompt(ui);
        self.history(ui);
        self.sheet(ui);
        if self.model.chat.messages.len() != was || self.model.is_running() || self.backend.embeds() {
            ui.ctx().request_repaint_after(std::time::Duration::from_millis(100));
        }
    }
}

impl App {
    /// The chat alone, for a browser that has its own window.
    fn classic(&mut self, ui: &mut Ui) {
        egui::Panel::top("top").frame(egui::Frame::new().fill(theme::BG).inner_margin(egui::Margin::symmetric(14, 10))).show(ui, |ui| {
            self.header(ui);
            ui.add_space(6.0);
            self.folders(ui);
        });
        egui::Panel::bottom("bottom").frame(egui::Frame::new().fill(theme::BG).inner_margin(egui::Margin::symmetric(14, 10))).show(ui, |ui| {
            self.composer(ui);
        });
        egui::CentralPanel::default().frame(egui::Frame::new().fill(theme::BG).inner_margin(egui::Margin::symmetric(14, 0))).show(ui, |ui| {
            let scroll = egui::ScrollArea::vertical().auto_shrink([false, false]).stick_to_bottom(self.stick);
            let output = scroll.show(ui, |ui| {
                ui.set_width(ui.available_width());
                self.log(ui);
                ui.add_space(12.0);
            });
            // Following the newest message stops when the user scrolls up, and resumes at the end.
            let max = (output.content_size.y - output.inner_rect.height()).max(0.0);
            self.stick = output.state.clamped_offset().y >= max - 4.0;
        });
    }
}

/// A small triangle: pointing down when open, right when closed.
fn caret(ui: &Ui, at: egui::Pos2, open: bool) {
    let points = if open {
        vec![at + egui::vec2(-4.0, -2.0), at + egui::vec2(4.0, -2.0), at + egui::vec2(0.0, 3.0)]
    } else {
        vec![at + egui::vec2(-2.0, -4.0), at + egui::vec2(-2.0, 4.0), at + egui::vec2(3.0, 0.0)]
    };
    ui.painter().add(egui::Shape::convex_polygon(points, theme::TEXT_2, Stroke::NONE));
}

fn primary(text: &str) -> egui::Button<'static> {
    egui::Button::new(RichText::new(text.to_owned()).color(theme::INK).strong())
        .fill(Color32::from_rgb(235, 235, 240))
        .stroke(Stroke::new(1.0, Color32::WHITE))
}

fn mark(ui: &mut Ui, state: &str) {
    let (rect, _) = ui.allocate_exact_size(egui::vec2(14.0, 14.0), Sense::hover());
    let c = rect.center();
    let painter = ui.painter();
    match state {
        "ok" => {
            painter.line_segment([c + egui::vec2(-4.0, 0.0), c + egui::vec2(-1.0, 3.0)], Stroke::new(1.8, theme::TEXT));
            painter.line_segment([c + egui::vec2(-1.0, 3.0), c + egui::vec2(4.5, -3.5)], Stroke::new(1.8, theme::TEXT));
        }
        "error" => {
            painter.line_segment([c + egui::vec2(-3.5, -3.5), c + egui::vec2(3.5, 3.5)], Stroke::new(1.8, theme::TEXT_3));
            painter.line_segment([c + egui::vec2(-3.5, 3.5), c + egui::vec2(3.5, -3.5)], Stroke::new(1.8, theme::TEXT_3));
        }
        _ => {
            painter.circle_stroke(c, 4.5, Stroke::new(1.5, theme::TEXT_2));
        }
    }
}

/// How long ago, in the units a person reads.
fn ago(now: u64, then: u64) -> String {
    let seconds = now.saturating_sub(then) / 1000;
    match seconds {
        0..=59 => "just now".to_owned(),
        60..=3599 => format!("{} min ago", seconds / 60),
        3600..=86399 => format!("{} h ago", seconds / 3600),
        _ => format!("{} d ago", seconds / 86400),
    }
}

fn clip(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_owned();
    }
    let mut cut: String = text.chars().take(max - 1).collect();
    cut.push('…');
    cut
}

fn verb(name: &str) -> String {
    match name {
        "open_tab" => "Open page",
        "snapshot" => "Read page",
        "click" => "Click",
        "hover" => "Hover",
        "fill" => "Enter",
        "select_option" => "Select",
        "press_key" => "Press key",
        "scroll" => "Scroll",
        "screenshot" => "Take screenshot",
        "navigate" => "Navigate",
        "close_tab" => "Close tab",
        "list_tabs" => "List tabs",
        "upload_file" => "Upload file",
        "batch" => "Run steps",
        "ask_user" => "Ask you",
        "command_execution" => "Run command",
        "file_change" => "Edit file",
        other => return other.to_owned(),
    }
    .to_owned()
}

/// The head of a running group reads as an action in progress.
fn step_label(tool: &Message) -> String {
    let Message::Tool { name, input, result, .. } = tool else { return String::new() };
    let target = tool_target(name, input, result.as_deref());
    let (with, without) = match name.as_str() {
        "open_tab" => ("Opening", "Opening page"),
        "snapshot" => ("Reading", "Reading page"),
        "click" => ("Clicking", "Clicking"),
        "hover" => ("Hovering over", "Hovering"),
        "fill" => ("Entering", "Entering text"),
        "select_option" => ("Selecting", "Selecting"),
        "press_key" => ("Pressing", "Pressing a key"),
        "scroll" => ("Scrolling", "Scrolling"),
        "screenshot" => ("Capturing", "Taking a screenshot"),
        "navigate" => ("Going to", "Navigating"),
        "close_tab" => ("Closing", "Closing tab"),
        "list_tabs" => ("Listing", "Listing tabs"),
        "ask_user" => ("Asking", "Asking you"),
        "upload_file" => ("Uploading", "Uploading a file"),
        "batch" => ("Running", "Running steps"),
        "command_execution" => ("Running", "Running a command"),
        "file_change" => ("Editing", "Editing files"),
        other => return if target.is_empty() { other.to_owned() } else { format!("{other} {target}") },
    };
    if target.is_empty() {
        without.to_owned()
    } else {
        clip(&format!("{with} {target}"), 70)
    }
}

fn tool_target(name: &str, input: &Value, result: Option<&str>) -> String {
    let text = |key: &str| input[key].as_str().unwrap_or("").to_owned();
    match name {
        "command_execution" => return text("command"),
        "file_change" => {
            let changes = input["changes"].as_array().cloned().unwrap_or_default();
            let first = changes.first().and_then(|c| c["path"].as_str()).unwrap_or("").to_owned();
            return if changes.len() > 1 { format!("{first} +{}", changes.len() - 1) } else { first };
        }
        "fill" => {
            let submit = if input["submit"] == true { " + Enter" } else { "" };
            return format!("“{}”{submit} into {}", text("value"), text("uid"));
        }
        "select_option" => return format!("“{}” in {}", text("value"), text("uid")),
        "batch" => return format!("{} steps", input["steps"].as_array().map_or(0, Vec::len)),
        "snapshot" if input["find"].is_string() => return format!("find “{}”", text("find")),
        "scroll" => {
            return match input["uid"].as_str() {
                Some(uid) => format!("to {uid}"),
                None => {
                    let pixels = input["pixels"].as_i64().unwrap_or(0);
                    format!("{} {}px", if pixels > 0 { "down" } else { "up" }, pixels.abs())
                }
            };
        }
        _ => {}
    }
    // Element actions report the element's name on the first line of their result.
    if matches!(name, "click" | "hover") {
        if let Some(line) = result.and_then(|r| r.lines().next()) {
            if let Some(rest) = line.split_once(' ').map(|(_, rest)| rest) {
                let mut stream = serde_json::Deserializer::from_str(rest).into_iter::<String>();
                if let Some(Ok(label)) = stream.next() {
                    return format!("“{label}”");
                }
            }
        }
    }
    let url = text("url");
    let url = url.trim_start_matches("https://").trim_start_matches("http://").to_owned();
    [url, text("key"), text("uid")].into_iter().find(|s| !s.is_empty()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn steps_are_described_by_what_they_did() {
        assert_eq!(tool_target("open_tab", &json!({"url":"https://example.com/a"}), None), "example.com/a");
        assert_eq!(tool_target("fill", &json!({"value":"x","uid":"e5","submit":true}), None), "“x” + Enter into e5");
        assert_eq!(tool_target("scroll", &json!({"pixels":-300}), None), "up 300px");
        assert_eq!(tool_target("click", &json!({"uid":"e9"}), Some("click \"Sign in\" (e9) done.")), "“Sign in”");
        assert_eq!(tool_target("batch", &json!({"steps":[{"tool":"click","uid":"e1"},{"tool":"press_key","key":"Enter"}]}), None), "2 steps");
        assert_eq!(verb("snapshot"), "Read page");
        assert_eq!(verb("something_else"), "something_else");
    }

    #[test]
    fn ages_read_in_whole_units() {
        assert_eq!(ago(10_000, 9_000), "just now");
        assert_eq!(ago(3_600_000, 0), "1 h ago");
        assert_eq!(ago(200_000, 0), "3 min ago");
        assert_eq!(ago(3 * 86_400_000, 0), "3 d ago");
    }

    #[test]
    fn clipping_marks_the_cut() {
        assert_eq!(clip("abcdef", 4), "abc…");
        assert_eq!(clip("abc", 4), "abc");
    }
}

/// The Zic mark as a texture, made once and kept in the context.
fn logo(ctx: &egui::Context) -> egui::TextureHandle {
    let id = egui::Id::NULL.with("zic-logo");
    if let Some(texture) = ctx.data(|data| data.get_temp::<egui::TextureHandle>(id)) {
        return texture;
    }
    let icon = super::icon::data(128);
    let image = egui::ColorImage::from_rgba_unmultiplied([128, 128], &icon.rgba);
    let texture = ctx.load_texture("zic-logo", image, egui::TextureOptions::LINEAR);
    ctx.data_mut(|data| data.insert_temp(id, texture.clone()));
    texture
}
