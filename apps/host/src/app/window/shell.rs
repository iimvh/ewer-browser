//! The window with the browser inside it: folders on the left, the chat beside them, and the tabs,
//! address bar and page on the rest. Servo draws the page in a window of its own that sits in
//! the page area; everything around it is drawn here.
use super::{App, Kind};
use crate::app::{
    icons::{self, Icon},
    theme,
};
use eframe::egui::{
    self, text::LayoutJob, Align, Align2, Color32, CornerRadius, FontId, Frame, Layout, Pos2, Rect, RichText, Sense, Stroke, TextFormat, Ui,
    vec2,
};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use serde_json::{json, Value};

/// A tab as the window draws it.
#[derive(Clone, Debug, Default)]
pub struct TabView {
    pub id: u64,
    pub title: String,
    pub url: String,
    pub loading: bool,
}

const TAB_WIDTH: f32 = 200.0;
const TAB_HEIGHT: f32 = 32.0;

fn top_corners(radius: u8) -> CornerRadius {
    CornerRadius { nw: radius, ne: radius, sw: 0, se: 0 }
}

/// A square button that shows an icon; true when it was clicked. It is told apart by where it
/// is as well as by its tip, because many tabs share "Close tab".
fn icon_button(ui: &mut Ui, area: Rect, icon: Icon, size: f32, tip: &str, colour: Color32, enabled: bool) -> bool {
    let sense = if enabled { Sense::click() } else { Sense::hover() };
    let response = ui.interact(area, ui.scope_id().with(("icon", tip, area.min.x.round() as i32, area.min.y.round() as i32)), sense).on_hover_text(tip);
    if enabled && response.hovered() {
        ui.painter().rect_filled(area, 8, Color32::from_white_alpha(18));
    }
    icons::paint(ui.painter(), Rect::from_center_size(area.center(), vec2(size, size)), icon, colour);
    enabled && response.clicked()
}

/// `text` on one line that ends in … where it does not fit.
fn one_line(ui: &Ui, text: &str, font: FontId, colour: Color32, width: f32) -> std::sync::Arc<egui::Galley> {
    let mut job = LayoutJob::single_section(text.to_owned(), TextFormat { font_id: font, color: colour, ..Default::default() });
    job.wrap.max_width = width;
    job.wrap.max_rows = 1;
    job.wrap.break_anywhere = true;
    ui.fonts_mut(|fonts| fonts.layout_job(job))
}

impl App {
    /// Tell the browser which window it lives in, once the window exists.
    pub(super) fn give_window(&mut self, frame: &eframe::Frame) {
        if self.window_given {
            return;
        }
        if let Ok(handle) = frame.window_handle() {
            if let RawWindowHandle::Win32(handle) = handle.as_raw() {
                self.backend.set_window(handle.hwnd.get());
                self.window_given = true;
            }
        }
    }

    /// The tabs changed: the list, which one is shown, and anything the browser has to say.
    pub(super) fn apply_tabs(&mut self, event: &Value) {
        self.tabs = event["tabs"]
            .as_array()
            .map(|rows| {
                rows.iter()
                    .map(|r| TabView {
                        id: r["id"].as_u64().unwrap_or(0),
                        title: r["title"].as_str().unwrap_or("").to_owned(),
                        url: r["url"].as_str().unwrap_or("").to_owned(),
                        loading: r["loading"].as_bool().unwrap_or(false),
                    })
                    .collect()
            })
            .unwrap_or_default();
        self.active_tab = event["active"].as_u64();
        if let Some(notice) = event["notice"].as_str() {
            self.notice = Some(notice.to_owned());
        }
    }

    fn browser_action(&self, action: &str, fields: Value) {
        let mut message = json!({"type":"browser","action":action});
        if let (Some(target), Some(source)) = (message.as_object_mut(), fields.as_object()) {
            target.extend(source.clone());
        }
        self.backend.handle(message);
    }

