//! The Skills and MCP servers pages.

use super::{clip, primary, App};
use crate::app::{
    library::{Server, Skill, Status, Workspace},
    theme,
};
use eframe::egui::{self, Align, Color32, Layout, RichText, Sense, Ui};
use std::collections::HashSet;

#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    Skills,
    Mcp,
}

pub struct Sheet {
    kind: Kind,
    /// The folder's own items, not the global ones.
    folder: bool,
    query: String,
    tools: HashSet<String>,
    details: HashSet<String>,
}

impl Sheet {
    pub fn new(kind: Kind, folder: bool) -> Sheet {
        Sheet { kind, folder, query: String::new(), tools: HashSet::new(), details: HashSet::new() }
    }
}

/// What the user did on the page, applied once it is drawn.
enum Act {
    Toggle(String, String, bool),
    Retry(String),
    Insert(String),
    Rescan,
    Pick,
}

const SKILLS_FOOT: &str = "Insert adds the command to your message. Edit skills in their folders, then rescan.";
const MCP_FOOT: &str = "Ewer Browser tools are always on. Switches apply to your next message. Turned-on servers can be used while the agent reads web pages. Edit servers in their config file, then rescan.";
const CURSOR_FOOT: &str = "Switches change Cursor’s own setting for this folder, also in its terminal. Servers that are on run without asking, even while the agent reads web pages. Servers from Cursor plugins are not listed here.";

/// A switch: filled white when on.
fn switch(ui: &mut Ui, on: bool, enabled: bool) -> egui::Response {
    let (rect, response) = ui.allocate_exact_size(egui::vec2(38.0, 22.0), if enabled { Sense::click() } else { Sense::hover() });
    let radius = rect.height() / 2.0;
    let dim = if enabled { 1.0 } else { 0.4 };
    let (fill, knob) = if on { (theme::TEXT, theme::INK) } else { (theme::RAISED, theme::TEXT_2) };
    ui.painter().rect_filled(rect, radius, fill.gamma_multiply(dim));
    ui.painter().rect_stroke(rect, radius, theme::line(), egui::StrokeKind::Inside);
    let x = if on { rect.right() - radius } else { rect.left() + radius };
    ui.painter().circle_filled(egui::pos2(x, rect.center().y), radius - 4.0, knob.gamma_multiply(dim));
    response
}

fn dot(ui: &mut Ui, colour: Color32, hollow: bool) {
    let (rect, _) = ui.allocate_exact_size(egui::vec2(10.0, 10.0), Sense::hover());
    if hollow {
        ui.painter().circle_stroke(rect.center(), 3.5, egui::Stroke::new(1.5, colour));
    } else {
        ui.painter().circle_filled(rect.center(), 3.5, colour);
    }
}

fn plural(count: usize, word: &str) -> String {
    format!("{count} {word}{}", if count == 1 { "" } else { "s" })
}

fn note(ui: &mut Ui, title: &str, body: &str) {
    ui.add_space(18.0);
    ui.vertical_centered(|ui| {
        ui.label(RichText::new(title).size(14.5).strong());
        ui.add_space(2.0);
        ui.label(RichText::new(body).size(12.5).color(theme::TEXT_3));
    });
    ui.add_space(8.0);
}

fn problem(ui: &mut Ui, path: &str, message: &str) {
    egui::Frame::new().fill(theme::SURFACE).stroke(theme::line_strong()).corner_radius(10).inner_margin(8).show(ui, |ui| {
        ui.set_width(ui.available_width());
        ui.label(RichText::new(path).monospace().size(11.5).color(theme::TEXT_2));
        ui.label(RichText::new(message).size(12.5));
    });
    ui.add_space(4.0);
}

fn skill_row(ui: &mut Ui, skill: &Skill, builtin: bool, shadowed: bool, acts: &mut Vec<Act>) {
    egui::Frame::new().fill(theme::RAISED).corner_radius(10).inner_margin(8).show(ui, |ui| {
        ui.set_width(ui.available_width());
        ui.horizontal(|ui| {
            ui.vertical(|ui| {
                ui.set_max_width(ui.available_width() - 70.0);
                ui.label(RichText::new(format!("/{}", skill.name)).monospace().size(13.0));
                if !skill.description.is_empty() {
                    ui.label(RichText::new(clip(&skill.description, 220)).size(12.0).color(theme::TEXT_2));
                }
                if builtin {
                    ui.label(RichText::new("A built-in command uses this name.").size(11.0).color(theme::TEXT_3));
                } else if shadowed {
                    ui.label(RichText::new("The workspace skill with this name runs instead.").size(11.0).color(theme::TEXT_3));
                }
            });
            ui.with_layout(Layout::right_to_left(Align::Min), |ui| {
                if ui.add_enabled(!builtin, egui::Button::new("Insert")).on_hover_text(skill.path.as_str()).clicked() {
                    acts.push(Act::Insert(skill.name.clone()));
                }
            });
        });
    });
    ui.add_space(4.0);
}

