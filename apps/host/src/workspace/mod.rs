//! The folder a coding chat works in. Each system checks and picks folders its own way.
use crate::bridge::Chrome;
use serde_json::{json, Value};
use std::{
    io,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
};

#[cfg(unix)]
mod unix;
#[cfg(windows)]
mod windows;
#[cfg(unix)]
pub use unix::validate_dir;
#[cfg(unix)]
use unix::pick_directory;
#[cfg(windows)]
pub use self::windows::validate_dir;
#[cfg(windows)]
use self::windows::pick_directory;

/// Ask the user for a folder with the system dialog. `None` when they cancel.
pub fn pick_folder() -> Result<Option<PathBuf>, String> {
    pick_directory().map(|chosen| chosen.map(|directory| directory.path)).map_err(|e| e.message)
}

#[derive(Debug)]
pub struct Directory {
    pub path: PathBuf,
    pub identity: String,
}

impl Directory {
    pub fn require_identity(&self, expected: Option<&str>) -> Result<(), WorkspaceError> {
        if expected != Some(&self.identity) {
            return Err(WorkspaceError::new(
                "identity_changed",
                "The folder has changed. Choose the workspace again.",
            ));
        }
        if self.identity.starts_with("path:") {
            return Err(WorkspaceError::new(
                "workspace_error",
                "The filesystem does not provide a stable folder ID. Choose a workspace on a drive that supports folder IDs.",
            ));
        }
        Ok(())
    }
}

#[derive(Debug)]
pub struct WorkspaceError {
    pub code: &'static str,
    pub message: String,
}

impl WorkspaceError {
    pub(crate) fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

pub struct WorkspaceRequests {
    chrome: Arc<Chrome>,
    picker: Arc<AtomicBool>,
}

type Response = Arc<dyn Fn(Value) + Send + Sync>;

impl WorkspaceRequests {
    pub fn new(chrome: Arc<Chrome>) -> Self {
        Self {
            chrome,
            picker: Arc::default(),
        }
    }

    pub fn handle(&self, message: &Value) {
        let Some(id) = message["requestId"]
            .as_str()
            .filter(|id| !id.is_empty() && id.len() <= 64)
        else {
            return;
        };
        let chrome = Arc::clone(&self.chrome);
        let reply = Arc::new(move |value| chrome.notify(value));
        match message["action"].as_str() {
            Some("pick") => Self::start(&self.picker, id.into(), true, reply, pick_directory),
            Some("validate") => {
                let path = typed_path(message["path"].as_str().unwrap_or(""));
                Self::start(&self.picker, id.into(), false, reply, move || {
                    validate_dir(&path).map(Some)
                });
            }
            _ => reply(packet(
                id,
                Err(WorkspaceError::new(
                    "workspace_error",
                    "Invalid workspace action",
                )),
            )),
        }
    }

    fn start(
        picker: &Arc<AtomicBool>,
        id: String,
        pick: bool,
        reply: Response,
        operation: impl FnOnce() -> Result<Option<Directory>, WorkspaceError> + Send + 'static,
    ) {
        struct PickerGuard(Arc<AtomicBool>);
        impl Drop for PickerGuard {
            fn drop(&mut self) {
                self.0.store(false, Ordering::Release);
            }
        }
        let guard = if pick {
            if picker.swap(true, Ordering::AcqRel) {
                reply(packet(
                    &id,
                    Err(WorkspaceError::new(
                        "picker_busy",
                        "The folder dialog is already open",
                    )),
                ));
                return;
            }
            Some(PickerGuard(Arc::clone(picker)))
        } else {
            None
        };
        let thread_id = id.clone();
        let thread_reply = Arc::clone(&reply);
        if let Err(error) = thread::Builder::new().spawn(move || {
            let guard = guard;
            let result = operation();
            drop(guard);
            thread_reply(packet(&thread_id, result));
        }) {
            reply(packet(&id, Err(WorkspaceError::new("workspace_error", io::Error::to_string(&error)))));
        }
    }
}

/// A path as the panel sends it, which a user may have typed with `~` for their home folder.
fn typed_path(text: &str) -> PathBuf {
    #[cfg(unix)]
    if let Some(home) = std::env::var_os("HOME") {
        if text == "~" { return PathBuf::from(home); }
        if let Some(rest) = text.strip_prefix("~/") { return PathBuf::from(home).join(rest); }
    }
    PathBuf::from(text)
}

fn packet(id: &str, result: Result<Option<Directory>, WorkspaceError>) -> Value {
    match result {
        Ok(Some(directory)) => json!({"type":"workspace_result","requestId":id,"status":"selected",
            "directory":{"path":directory.path.to_string_lossy(),"identity":directory.identity}}),
        Ok(None) => json!({"type":"workspace_result","requestId":id,"status":"cancelled"}),
        Err(error) => json!({"type":"workspace_result","requestId":id,"status":"error",
            "error":{"code":error.code,"message":error.message}}),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_picker_reserves_and_releases_one_request() {
        use std::sync::{mpsc, Arc};
        let (send, results) = mpsc::channel();
        let (cancel, blocked) = mpsc::channel();
        let picker = Arc::default();
        WorkspaceRequests::start(
            &picker,
            "a".into(),
            true,
            Arc::new(move |packet| send.send(packet).unwrap()),
            move || {
                blocked.recv().unwrap();
                Ok(None)
            },
        );
        let (send, duplicates) = mpsc::channel();
        WorkspaceRequests::start(
            &picker,
            "b".into(),
            true,
            Arc::new(move |packet| send.send(packet).unwrap()),
            || panic!("duplicate picker started"),
        );
        assert_eq!(
            duplicates
                .recv_timeout(std::time::Duration::from_secs(3))
                .unwrap()["error"]["code"],
            "picker_busy"
        );
        cancel.send(()).unwrap();
        assert_eq!(
            results
                .recv_timeout(std::time::Duration::from_secs(3))
                .unwrap()["status"],
            "cancelled"
        );
        assert!(!picker.load(Ordering::Acquire));
    }
}
