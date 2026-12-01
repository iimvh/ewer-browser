use crate::bridge::Chrome;
use serde_json::{json, Value};
use std::{
    fs::{File, OpenOptions},
    io,
    os::windows::{ffi::OsStringExt, fs::OpenOptionsExt, io::AsRawHandle},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
};
use windows::Win32::{
    Foundation::{HANDLE, HWND},
    Storage::FileSystem::{
        FileIdInfo, GetFileInformationByHandle, GetFileInformationByHandleEx,
        GetFinalPathNameByHandleW, BY_HANDLE_FILE_INFORMATION, FILE_FLAG_BACKUP_SEMANTICS,
        FILE_ID_INFO, FILE_LIST_DIRECTORY, FILE_READ_ATTRIBUTES, VOLUME_NAME_DOS,
    },
    System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    },
    UI::Shell::{
        FileOpenDialog, IFileDialog, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_PICKFOLDERS,
        SIGDN_FILESYSPATH,
    },
};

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
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

fn win_error(code: i32) -> WorkspaceError {
    let (kind, message) = match code {
        2 | 3 => ("not_found", "Folder not found"),
        267 => ("not_directory", "The path is not a folder"),
        5 | 65 | 1326 => ("access_denied", "Access to the folder was denied"),
        15 | 21 | 51 | 53 | 54 | 55 | 58 | 59 | 64 | 67 | 121 | 1201 | 1222 | 1231 | 1232
        | 2250 => ("unavailable", "The drive or network folder is unavailable"),
        _ => ("workspace_error", "Cannot open the folder"),
    };
    WorkspaceError::new(
        kind,
        format!("{message} ({})", io::Error::from_raw_os_error(code)),
    )
}

fn io_error(error: io::Error) -> WorkspaceError {
    error
        .raw_os_error()
        .map(win_error)
        .unwrap_or_else(|| WorkspaceError::new("workspace_error", error.to_string()))
}

fn hresult_code(error: &windows::core::Error) -> Option<i32> {
    let code = error.code().0 as u32;
    (code >> 16 == 0x8007).then_some((code & 0xffff) as i32)
}

fn api_error(error: windows::core::Error) -> WorkspaceError {
    hresult_code(&error)
        .map(win_error)
        .unwrap_or_else(|| WorkspaceError::new("workspace_error", error.to_string()))
}

fn open(path: &Path, access: u32) -> io::Result<File> {
    OpenOptions::new()
        .access_mode(access)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0)
        .open(path)
}

fn fallback_identity(handle: HANDLE) -> Result<String, WorkspaceError> {
    let mut legacy = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(handle, &mut legacy) }.is_ok()
        && (legacy.nFileIndexHigh != 0 || legacy.nFileIndexLow != 0)
    {
        return Ok(format!(
            "file-legacy:{:08x}:{:08x}{:08x}",
            legacy.dwVolumeSerialNumber, legacy.nFileIndexHigh, legacy.nFileIndexLow
        ));
    }
    // Keep aliases deduplicated even when the filesystem only supports identification by name.
    let mut buffer = vec![0; 512];
    loop {
        let len =
            unsafe { GetFinalPathNameByHandleW(handle, &mut buffer, VOLUME_NAME_DOS) } as usize;
        if len == 0 {
            return Err(io_error(io::Error::last_os_error()));
        }
        if len < buffer.len() {
            let normalized: String = buffer[..len]
                .iter()
                .map(|unit| format!("{unit:04x}"))
                .collect();
            return Ok(format!("path:{normalized}"));
        }
        buffer.resize(len + 1, 0);
    }
}

pub fn validate_dir(path: &Path) -> Result<Directory, WorkspaceError> {
    if !path.is_absolute() {
        return Err(WorkspaceError::new(
            "workspace_error",
            "An absolute folder path is required",
        ));
    }
    let file = open(path, (FILE_LIST_DIRECTORY | FILE_READ_ATTRIBUTES).0).map_err(|error| {
        let result = io_error(error);
        if result.code == "not_found" {
            if let Some(root) = path
                .ancestors()
                .find(|p| p.has_root() && p.parent().is_none())
            {
                if let Err(error) = open(root, FILE_READ_ATTRIBUTES.0) {
                    let root_error = io_error(error);
                    return if root_error.code == "not_found" {
                        WorkspaceError::new("unavailable", root_error.message)
                    } else {
                        root_error
                    };
                }
            }
        }
        result
    })?;
    if !file.metadata().map_err(io_error)?.is_dir() {
        return Err(WorkspaceError::new(
            "not_directory",
            "The path is not a folder",
        ));
    }
    let handle = HANDLE(file.as_raw_handle());
    let mut info = FILE_ID_INFO::default();
    let identity = match unsafe {
        GetFileInformationByHandleEx(
            handle,
            FileIdInfo,
            (&mut info as *mut FILE_ID_INFO).cast(),
            std::mem::size_of::<FILE_ID_INFO>() as u32,
        )
    } {
        Ok(()) if info.FileId.Identifier.iter().any(|&byte| byte != 0) => {
            let id: String = info
                .FileId
                .Identifier
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect();
            format!("file:{:016x}:{id}", info.VolumeSerialNumber)
        }
        Ok(()) => fallback_identity(handle)?,
        Err(error) if matches!(hresult_code(&error), Some(1 | 50 | 87 | 120)) => {
            fallback_identity(handle)?
        }
        Err(error) => return Err(api_error(error)),
    };
    Ok(Directory {
        path: path.to_path_buf(),
        identity,
    })
}