    pub(super) fn shell(&mut self, ui: &mut Ui) {
        let rail = Frame::new().fill(theme::RAIL);
        egui::Panel::left("rail").exact_size(52.0).resizable(false).show_separator_line(false).frame(rail).show(ui, |ui| self.rail(ui));
        if self.chat_open {
            egui::Panel::left("chat")
                .default_size(340.0)
                .size_range(300.0..=620.0)
                .resizable(true)
                .frame(Frame::new().fill(theme::PANEL))
                .show(ui, |ui| self.chat_column(ui));
        }
        egui::CentralPanel::default().frame(Frame::new().fill(theme::RAIL)).show(ui, |ui| self.browser(ui));
    }

    // ---- the folder rail

    fn rail(&mut self, ui: &mut Ui) {
        ui.spacing_mut().item_spacing = vec2(0.0, 0.0);
        let busy = self.model.working() || self.model.is_running();
        let (logo, _) = ui.allocate_exact_size(vec2(52.0, 40.0), Sense::hover());
        ui.painter().circle_filled(logo.center(), 7.0, theme::TEXT);
        ui.add_space(12.0);
        let selected = self.model.chat.workspace_id.clone();
        // The chat that has no folder, then one avatar for each saved folder.
        if self.avatar(ui, None, "Browser chat", selected.is_none(), false) && !busy {
            self.model.select_workspace(None);
        }
        let folders: Vec<(String, String, String)> = self.model.workspaces.iter().map(|w| (w.id.clone(), w.name.clone(), w.path.clone())).collect();
        for (id, name, path) in folders {
            let current = selected.as_deref() == Some(id.as_str());
            let working = current && self.model.is_running();
            if self.avatar(ui, Some(&name), &format!("{name}\n{path}"), current, working) && !busy {
                self.model.select_workspace(Some(&id));
            }
        }
        let (cell, _) = ui.allocate_exact_size(vec2(52.0, 44.0), Sense::hover());
        let circle = Rect::from_center_size(cell.center(), vec2(36.0, 36.0));
        ui.painter().circle_stroke(circle.center(), 18.0, Stroke::new(1.0, Color32::from_rgb(58, 58, 58)));
        if icon_button(ui, circle, Icon::FolderPlus, 20.0, "Add folder", theme::MID, !busy) {
            self.model.pick_workspace();
        }
        ui.with_layout(Layout::bottom_up(Align::Center), |ui| {
            ui.add_space(8.0);
            let (cell, _) = ui.allocate_exact_size(vec2(52.0, 44.0), Sense::hover());
            let area = Rect::from_center_size(cell.center(), vec2(36.0, 36.0));
            let (icon, tip) = if self.chat_open { (Icon::Chat, "Hide chat") } else { (Icon::Chat, "Show chat") };
            if self.chat_open {
                ui.painter().circle_filled(area.center(), 18.0, theme::FIELD);
            }
            if icon_button(ui, area, icon, 20.0, tip, if self.chat_open { theme::TEXT } else { theme::MID }, true) {
                self.chat_open = !self.chat_open;
            }
            let (cell, _) = ui.allocate_exact_size(vec2(52.0, 44.0), Sense::hover());
            let area = Rect::from_center_size(cell.center(), vec2(36.0, 36.0));
            if icon_button(ui, area, Icon::Sliders, 20.0, "Skills and MCP servers", theme::MID, true) {
                self.open_sheet(Kind::Skills);
            }
        });
    }

    /// One folder in the rail: a circle with its first letter, a bar on the left when it is the
    /// one in use, and a dot when its agent is working. True when clicked.
    fn avatar(&self, ui: &mut Ui, name: Option<&str>, tip: &str, selected: bool, working: bool) -> bool {
        let (cell, _) = ui.allocate_exact_size(vec2(52.0, 44.0), Sense::hover());
        let circle = Rect::from_center_size(cell.center(), vec2(36.0, 36.0));
        let response = ui.interact(circle, ui.scope_id().with(("avatar", tip, circle.min.x.round() as i32, circle.min.y.round() as i32)), Sense::click()).on_hover_text(tip);
        let painter = ui.painter();
        let (fill, ink) = if selected { (theme::TEXT, theme::INK) } else { (theme::FIELD, theme::TEXT) };
        painter.circle_filled(circle.center(), 18.0, if response.hovered() && !selected { Color32::from_rgb(58, 58, 58) } else { fill });
        match name {
            Some(name) => {
                let letter = name.chars().next().map_or("?".to_owned(), |c| c.to_uppercase().to_string());
                painter.text(circle.center(), Align2::CENTER_CENTER, letter, FontId::proportional(14.0), ink);
            }
            None => {
                painter.circle_stroke(circle.center(), 7.0, Stroke::new(1.5, ink));
                painter.circle_filled(circle.center(), 2.0, ink);
            }
        }
        if selected {
            painter.rect_filled(Rect::from_min_size(Pos2::new(cell.left(), circle.center().y - 10.0), vec2(3.0, 20.0)), 1, theme::TEXT);
        }
        if working {
            let dot = circle.right_bottom() - vec2(5.0, 5.0);
            painter.circle_filled(dot, 7.0, theme::RAIL);
            painter.circle_filled(dot, 4.5, theme::TEXT);
        }
        response.clicked()
    }

