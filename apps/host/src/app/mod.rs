//! The application window: a chat with local agents that drive a browser the app controls.
pub mod icon;
mod icons;
mod library;
mod markdown;
pub mod model;
mod slash;
pub mod store;
mod theme;
mod window;

use crate::{backend::Backend, bridge::auth, bridge::wire::Result};
use eframe::egui;
use std::{env, sync::Arc, thread};

/// Open the window and run until it closes.
pub fn run() -> Result<()> {
    let backend = Arc::new(Backend::start()?);
    let events = backend.events().ok_or("The interface events were already taken")?;
    let dir = auth::data_dir().unwrap_or_else(|| env::temp_dir().join("EwerBrowser"));
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_title("Ewer Browser")
            .with_icon(Arc::new(icon::data(256)))
            .with_inner_size(if backend.embeds() { [1280.0, 800.0] } else { [520.0, 760.0] })
            .with_min_inner_size(if backend.embeds() { [900.0, 560.0] } else { [360.0, 480.0] }),
        ..Default::default()
    };
    let shared = Arc::clone(&backend);
    let result = eframe::run_native(
        "Ewer Browser",
        options,
        Box::new(move |cc| {
            theme::apply(&cc.egui_ctx);
            // The backend works on its own threads; wake the window when it has something to show.
            let (forward, incoming) = std::sync::mpsc::channel();
            let context = cc.egui_ctx.clone();
            thread::spawn(move || {
                for event in events {
                    if forward.send(event).is_err() {
                        break;
                    }
                    context.request_repaint();
                }
            });
            let outbox = Arc::clone(&shared);
            let mut model = model::Model::new(store::Store::new(dir), Box::new(move |message| outbox.handle(message)));
            model.on_backend(&shared.ready);
            Ok(Box::new(window::App::new(model, shared, incoming)))
        }),
    );
    backend.shutdown();
    result.map_err(|e| e.to_string().into())
}
