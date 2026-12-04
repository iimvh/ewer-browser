//! Saving the conversation and the saved folders between runs.

use super::model::{Chat, HistoryEntry, Workspace};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

#[derive(Default, Serialize, Deserialize)]
pub struct Saved {
    #[serde(default)]
    pub chat: Option<Chat>,
    #[serde(default)]
    pub workspaces: Vec<Workspace>,
    #[serde(default)]
    pub history: Vec<HistoryEntry>,
    /// Servers the user turned on, with the definition each was turned on with.
    #[serde(default)]
    pub mcp_enabled: BTreeMap<String, String>,
}

pub struct Store {
    dir: PathBuf,
}

impl Store {
    pub fn new(dir: PathBuf) -> Store {
        Store { dir }
    }

    fn file(&self) -> PathBuf {
        self.dir.join("state.json")
    }

    /// What was saved, or nothing when there is no file or it cannot be read.
    pub fn load(&self) -> Saved {
        fs::read(self.file()).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
    }

    fn archive_file(&self, id: &str) -> PathBuf {
        self.dir.join("history").join(format!("{id}.json"))
    }

    /// Keep a finished conversation so it can be opened again.
    pub fn save_archive(&self, chat: &Chat) -> Option<u64> {
        let bytes = serde_json::to_vec(chat).ok()?;
        fs::create_dir_all(self.dir.join("history")).ok()?;
        fs::write(self.archive_file(&chat.id), &bytes).ok()?;
        Some(bytes.len() as u64)
    }

    pub fn load_archive(&self, id: &str) -> Option<Chat> {
        serde_json::from_slice(&fs::read(self.archive_file(id)).ok()?).ok()
    }

    pub fn remove_archive(&self, id: &str) {
        let _ = fs::remove_file(self.archive_file(id));
    }

    /// Replace the saved state. The old file stays whole if writing fails.
    pub fn save(&self, state: &Saved) {
        let Ok(bytes) = serde_json::to_vec(state) else { return };
        let temporary = self.dir.join("state.json.tmp");
        if fs::create_dir_all(&self.dir).is_err() || fs::write(&temporary, bytes).is_err() {
            return;
        }
        let _ = fs::rename(&temporary, self.file());
    }
}