    // ---- the chat

    fn chat_column(&mut self, ui: &mut Ui) {
        ui.spacing_mut().item_spacing = vec2(8.0, 6.0);
        egui::Panel::top("chat-top").exact_size(40.0).show_separator_line(false).frame(Frame::new().fill(theme::PANEL)).show(ui, |ui| {
            let bar = ui.max_rect();
            ui.painter().rect_filled(Rect::from_min_size(Pos2::new(bar.left(), bar.bottom() - 1.0), vec2(bar.width(), 1.0)), 0, theme::HAIR);
            let (colour, status) = self.status();
            let name = self.model.selected().map_or("Browser chat".to_owned(), |w| w.name.clone());
            let dot = Pos2::new(bar.left() + 18.0, bar.center().y);
            ui.painter().circle_filled(dot, 4.0, colour);
            let label = one_line(ui, &name, FontId::proportional(13.0), theme::TEXT, (bar.width() - 140.0).max(40.0));
            ui.painter().galley(Pos2::new(bar.left() + 30.0, bar.center().y - label.size().y / 2.0), label, theme::TEXT);
            ui.interact(Rect::from_center_size(dot, vec2(16.0, 16.0)), ui.scope_id().with("status"), Sense::hover()).on_hover_text(status);
            let busy = self.model.working();
            let button = |index: f32| Rect::from_min_size(Pos2::new(bar.right() - 8.0 - 28.0 * (index + 1.0) - 4.0 * index, bar.center().y - 14.0), vec2(28.0, 28.0));
            if icon_button(ui, button(0.0), Icon::PanelClose, 16.0, "Hide chat", theme::MID, true) {
                self.chat_open = false;
            }
            if icon_button(ui, button(1.0), Icon::Compose, 16.0, "New chat", theme::MID, !busy) {
                self.model.new_chat();
            }
            if icon_button(ui, button(2.0), Icon::History, 16.0, "Chat history", theme::MID, !busy) {
                self.history_open = true;
            }
        });
        if let Some(message) = self.model.workspace_error.as_ref().or(self.model.workspace_issue.as_ref()).map(|i| i.message.clone()) {
            Frame::new().fill(theme::SURF).stroke(theme::line_strong()).corner_radius(10).inner_margin(8).outer_margin(8).show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.label(RichText::new(message).size(12.5).color(theme::TEXT));
            });
        }
        egui::Panel::bottom("chat-bottom").frame(Frame::new().fill(theme::PANEL).inner_margin(egui::Margin::symmetric(12, 10))).show(ui, |ui| {
            self.composer(ui);
        });
        egui::CentralPanel::default().frame(Frame::new().fill(theme::PANEL).inner_margin(egui::Margin::symmetric(12, 0))).show(ui, |ui| {
            let scroll = egui::ScrollArea::vertical().auto_shrink([false, false]).stick_to_bottom(self.stick);
            let output = scroll.show(ui, |ui| {
                ui.set_width(ui.available_width());
                self.log(ui);
                ui.add_space(12.0);
            });
            let max = (output.content_size.y - output.inner_rect.height()).max(0.0);
            self.stick = output.state.clamped_offset().y >= max - 4.0;
        });
    }

    // ---- the browser

    fn browser(&mut self, ui: &mut Ui) {
        ui.spacing_mut().item_spacing = vec2(0.0, 0.0);
        egui::Panel::top("tab-strip").exact_size(40.0).show_separator_line(false).frame(Frame::new().fill(theme::RAIL)).show(ui, |ui| {
            self.tab_strip(ui);
        });
        egui::Panel::top("toolbar").exact_size(44.0).show_separator_line(false).frame(Frame::new().fill(theme::SURF)).show(ui, |ui| {
            self.toolbar_row(ui);
        });
        egui::CentralPanel::default().frame(Frame::new().fill(theme::RAIL)).show(ui, |ui| {
            self.page(ui);
        });
    }

    fn tab_strip(&mut self, ui: &mut Ui) {
        let strip = ui.max_rect();
        let tabs = self.tabs.clone();
        let mut x = strip.left() + 8.0;
        for tab in &tabs {
            let area = Rect::from_min_size(Pos2::new(x, strip.bottom() - TAB_HEIGHT), vec2(TAB_WIDTH, TAB_HEIGHT));
            let active = self.active_tab == Some(tab.id);
            let response = ui.interact(area, ui.scope_id().with(("tab", tab.id)), Sense::click());
            let painter = ui.painter();
            if active {
                painter.rect_filled(area, top_corners(8), theme::SURF);
            } else if response.hovered() {
                painter.rect_filled(area, top_corners(8), Color32::from_white_alpha(10));
            }
            let mark = Pos2::new(area.left() + 18.0, area.center().y);
            let ink = if active { theme::TEXT } else { theme::DIM };
            if tab.loading {
                painter.circle_stroke(mark, 5.0, Stroke::new(1.5, ink));
            } else {
                painter.circle_filled(mark, 6.0, ink);
            }
            let title = if !tab.title.is_empty() {
                tab.title.clone()
            } else if tab.url.is_empty() || tab.url == "about:blank" {
                "New tab".to_owned()
            } else {
                tab.url.clone()
            };
            let galley = one_line(ui, &title, FontId::proportional(13.0), if active { theme::TEXT } else { theme::MID }, TAB_WIDTH - 32.0 - 36.0);
            ui.painter().galley(Pos2::new(area.left() + 32.0, area.center().y - galley.size().y / 2.0), galley, theme::TEXT);
            let close = Rect::from_min_size(Pos2::new(area.right() - 28.0, area.center().y - 12.0), vec2(24.0, 24.0));
            if icon_button(ui, close, Icon::Close, 14.0, "Close tab", theme::MID, true) {
                self.browser_action("close", json!({"tab": tab.id}));
            } else if response.clicked() && !active {
                self.browser_action("focus", json!({"tab": tab.id}));
            }
            x += TAB_WIDTH + 2.0;
        }
        let plus = Rect::from_min_size(Pos2::new(x + 4.0, strip.bottom() - 36.0), vec2(28.0, 28.0));
        if icon_button(ui, plus, Icon::Plus, 16.0, "New tab", theme::MID, true) {
            self.browser_action("new_tab", json!({}));
        }
    }

    fn toolbar_row(&mut self, ui: &mut Ui) {
        let bar = ui.max_rect();
        ui.painter().rect_filled(Rect::from_min_size(Pos2::new(bar.left(), bar.bottom() - 1.0), vec2(bar.width(), 1.0)), 0, theme::HAIR);
        let tab = self.active_tab;
        let button = |index: f32| Rect::from_min_size(Pos2::new(bar.left() + 8.0 + 34.0 * index, bar.center().y - 16.0), vec2(32.0, 32.0));
        if icon_button(ui, button(0.0), Icon::Back, 20.0, "Back", theme::TEXT, tab.is_some()) {
            self.browser_action("history", json!({"tab": tab, "delta": -1}));
        }
        if icon_button(ui, button(1.0), Icon::Forward, 20.0, "Forward", theme::TEXT, tab.is_some()) {
            self.browser_action("history", json!({"tab": tab, "delta": 1}));
        }
        if icon_button(ui, button(2.0), Icon::Reload, 20.0, "Reload", theme::TEXT, tab.is_some()) {
            self.browser_action("reload", json!({"tab": tab}));
        }
        // The address of the shown tab, unless the person is typing one.
        let shown = self.tabs.iter().find(|t| Some(t.id) == tab).map(|t| t.url.clone()).unwrap_or_default();
        let shown = if shown == "about:blank" { String::new() } else { shown };
        if self.address_of.as_ref() != Some(&(tab, shown.clone())) && !self.address_editing {
            self.address = shown.clone();
            self.address_of = Some((tab, shown));
        }
        let agent = Rect::from_min_size(Pos2::new(bar.right() - 8.0 - 32.0, bar.center().y - 16.0), vec2(32.0, 32.0));
        let field = Rect::from_min_max(Pos2::new(bar.left() + 120.0, bar.center().y - 16.0), Pos2::new(agent.left() - 8.0, bar.center().y + 16.0));
        ui.painter().rect_filled(field, 16, theme::FIELD);
        let edit = egui::TextEdit::singleline(&mut self.address)
            .frame(Frame::NONE)
            .hint_text("Search or enter address")
            .font(FontId::proportional(13.0))
            .align(Align2::LEFT_CENTER)
            .desired_width(field.width() - 32.0);
        let response = ui.put(field.shrink2(vec2(16.0, 0.0)), edit);
        self.address_editing = response.has_focus();
        if response.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter)) {
            let typed = self.address.clone();
            match tab {
                Some(tab) => self.browser_action("navigate", json!({"tab": tab, "url": typed})),
                None => self.browser_action("new_tab", json!({"url": typed})),
            }
            self.address_editing = false;
        }
        // The agent's mark: filled while it is working.
        let working = self.model.is_running();
        let (fill, ink) = if working { (theme::TEXT, theme::INK) } else { (theme::FIELD, theme::MID) };
        ui.painter().circle_filled(agent.center(), 16.0, fill);
        icons::paint(ui.painter(), Rect::from_center_size(agent.center(), vec2(20.0, 20.0)), Icon::Bot, ink);
        ui.interact(agent, ui.scope_id().with("agent"), Sense::hover()).on_hover_text(if working { "The agent is working in this browser" } else { "The agent is idle" });
    }

    /// The page area. Servo's window is put exactly over it; with nothing to show, or while a
    /// dialog is open that the page would cover, that window is hidden.
    fn page(&mut self, ui: &mut Ui) {
        let area = ui.max_rect();
        let covered = self.history_open || self.sheet.is_some() || self.location.is_some() || self.model.confirm.is_some();
        let working = self.model.is_running() && self.active_tab.is_some();
        let page = if working { area.shrink(2.0) } else { area };
        if working {
            ui.painter().rect_stroke(area.shrink(1.0), 0, Stroke::new(2.0, theme::TEXT), egui::StrokeKind::Inside);
        }
        let scale = ui.ctx().pixels_per_point();
        let wanted = if self.active_tab.is_none() || covered {
            [0, 0, 0, 0]
        } else {
            [(page.left() * scale).round() as i32, (page.top() * scale).round() as i32, (page.width() * scale).round() as i32, (page.height() * scale).round() as i32]
        };
        if self.placed != Some(wanted) {
            self.placed = Some(wanted);
            self.browser_action("place", json!({"x": wanted[0], "y": wanted[1], "width": wanted[2], "height": wanted[3]}));
        }
        if self.active_tab.is_none() {
            ui.scope_builder(egui::UiBuilder::new().max_rect(area), |ui| {
                ui.vertical_centered(|ui| {
                    ui.add_space(area.height() / 2.0 - 48.0);
                    ui.label(RichText::new("No tab is open").size(16.0).color(theme::TEXT));
                    ui.add_space(4.0);
                    ui.label(RichText::new("Ask the agent to open a page, or type an address above.").size(13.0).color(theme::MID));
                    ui.add_space(14.0);
                    if ui.button("New tab").clicked() {
                        self.browser_action("new_tab", json!({}));
                    }
                    if let Some(notice) = self.notice.clone() {
                        ui.add_space(14.0);
                        ui.label(RichText::new(notice).size(12.5).color(theme::MID));
                    }
                });
            });
        }
    }
}
