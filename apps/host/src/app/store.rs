//! Saving the conversation and the saved folders between runs.

use super::model::{Chat, Workspace};
use serde::{Deserialize, Serialize};
use std::{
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
