//! Where the profile lives: the logins and site data every tab shares.
//!
//! The user may choose the folder once. The choice is kept in a small pointer file in the
//! application's own data folder, which never moves, so the profile can be found again at the
//! next start. Each engine keeps its files in its own folder inside the profile.
use super::auth;
use serde_json::{json, Value};
use std::{
    env, fs,
    path::{Path, PathBuf},
};

fn pointer() -> Option<PathBuf> {
    Some(auth::data_dir()?.join("location.json"))
}

/// Where the profile goes unless the user chooses another place.
pub fn default() -> PathBuf {
    auth::data_dir().unwrap_or_else(|| env::temp_dir().join("EwerBrowser"))
}

/// The folder the user chose, if they have.
pub fn chosen() -> Option<PathBuf> {
    let text = fs::read_to_string(pointer()?).ok()?;
    let path = PathBuf::from(serde_json::from_str::<Value>(&text).ok()?["profile"].as_str()?);
    path.is_absolute().then_some(path)
}

pub fn root() -> PathBuf {
    chosen().unwrap_or_else(default)
}

/// Chrome's files. This is the folder older versions used, so existing logins stay.
pub fn chrome() -> PathBuf {
    root().join("profile")
}

pub fn servo() -> PathBuf {
    root().join("servo")
}

/// What the application must ask the user before it can use the profile.
#[derive(Debug, PartialEq)]
pub enum Need {
    /// Nothing has been chosen yet.
    Choice,
    /// A folder was chosen but cannot be reached now, for example a drive that is unplugged.
    /// Starting with an empty profile instead would look like being logged out of everything.
    Reach(PathBuf),
}

pub fn need() -> Option<Need> {
    need_for(pointer().as_deref())
}

fn need_for(pointer: Option<&Path>) -> Option<Need> {
    let Some(pointer) = pointer else { return None };
    if !pointer.exists() {
        return Some(Need::Choice);
    }
    let path = fs::read_to_string(pointer).ok().and_then(|text| {
        let value: Value = serde_json::from_str(&text).ok()?;
        value["profile"].as_str().map(PathBuf::from)
    });
    match path {
        Some(path) if path.is_absolute() && path.is_dir() => None,
        Some(path) => Some(Need::Reach(path)),
        None => Some(Need::Choice),
    }
}

/// Why a folder cannot hold the profile, or `Ok` if it can.
pub fn check(dir: &Path) -> Result<(), String> {
    if !dir.is_absolute() {
        return Err("Choose a full folder path.".into());
    }
    if dir.parent().is_none() {
        return Err("Choose a folder, not a whole drive.".into());
    }
    fs::create_dir_all(dir).map_err(|e| format!("Ewer cannot create {}: {e}", dir.display()))?;
    let probe = dir.join(".ewer-write-test");
    fs::write(&probe, b"ok").map_err(|e| format!("Ewer cannot write in {}: {e}", dir.display()))?;
    let _ = fs::remove_file(probe);
    Ok(())
}

/// Use `dir` for the profile from now on.
pub fn choose(dir: &Path) -> Result<(), String> {
    check(dir)?;
    let pointer = pointer().ok_or("Ewer has no data folder to remember the choice in.")?;
    if let Some(parent) = pointer.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let text = json!({"profile": dir.to_string_lossy()}).to_string();
    // Through a temporary file, so a crash never leaves a pointer that reads as no choice.
    let temporary = pointer.with_extension("json.tmp");
    fs::write(&temporary, text).and_then(|_| fs::rename(&temporary, &pointer)).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = env::temp_dir().join(format!("ewer-location-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn no_pointer_means_the_user_has_not_chosen() {
        let dir = scratch("none");
        assert_eq!(need_for(Some(&dir.join("location.json"))), Some(Need::Choice));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_reachable_choice_needs_nothing_and_a_missing_one_is_not_replaced() {
        let dir = scratch("reach");
        let pointer = dir.join("location.json");
        let profile = dir.join("profile");
        fs::create_dir_all(&profile).unwrap();
        fs::write(&pointer, json!({"profile": profile.to_string_lossy()}).to_string()).unwrap();
        assert_eq!(need_for(Some(&pointer)), None);
        fs::remove_dir_all(&profile).unwrap();
        assert_eq!(need_for(Some(&pointer)), Some(Need::Reach(profile)));
        fs::write(&pointer, "not json").unwrap();
        assert_eq!(need_for(Some(&pointer)), Some(Need::Choice));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_folder_must_be_a_real_writable_folder_not_a_drive() {
        let dir = scratch("check");
        assert!(check(&dir.join("inner")).is_ok());
        assert!(check(Path::new("relative")).is_err());
        let root = dir.ancestors().last().unwrap().to_path_buf();
        assert!(check(&root).is_err(), "a whole drive was accepted");
        let file = dir.join("a-file");
        fs::write(&file, b"x").unwrap();
        assert!(check(&file).is_err(), "a file was accepted as a folder");
        let _ = fs::remove_dir_all(dir);
    }
}