/// Cursor reports each server's state itself.
fn cursor_state(server: &Server) -> (&'static str, &'static str) {
    if server.pending {
        return ("checking", "Saving…");
    }
    match server.state.as_deref() {
        Some("ready") => ("connected", "On · ready"),
        Some("loading") => ("checking", "On · starting"),
        Some("needs_auth") => ("unchecked", "On · sign in with Cursor"),
        Some("error") => ("failed", "On · failed to start"),
        Some("disabled") => ("off", "Off"),
        Some("needs_approval") => ("off", "Off · not approved yet"),
        _ => ("off", "State unknown"),
    }
}

fn server_card(ui: &mut Ui, sheet: &mut Sheet, server: &Server, cursor: bool, locked: bool, folder_ok: bool, acts: &mut Vec<Act>) {
    let probe = if server.enabled { server.probe.as_ref() } else { None };
    let tools = probe.map_or(0, |p| p.tools.len());
    let (status, label): (&str, String) = if cursor {
        let (status, label) = cursor_state(server);
        (status, label.to_owned())
    } else if !server.supported {
        ("unsupported", "Not supported".into())
    } else if server.changed {
        ("changed", "Changed since you turned it on".into())
    } else if !server.enabled {
        ("off", "Off".into())
    } else {
        match probe.map(|p| p.state.as_str()) {
            Some("checking") => ("checking", "Checking…".into()),
            Some("failed") => ("failed", "Failed to start".into()),
            Some("unchecked") => ("unchecked", "On · checked by the agent".into()),
            Some("connected") => ("connected", format!("Connected · {}", plural(tools, "tool"))),
            _ => ("on", "On".into()),
        }
    };
    let unavailable = if cursor { !folder_ok } else { server.scope == "workspace" && !folder_ok };
    let can_switch = if cursor {
        !locked && !server.pending && folder_ok && (server.supported || server.enabled)
    } else {
        server.supported && !locked && (!unavailable || server.enabled)
    };
    egui::Frame::new().fill(theme::RAISED).corner_radius(12).inner_margin(10).show(ui, |ui| {
        ui.set_width(ui.available_width());
        ui.horizontal(|ui| {
            ui.vertical(|ui| {
                ui.set_max_width(ui.available_width() - 56.0);
                ui.label(RichText::new(server.name.as_str()).strong().size(13.5));
                ui.add(egui::Label::new(RichText::new(server.summary.as_str()).monospace().size(11.5).color(theme::TEXT_3)).truncate());
            });
            ui.with_layout(Layout::right_to_left(Align::Min), |ui| {
                let hint = if !server.supported && !server.enabled {
                    server.reason.clone().unwrap_or_else(|| "This server is not supported.".into())
                } else if locked {
                    "Locked while work is in progress".into()
                } else if unavailable {
                    if cursor { "Choose a workspace to change this.".into() } else { "The workspace folder is unavailable.".into() }
                } else {
                    String::new()
                };
                let response = switch(ui, server.enabled, can_switch);
                let response = if hint.is_empty() { response } else { response.on_hover_text(hint) };
                if can_switch && response.clicked() {
                    acts.push(Act::Toggle(server.id.clone(), server.fingerprint.clone(), !server.enabled));
                }
            });
        });
        ui.horizontal(|ui| {
            let (colour, hollow) = match status {
                "connected" | "on" | "unchecked" => (theme::TEXT, false),
                "failed" | "changed" => (theme::TEXT, true),
                "checking" => (theme::TEXT_2, true),
                _ => (theme::TEXT_3, false),
            };
            dot(ui, colour, hollow);
            ui.label(RichText::new(label.as_str()).size(12.0).color(if status == "off" { theme::TEXT_3 } else { theme::TEXT_2 }));
            // A changed definition is shown without asking, so it is reviewed before it runs again.
            if status != "changed" {
                let open = sheet.details.contains(&server.id);
                if ui.link(RichText::new(if open { "Hide details" } else { "Details" }).size(12.0)).clicked() && !sheet.details.remove(&server.id) {
                    sheet.details.insert(server.id.clone());
                }
            }
            if status == "connected" && tools > 0 && !cursor {
                let open = sheet.tools.contains(&server.id);
                if ui.link(RichText::new(if open { "Hide tools" } else { "View tools" }).size(12.0)).clicked() && !sheet.tools.remove(&server.id) {
                    sheet.tools.insert(server.id.clone());
                }
            }
            if status == "failed" && !cursor && ui.link(RichText::new("Retry").size(12.0)).clicked() {
                acts.push(Act::Retry(server.id.clone()));
            }
            if server.changed && !cursor && ui.add_enabled(!locked, egui::Link::new(RichText::new("Turn off").size(12.0))).clicked() {
                acts.push(Act::Toggle(server.id.clone(), server.fingerprint.clone(), false));
            }
        });
        if let (false, Some(reason)) = (server.supported, &server.reason) {
            ui.label(RichText::new(reason.as_str()).size(12.0).color(theme::TEXT_2));
        }
        if let (Some(p), "failed") = (probe, status) {
            if !p.message.is_empty() {
                ui.label(RichText::new(clip(&p.message, 600)).monospace().size(11.5).color(theme::TEXT_2));
            }
        }
        if let (Some(p), "connected", true) = (probe, status, sheet.tools.contains(&server.id)) {
            ui.label(RichText::new(p.tools.join("\n")).monospace().size(11.5).color(theme::TEXT_2));
        }
        if status == "changed" || sheet.details.contains(&server.id) {
            ui.add_space(2.0);
            ui.label(RichText::new(server.detail.as_str()).monospace().size(11.5));
            ui.label(RichText::new(format!("From {}", server.source)).size(11.0).color(theme::TEXT_3));
        }
    });
    ui.add_space(4.0);
}