fn pick_directory() -> Result<Option<Directory>, WorkspaceError> {
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { CoUninitialize() };
        }
    }
    let path = unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE)
            .ok()
            .map_err(api_error)?;
        let _apartment = Apartment;
        let dialog: IFileDialog =
            CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).map_err(api_error)?;
        dialog
            .SetOptions(
                dialog.GetOptions().map_err(api_error)?
                    | FOS_PICKFOLDERS
                    | FOS_FORCEFILESYSTEM
                    | FOS_NOCHANGEDIR,
            )
            .map_err(api_error)?;
        match dialog.Show(HWND::default()) {
            Ok(()) => {}
            Err(error) if hresult_code(&error) == Some(1223) => return Ok(None),
            Err(error) => return Err(api_error(error)),
        }
        let item = dialog.GetResult().map_err(api_error)?;
        let name = item.GetDisplayName(SIGDN_FILESYSPATH).map_err(api_error)?;
        let path = PathBuf::from(std::ffi::OsString::from_wide(name.as_wide()));
        CoTaskMemFree(Some(name.0.cast()));
        path
    };
    validate_dir(&path).map(Some)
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
                let path = message["path"]
                    .as_str()
                    .map(PathBuf::from)
                    .unwrap_or_default();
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
            reply(packet(&id, Err(io_error(error))));
        }
    }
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
    fn workspace_directory_errors() {
        let dir =
            std::env::temp_dir().join(format!("bk-directory-{}-Dự án có dấu", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("file");
        std::fs::write(&file, "").unwrap();
        assert_eq!(validate_dir(&dir).unwrap().path, dir);
        assert_eq!(validate_dir(&file).unwrap_err().code, "not_directory");
        assert_eq!(
            validate_dir(&dir.join("missing")).unwrap_err().code,
            "not_found"
        );
        assert_eq!(win_error(5).code, "access_denied");
        assert_eq!(win_error(53).code, "unavailable");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn workspace_refuses_coding_with_path_only_identity() {
        let directory = Directory {
            path: PathBuf::from(r"C:\storefront"),
            identity: "path:0062".into(),
        };
        assert_eq!(
            directory
                .require_identity(Some(&directory.identity))
                .unwrap_err()
                .code,
            "workspace_error"
        );
    }

    #[test]
    fn workspace_identity_keeps_aliases_and_case_sensitive_paths_distinct() {
        use std::{fs, process::Command};
        let root = std::env::temp_dir().join(format!("bk-identity-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let original = root.join("Original");
        let junction = root.join("Alias");
        fs::create_dir(&original).unwrap();
        let link = Command::new("cmd.exe")
            .args(["/d", "/c", "mklink", "/J"])
            .arg(&junction)
            .arg(&original)
            .output()
            .unwrap();
        if link.status.success() {
            assert_eq!(
                validate_dir(&original).unwrap().identity,
                validate_dir(&junction).unwrap().identity
            );
            fs::remove_dir(&junction).unwrap();
        } else {
            eprintln!(
                "Junction fixture skipped: {}",
                String::from_utf8_lossy(&link.stderr)
            );
        }
        let sensitive = root.join("sensitive");
        fs::create_dir(&sensitive).unwrap();
        let case = Command::new("fsutil.exe")
            .args(["file", "setCaseSensitiveInfo"])
            .arg(&sensitive)
            .arg("enable")
            .output()
            .unwrap();
        if case.status.success() {
            let upper = sensitive.join("Storefront");
            let lower = sensitive.join("storefront");
            fs::create_dir(&upper).unwrap();
            fs::create_dir(&lower).unwrap();
            assert_ne!(
                validate_dir(&upper).unwrap().identity,
                validate_dir(&lower).unwrap().identity
            );
        } else {
            eprintln!(
                "Case-sensitive fixture skipped: {}",
                String::from_utf8_lossy(&case.stdout)
            );
        }
        fs::remove_dir_all(root).unwrap();
    }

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
