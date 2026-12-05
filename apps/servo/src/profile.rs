//! The profile folder where logins and site data live: only one ewer-servo may use it at a time,
//! and on Windows its files are encrypted for the signed-in user.
use std::{
    fs::{self, File},
    path::Path,
};

/// Holds the profile for as long as it lives. Dropping it lets another process take the profile.
pub struct Profile {
    _lock: File,
}

pub fn open(dir: &Path) -> Result<Profile, String> {
    fs::create_dir_all(dir).map_err(|e| format!("Could not use the profile folder {}: {e}", dir.display()))?;
    let lock = lock(&dir.join("ewer.lock")).map_err(|e| {
        format!("The profile folder {} is in use by another Ewer window, or cannot be locked: {e}", dir.display())
    })?;
    if let Err(e) = encrypt(dir) {
        eprintln!("ewer-servo: the profile folder is not encrypted: {e}");
    }
    Ok(Profile { _lock: lock })
}

#[cfg(windows)]
fn lock(path: &Path) -> std::io::Result<File> {
    use std::os::windows::fs::OpenOptionsExt;
    // Share mode 0: nobody else can open the file while this handle lives, even after a crash
    // the system closes the handle, so a stale lock cannot remain.
    fs::OpenOptions::new().write(true).create(true).truncate(false).share_mode(0).open(path)
}

#[cfg(not(windows))]
fn lock(path: &Path) -> std::io::Result<File> {
    fs::OpenOptions::new().write(true).create(true).truncate(false).open(path)
}

/// Turn on NTFS encryption for the folder, so every file made in it is encrypted for this user
/// without Servo knowing. It is not available on every edition of Windows or on every drive.
#[cfg(windows)]
fn encrypt(dir: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "advapi32")]
    extern "system" {
        fn EncryptFileW(name: *const u16) -> i32;
    }
    extern "system" {
        fn GetFileAttributesW(name: *const u16) -> u32;
    }
    const ENCRYPTED: u32 = 0x4000;
    let wide: Vec<u16> = dir.as_os_str().encode_wide().chain(Some(0)).collect();
    // SAFETY: `wide` is a null-terminated UTF-16 path that outlives both calls.
    unsafe {
        let attributes = GetFileAttributesW(wide.as_ptr());
        if attributes != u32::MAX && attributes & ENCRYPTED != 0 {
            return Ok(());
        }
        if EncryptFileW(wide.as_ptr()) == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
    }
    Ok(())
}

#[cfg(not(windows))]
fn encrypt(_: &Path) -> Result<(), String> {
    Ok(())
}