impl App {
    pub(super) fn open_sheet(&mut self, kind: Kind) {
        self.sheet = Some(Sheet::new(kind, self.model.chat.workspace_id.is_some()));
    }

    pub(super) fn sheet(&mut self, ui: &mut Ui) {
        let Some(mut sheet) = self.sheet.take() else { return };
        self.model.ensure_library();
        let mut acts = Vec::new();
        let mut close = false;
        let scope = self.model.library_scope();
        let busy = self.model.working() || self.model.is_running();
        let response = egui::Modal::new(egui::Id::NULL.with("sheet")).show(ui.ctx(), |ui| {
            let library = &self.model.library;
            let ready = library.status == Status::Ready && library.is_current(&scope);
            let skills = sheet.kind == Kind::Skills;
            let cursor = scope.agent == "cursor";
            let label = self.model.agent().map_or(scope.agent.clone(), |a| a.label.clone());
            ui.set_width(ui.available_width().min(460.0));
            ui.horizontal(|ui| {
                ui.label(RichText::new(if skills { "Skills" } else { "MCP servers" }).size(16.0).strong());
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if ui.add_enabled(library.status != Status::Loading, egui::Button::new("Rescan")).clicked() {
                        acts.push(Act::Rescan);
                    }
                });
            });
            ui.label(RichText::new(format!("For {label} · read from this computer")).size(12.0).color(theme::TEXT_3));
            ui.add_space(6.0);
            let scope_of = |folder: bool| if folder { "workspace" } else { "global" };
            let count = |folder: bool| {
                if skills {
                    library.skills.iter().filter(|s| s.scope == scope_of(folder)).count()
                } else {
                    library.servers.iter().filter(|s| s.scope == scope_of(folder)).count()
                }
            };
            if ready {
                ui.horizontal(|ui| {
                    for (folder, name) in [(true, "Workspace"), (false, "Global")] {
                        let text = format!("{name}  {}", count(folder));
                        if ui.add(egui::Button::selectable(sheet.folder == folder, text)).clicked() {
                            sheet.folder = folder;
                        }
                    }
                });
                let key = if skills { "skills" } else { "mcp" };
                let path = library.sources[key][scope_of(sheet.folder)].as_str().filter(|p| !p.is_empty());
                if let Some(path) = path {
                    ui.add(egui::Label::new(RichText::new(path).monospace().size(11.0).color(theme::TEXT_3)).truncate());
                }
                if skills {
                    ui.add(egui::TextEdit::singleline(&mut sheet.query).hint_text("Search skills").desired_width(f32::INFINITY));
                }
            }
            ui.add_space(4.0);
            egui::ScrollArea::vertical().max_height(360.0).auto_shrink([false, true]).show(ui, |ui| {
                ui.set_width(ui.available_width());
                match &library.status {
                    Status::Idle | Status::Loading => {
                        note(ui, "Reading from this computer…", "");
                        return;
                    }
                    Status::Failed(reason) => {
                        note(ui, "Could not read the library", reason);
                        if ui.add(primary("Try again")).clicked() {
                            acts.push(Act::Rescan);
                        }
                        return;
                    }
                    Status::Ready if !library.is_current(&scope) => {
                        note(ui, "Reading from this computer…", "");
                        return;
                    }
                    Status::Ready => {}
                }
                let folder_ok = scope.workspace.is_some() && library.workspace == Workspace::Ok;
                if sheet.folder && (scope.workspace_id.is_none() || library.workspace == Workspace::None) {
                    note(ui, "No workspace selected", "Choose a folder to see its own items. Global ones are still available.");
                    if ui.add_enabled(!busy, primary("Choose folder")).clicked() {
                        acts.push(Act::Pick);
                    }
                    return;
                }
                let wanted = if sheet.folder { "workspace" } else { "global" };
                let kind = if skills { "skills" } else { "mcp" };
                for p in library.problems.iter().filter(|p| p.scope == wanted && (p.kind == kind || p.kind == "mcp" && !skills)) {
                    problem(ui, &p.path, &p.message);
                }
                if let (true, Workspace::Error(message)) = (sheet.folder, &library.workspace) {
                    note(ui, "Folder unavailable", message);
                    if ui.add_enabled(!busy, primary("Choose folder again")).clicked() {
                        acts.push(Act::Pick);
                    }
                    return;
                }
                if skills {
                    let needle = sheet.query.trim().to_lowercase();
                    let items: Vec<&Skill> = library.skills.iter().filter(|s| s.scope == wanted).collect();
                    let shown: Vec<&&Skill> =
                        items.iter().filter(|s| format!("{} {}", s.name, s.description).to_lowercase().contains(&needle)).collect();
                    for skill in shown.iter().copied() {
                        let builtin = self.model.commands().contains(&skill.name.to_lowercase().as_str());
                        let shadowed = skill.scope == "global"
                            && library.workspace == Workspace::Ok
                            && library.skills.iter().any(|s| s.scope == "workspace" && s.name == skill.name);
                        skill_row(ui, skill, builtin, shadowed, &mut acts);
                    }
                    if items.is_empty() {
                        note(ui, "No skills found", "Add a skill folder with a SKILL.md file, then rescan.");
                    } else if shown.is_empty() {
                        note(ui, "No matching skills", "Try another name.");
                    }
                } else {
                    let items: Vec<&Server> = library.servers.iter().filter(|s| s.scope == wanted).collect();
                    for server in &items {
                        server_card(ui, &mut sheet, server, cursor, busy, folder_ok, &mut acts);
                    }
                    if items.is_empty() {
                        note(ui, "No MCP servers found", "Add a server to the config file, then rescan.");
                    }
                }
            });
            ui.add_space(6.0);
            if !skills {
                if busy {
                    ui.label(RichText::new("Switches are locked while work is in progress.").size(12.0).color(theme::TEXT_2));
                } else if let Some(notice) = &library.notice {
                    ui.label(RichText::new(notice.as_str()).size(12.0));
                }
            }
            let foot = if skills { SKILLS_FOOT } else if cursor { CURSOR_FOOT } else { MCP_FOOT };
            ui.label(RichText::new(foot).size(11.0).color(theme::TEXT_3));
            ui.add_space(6.0);
            ui.button("Close").clicked()
        });
        close |= response.inner || response.should_close();
        let mut insert = None;
        for act in acts {
            match act {
                Act::Toggle(id, fingerprint, on) => self.model.toggle_mcp(&id, &fingerprint, on),
                Act::Retry(id) => self.model.retry_mcp(&id),
                Act::Rescan => self.model.refresh_library(),
                Act::Pick => {
                    self.model.pick_workspace();
                    close = true;
                }
                Act::Insert(name) => insert = Some(name),
            }
        }
        if let Some(name) = insert {
            self.insert_skill(&name);
            close = true;
        }
        if !close {
            self.sheet = Some(sheet);
        }
    }

    /// Put `/name` at the start of the message, keeping what the user already wrote.
    fn insert_skill(&mut self, name: &str) {
        let rest = {
            let text = self.input.trim_start();
            match text.strip_prefix('/') {
                Some(after) => {
                    let end = after.find(char::is_whitespace).unwrap_or(after.len());
                    after[end..].trim_start().to_owned()
                }
                None => text.to_owned(),
            }
        };
        self.input = format!("/{name} {rest}");
        self.focus_input = true;
        self.cursor_to_end = true;
    }
}
