//! Black and white, as the side panel was: near-black ground, white text, hairline borders,
//! and a white button for the one action that matters.

use eframe::egui::{self, Color32, Stroke};
use std::{fs, sync::Arc};

pub const BG: Color32 = Color32::from_rgb(6, 6, 7);
pub const SURFACE: Color32 = Color32::from_rgb(14, 14, 16);
pub const RAISED: Color32 = Color32::from_rgb(34, 34, 38);
pub const TEXT: Color32 = Color32::from_rgb(246, 246, 247);
pub const TEXT_2: Color32 = Color32::from_rgb(171, 171, 178);
pub const TEXT_3: Color32 = Color32::from_rgb(126, 126, 134);
pub const INK: Color32 = Color32::from_rgb(9, 9, 10);

// The browser window's own surfaces, from the design: the folder rail and tab strip are the
// darkest, the chat panel is a step lighter, and the toolbar and the open tab are lighter again.
pub const RAIL: Color32 = Color32::from_rgb(14, 14, 14);
pub const PANEL: Color32 = Color32::from_rgb(23, 23, 23);
pub const SURF: Color32 = Color32::from_rgb(31, 31, 31);
pub const FIELD: Color32 = Color32::from_rgb(42, 42, 42);
pub const HAIR: Color32 = Color32::from_rgb(44, 44, 44);
pub const MID: Color32 = Color32::from_rgb(154, 154, 154);
pub const DIM: Color32 = Color32::from_rgb(107, 107, 107);

/// The hairline around cards and fields.
pub fn line() -> Stroke {
    Stroke::new(1.0, Color32::from_white_alpha(36))
}

pub fn line_strong() -> Stroke {
    Stroke::new(1.0, Color32::from_white_alpha(77))
}

/// A system font, when this computer has it. Fonts are not bundled, so no font license applies.
fn system_font(files: &[&str]) -> Option<Vec<u8>> {
    let roots: &[&str] = if cfg!(windows) {
        &["C:\\Windows\\Fonts"]
    } else if cfg!(target_os = "macos") {
        &["/System/Library/Fonts", "/Library/Fonts"]
    } else {
        &["/usr/share/fonts/truetype/dejavu", "/usr/share/fonts/TTF", "/usr/share/fonts/truetype/noto"]
    };
    roots.iter().flat_map(|root| files.iter().map(move |f| format!("{root}/{f}"))).find_map(|path| fs::read(path).ok())
}

pub fn apply(ctx: &egui::Context) {
    let mut fonts = egui::FontDefinitions::default();
    if let Some(bytes) = system_font(&["segoeui.ttf", "SFNS.ttf", "DejaVuSans.ttf", "NotoSans-Regular.ttf"]) {
        fonts.font_data.insert("system".into(), Arc::new(egui::FontData::from_owned(bytes)));
        fonts.families.entry(egui::FontFamily::Proportional).or_default().insert(0, "system".into());
    }
    if let Some(bytes) = system_font(&["consola.ttf", "Menlo.ttc", "DejaVuSansMono.ttf", "NotoSansMono-Regular.ttf"]) {
        fonts.font_data.insert("system-mono".into(), Arc::new(egui::FontData::from_owned(bytes)));
        fonts.families.entry(egui::FontFamily::Monospace).or_default().insert(0, "system-mono".into());
    }
    ctx.set_fonts(fonts);

    let mut visuals = egui::Visuals::dark();
    visuals.panel_fill = BG;
    visuals.window_fill = SURFACE;
    visuals.extreme_bg_color = SURFACE;
    visuals.faint_bg_color = Color32::from_rgb(18, 18, 20);
    visuals.override_text_color = Some(TEXT);
    visuals.window_stroke = line();
    visuals.window_corner_radius = egui::CornerRadius::same(14);
    visuals.menu_corner_radius = egui::CornerRadius::same(10);
    visuals.selection.bg_fill = Color32::from_white_alpha(70);
    visuals.selection.stroke = Stroke::new(1.0, TEXT);
    visuals.hyperlink_color = TEXT;
    let radius = egui::CornerRadius::same(10);
    for widget in [
        &mut visuals.widgets.noninteractive,
        &mut visuals.widgets.inactive,
        &mut visuals.widgets.hovered,
        &mut visuals.widgets.active,
        &mut visuals.widgets.open,
    ] {
        widget.corner_radius = radius;
    }
    visuals.widgets.noninteractive.bg_stroke = line();
    visuals.widgets.inactive.bg_fill = RAISED;
    visuals.widgets.inactive.weak_bg_fill = RAISED;
    visuals.widgets.inactive.bg_stroke = line();
    visuals.widgets.hovered.bg_fill = Color32::from_rgb(44, 44, 50);
    visuals.widgets.hovered.weak_bg_fill = Color32::from_rgb(44, 44, 50);
    visuals.widgets.hovered.bg_stroke = line_strong();
    visuals.widgets.active.bg_fill = Color32::from_rgb(58, 58, 64);
    visuals.widgets.active.weak_bg_fill = Color32::from_rgb(58, 58, 64);
    visuals.widgets.open.bg_fill = RAISED;
    visuals.widgets.open.weak_bg_fill = RAISED;
    ctx.set_visuals(visuals);

    ctx.global_style_mut(|style| {
        style.spacing.item_spacing = egui::vec2(8.0, 6.0);
        style.spacing.button_padding = egui::vec2(10.0, 5.0);
        style.spacing.interact_size.y = 28.0;
    });
}
