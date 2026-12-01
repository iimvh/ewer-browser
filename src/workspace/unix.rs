use super::{Directory, WorkspaceError};
use crate::agents;
use std::{
    env, fs, io,
    os::unix::{ffi::OsStringExt, fs::MetadataExt},
    path::{Path, PathBuf},
    process::Command,
};

/// Linux error numbers.
fn unix_error(code: i32) -> WorkspaceError {
    let (kind, message) = match code {
        2 => ("not_found", "Folder not found"),
        20 => ("not_directory", "The path is not a folder"),
        1 | 13 => ("access_denied", "Access to the folder was denied"),
        5 | 6 | 19 | 107 | 110 | 112 | 113 | 116 => ("unavailable", "The drive or network folder is unavailable"),
        _ => ("workspace_error", "Cannot open the folder"),
    };
    WorkspaceError::new(kind, format!("{message} ({})", io::Error::from_raw_os_error(code)))
}

fn io_error(error: io::Error) -> WorkspaceError {
    error
        .raw_os_error()
        .map(unix_error)
        .unwrap_or_else(|| WorkspaceError::new("workspace_error", error.to_string()))
}

/// The device and inode name the folder itself, so a replaced folder at the same path differs.
pub fn validate_dir(path: &Path) -> Result<Directory, WorkspaceError> {
    if !path.is_absolute() {
        return Err(WorkspaceError::new("workspace_error", "An absolute folder path is required"));
    }
    // Drops a trailing separator and `.` parts.
    let path: PathBuf = path.components().collect();
    let info = fs::metadata(&path).map_err(io_error)?;
    if !info.is_dir() {
        return Err(WorkspaceError::new("not_directory", "The path is not a folder"));
    }
    fs::read_dir(&path).map_err(io_error)?;
    if path.to_str().is_none() {
        return Err(WorkspaceError::new("workspace_error", "The folder path is not valid UTF-8"));
    }
    Ok(Directory { identity: format!("file:{:x}:{:x}", info.dev(), info.ino()), path })
}

/// The desktop's folder dialog, from whichever of these tools is installed.
pub fn pick_directory() -> Result<Option<Directory>, WorkspaceError> {
    let unavailable = || WorkspaceError::new("picker_unavailable",
        "No folder dialog is available. Type the folder path instead, or install zenity, kdialog or yad.");
    if env::var_os("DISPLAY").is_none() && env::var_os("WAYLAND_DISPLAY").is_none() {
        return Err(unavailable());
    }
    let title = "--title=Choose a workspace folder";
    let home = env::var("HOME").unwrap_or_else(|_| "/".into());
    let dialogs: [(&str, Vec<&str>); 3] = [
        ("zenity", vec!["--file-selection", "--directory", title]),
        ("kdialog", vec!["--getexistingdirectory", &home, title]),
        ("yad", vec!["--file", "--directory", title]),
    ];
    let (program, arguments) = dialogs.into_iter()
        .find_map(|(name, arguments)| Some((agents::locate(name)?, arguments)))
        .ok_or_else(unavailable)?;
    let output = Command::new(program).args(arguments).output().map_err(io_error)?;
    match output.status.code() {
        Some(0) => {
            let mut bytes = output.stdout;
            if bytes.last() == Some(&b'\n') { bytes.pop(); }
            if bytes.is_empty() { return Ok(None); }
            validate_dir(&PathBuf::from(std::ffi::OsString::from_vec(bytes))).map(Some)
        }
        // Cancel, and yad's code for a closed window.
        Some(1 | 252) => Ok(None),
        _ => Err(unavailable()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folders_are_checked_and_identified() {
        let root = env::temp_dir().join(format!("bk-directory-{}-Dự án có dấu", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let original = root.join("Original");
        fs::create_dir_all(&original).unwrap();
        fs::write(root.join("file"), "").unwrap();
        let first = validate_dir(&original).unwrap();
        assert_eq!(first.path, original);
        assert_eq!(validate_dir(&root.join("Original/")).unwrap().path, original);
        // A link to the folder is the same folder.
        std::os::unix::fs::symlink(&original, root.join("Alias")).unwrap();
        assert_eq!(validate_dir(&root.join("Alias")).unwrap().identity, first.identity);
        // Another folder at the same path is not.
        fs::rename(&original, root.join("old")).unwrap();
        fs::create_dir(&original).unwrap();
        let second = validate_dir(&original).unwrap();
        assert_eq!(second.require_identity(Some(&first.identity)).unwrap_err().code, "identity_changed");
        assert_eq!(validate_dir(&root.join("file")).unwrap_err().code, "not_directory");
        assert_eq!(validate_dir(&root.join("file/below")).unwrap_err().code, "not_directory");
        assert_eq!(validate_dir(&root.join("missing")).unwrap_err().code, "not_found");
        assert_eq!(validate_dir(Path::new("relative")).unwrap_err().code, "workspace_error");
        assert_eq!(unix_error(13).code, "access_denied");
        assert_eq!(unix_error(116).code, "unavailable");
        fs::remove_dir_all(root).unwrap();
    }
}
