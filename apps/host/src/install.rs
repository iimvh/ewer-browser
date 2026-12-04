//! `ewer-browser install` and `uninstall`. The program copies itself into the user's folders,
//! adds a launcher and writes the MCP configuration that agents read. Nothing needs
//! administrator rights, and nothing outside the user's own folders is touched.

use crate::bridge::{auth, wire::Result};
use serde_json::json;
use std::{
    env, fs,
    path::{Path, PathBuf},
};

const NAME: &str = "Ewer Browser";
#[cfg(windows)]
const PROGRAM: &str = "ewer-browser.exe";
#[cfg(not(windows))]
const PROGRAM: &str = "ewer-browser";

/// Where the program is installed. `EWER_BROWSER_INSTALL_DIR` replaces it for tests.
fn install_dir() -> Result<PathBuf> {
    if let Some(dir) = env::var_os("EWER_BROWSER_INSTALL_DIR").map(PathBuf::from).filter(|p| p.is_absolute()) {
        return Ok(dir);
    }
    #[cfg(windows)]
    let dir = env::var_os("LOCALAPPDATA").map(|base| PathBuf::from(base).join("Programs").join("EwerBrowser"));
    #[cfg(not(windows))]
    let dir = auth::data_dir().map(|base| base.join("app"));
    dir.filter(|p| p.is_absolute()).ok_or_else(|| "The user's program folder is unknown.".into())
}

fn data_dir() -> Result<PathBuf> {
    auth::data_dir().ok_or_else(|| "The user's data folder is unknown.".into())
}

/// The file agents are told to use. It points at the installed program.
pub fn mcp_config(program: &Path) -> String {
    let config = json!({"mcpServers": {"ewer-browser": {"command": program.display().to_string(), "args": ["mcp"]}}});
    serde_json::to_string_pretty(&config).unwrap_or_default() + "\n"
}

/// A desktop launcher for Linux. Values with spaces are quoted as the specification asks.
#[cfg(any(unix, test))]
pub fn desktop_entry(program: &Path, icon: &Path) -> String {
    let quote = |path: &Path| format!("{:?}", path.display().to_string());
    format!(
        "[Desktop Entry]\nType=Application\nName={NAME}\nComment=Chat with local agents that drive a browser\nExec={}\nIcon={}\nTerminal=false\nCategories=Network;Utility;\nStartupWMClass=ewer-browser\n",
        quote(program),
        icon.display()
    )
}

/// Copy this program to `target`. A running copy cannot be overwritten, but it can be renamed.
fn place(target: &Path) -> Result<()> {
    let source = env::current_exe()?;
    if fs::canonicalize(&source).ok() == fs::canonicalize(target).ok() && target.exists() {
        return Err("This is the installed copy. Run the installer from the downloaded file.".into());
    }
    let parent = target.parent().ok_or("The install folder has no parent.")?;
    fs::create_dir_all(parent)?;
    let staged = parent.join(format!(".{PROGRAM}.new"));
    fs::copy(&source, &staged)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&staged, fs::Permissions::from_mode(0o755))?;
    }
    let old = parent.join(format!(".{PROGRAM}.old"));
    let _ = fs::remove_file(&old);
    if target.exists() {
        fs::rename(target, &old)?;
    }
    if let Err(e) = fs::rename(&staged, target) {
        let _ = fs::rename(&old, target);
        let _ = fs::remove_file(&staged);
        return Err(e.into());
    }
    let _ = fs::remove_file(&old);
    Ok(())
}

pub fn install() -> Result<String> {
    let dir = install_dir()?;
    let program = dir.join(PROGRAM);
    place(&program)?;
    let data = data_dir()?;
    auth::private_dir(&data)?;
    fs::write(data.join("mcp-config.json"), mcp_config(&program))?;
    platform::add(&program)?;
    Ok(format!(
        "{NAME} {} is installed in {}.\nOpen it from the Start menu or the application menu.\nAgents use {}.",
        env!("CARGO_PKG_VERSION"),
        dir.display(),
        data.join("mcp-config.json").display()
    ))
}

pub fn uninstall(purge: bool) -> Result<String> {
    let dir = install_dir()?;
    let data = data_dir()?;
    platform::remove()?;
    let _ = fs::remove_file(data.join("mcp-config.json"));
    // Only a folder this installer made is removed, never a path that merely has the right name.
    let ours = dir.join(PROGRAM).is_file();
    if ours {
        platform::delete_later(&dir, purge.then_some(&data));
    } else if purge {
        platform::delete_later(&data, None);
    }
    Ok(if purge {
        format!("{NAME} and its saved chats and browser profile are removed.")
    } else {
        format!("{NAME} is removed. Saved chats and the browser profile stay in {}.", data.display())
    })
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::os::windows::process::CommandExt;
    use windows::{
        core::{Interface, PCWSTR},
        Win32::{
            Foundation::ERROR_SUCCESS,
            System::{
                Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED},
                Registry::{
                    RegCloseKey, RegCreateKeyExW, RegDeleteTreeW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_WRITE,
                    REG_DWORD, REG_OPTION_NON_VOLATILE, REG_SZ,
                },
            },
            UI::Shell::{IShellLinkW, ShellLink},
        },
    };

    const UNINSTALL_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\EwerBrowser";

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(Some(0)).collect()
    }

    fn shortcut() -> Result<PathBuf> {
        let base = env::var_os("APPDATA").map(PathBuf::from).filter(|p| p.is_absolute()).ok_or("APPDATA is unknown.")?;
        Ok(base.join(r"Microsoft\Windows\Start Menu\Programs").join(format!("{NAME}.lnk")))
    }

    fn set(key: HKEY, name: &str, value: &str) -> Result<()> {
        let bytes: Vec<u8> = wide(value).iter().flat_map(|unit| unit.to_le_bytes()).collect();
        // SAFETY: `key` is open and the buffers outlive the call.
        let code = unsafe { RegSetValueExW(key, PCWSTR(wide(name).as_ptr()), 0, REG_SZ, Some(&bytes)) };
        if code == ERROR_SUCCESS { Ok(()) } else { Err(format!("Cannot write the registry value {name}: {code:?}").into()) }
    }

    fn set_number(key: HKEY, name: &str, value: u32) -> Result<()> {
        // SAFETY: as in `set`.
        let code = unsafe { RegSetValueExW(key, PCWSTR(wide(name).as_ptr()), 0, REG_DWORD, Some(&value.to_le_bytes())) };
        if code == ERROR_SUCCESS { Ok(()) } else { Err(format!("Cannot write the registry value {name}: {code:?}").into()) }
    }

    /// The start menu entry and the line in Windows Settings under Installed apps.
    pub fn add(program: &Path) -> Result<()> {
        let path = shortcut()?;
        if let Some(folder) = path.parent() {
            fs::create_dir_all(folder)?;
        }
        let text = program.display().to_string();
        let folder = program.parent().map(|p| p.display().to_string()).unwrap_or_default();
        // SAFETY: COM is started and stopped on this thread around the calls that need it.
        unsafe {
            let started = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
            let made = (|| -> windows::core::Result<()> {
                let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
                link.SetPath(PCWSTR(wide(&text).as_ptr()))?;
                link.SetWorkingDirectory(PCWSTR(wide(&folder).as_ptr()))?;
                link.SetIconLocation(PCWSTR(wide(&text).as_ptr()), 0)?;
                link.SetDescription(PCWSTR(wide(NAME).as_ptr()))?;
                link.cast::<IPersistFile>()?.Save(PCWSTR(wide(&path.display().to_string()).as_ptr()), true)
            })();
            if started {
                CoUninitialize();
            }
            made.map_err(|e| format!("Cannot create the start menu entry: {e}"))?;
        }
        let mut key = HKEY::default();
        // SAFETY: `key` receives the opened key, which is closed below.
        let code = unsafe {
            RegCreateKeyExW(HKEY_CURRENT_USER, PCWSTR(wide(UNINSTALL_KEY).as_ptr()), 0, PCWSTR::null(), REG_OPTION_NON_VOLATILE, KEY_WRITE, None, &mut key, None)
        };
        if code != ERROR_SUCCESS {
            return Err(format!("Cannot register the uninstaller: {code:?}").into());
        }
        let size = fs::metadata(program).map(|m| (m.len() / 1024) as u32).unwrap_or(0);
        let written = (|| {
            set(key, "DisplayName", NAME)?;
            set(key, "DisplayVersion", env!("CARGO_PKG_VERSION"))?;
            set(key, "InstallLocation", &folder)?;
            set(key, "DisplayIcon", &text)?;
            set(key, "UninstallString", &format!("\"{text}\" uninstall"))?;
            set(key, "QuietUninstallString", &format!("\"{text}\" uninstall"))?;
            set_number(key, "NoModify", 1)?;
            set_number(key, "NoRepair", 1)?;
            set_number(key, "EstimatedSize", size)
        })();
        // SAFETY: the key was opened above.
        unsafe { let _ = RegCloseKey(key); }
        written
    }

    pub fn remove() -> Result<()> {
        if let Ok(path) = shortcut() {
            let _ = fs::remove_file(path);
        }
        // SAFETY: the key name outlives the call; a missing key is not an error here.
        unsafe { let _ = RegDeleteTreeW(HKEY_CURRENT_USER, PCWSTR(wide(UNINSTALL_KEY).as_ptr())); }
        Ok(())
    }

    /// A program cannot delete the file it runs from, so a hidden command does it after this exits.
    pub fn delete_later(folder: &Path, more: Option<&PathBuf>) {
        let mut line = format!("ping -n 3 127.0.0.1 >nul & rmdir /s /q \"{}\"", folder.display());
        if let Some(extra) = more {
            line.push_str(&format!(" & rmdir /s /q \"{}\"", extra.display()));
        }
        let _ = std::process::Command::new("cmd.exe")
            .args(["/d", "/c"])
            .raw_arg(format!("\"{line}\""))
            .creation_flags(0x0800_0000)
            .spawn();
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;

    fn data_home() -> Result<PathBuf> {
        let folder = |name: &str| env::var_os(name).map(PathBuf::from).filter(|p| p.is_absolute());
        folder("XDG_DATA_HOME")
            .or_else(|| Some(folder("HOME")?.join(".local").join("share")))
            .ok_or_else(|| "HOME is unknown.".into())
    }

    fn entry() -> Result<PathBuf> {
        Ok(data_home()?.join("applications").join("ewer-browser.desktop"))
    }

    fn icon() -> Result<PathBuf> {
        Ok(data_home()?.join("icons").join("hicolor").join("256x256").join("apps").join("ewer-browser.png"))
    }

    pub fn add(program: &Path) -> Result<()> {
        let picture = icon()?;
        fs::create_dir_all(picture.parent().ok_or("No icon folder.")?)?;
        let data = crate::app::icon::data(256);
        let mut bytes = Vec::new();
        let mut encoder = png::Encoder::new(&mut bytes, data.width, data.height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.write_header()?.write_image_data(&data.rgba)?;
        fs::write(&picture, bytes)?;
        let path = entry()?;
        fs::create_dir_all(path.parent().ok_or("No applications folder.")?)?;
        fs::write(path, desktop_entry(program, &picture))?;
        Ok(())
    }

    pub fn remove() -> Result<()> {
        for path in [entry(), icon()].into_iter().flatten() {
            let _ = fs::remove_file(path);
        }
        Ok(())
    }

    pub fn delete_later(folder: &Path, more: Option<&PathBuf>) {
        // The running file may be deleted on Linux, so this finishes at once.
        let _ = fs::remove_dir_all(folder);
        if let Some(extra) = more {
            let _ = fs::remove_dir_all(extra);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agents_get_the_installed_program_with_the_mcp_argument() {
        let text = mcp_config(Path::new(r"C:\Users\a b\ewer-browser.exe"));
        let value: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(value["mcpServers"]["ewer-browser"]["args"][0], "mcp");
        assert_eq!(value["mcpServers"]["ewer-browser"]["command"], r"C:\Users\a b\ewer-browser.exe");
    }

    #[test]
    fn the_launcher_quotes_a_program_path_with_spaces() {
        let text = desktop_entry(Path::new("/home/a b/ewer-browser"), Path::new("/home/a b/icon.png"));
        assert!(text.contains("Exec=\"/home/a b/ewer-browser\"\n"));
        assert!(text.starts_with("[Desktop Entry]\n") && text.contains("Terminal=false"));
    }

    #[test]
    fn a_copy_replaces_an_installed_one_and_refuses_to_copy_onto_itself() {
        let root = env::temp_dir().join(format!("ewer-place-{}", std::process::id()));
        let target = root.join("bin").join(PROGRAM);
        place(&target).unwrap();
        assert!(target.is_file());
        // A second install over the first one works, and leaves no staging files.
        place(&target).unwrap();
        let names: Vec<_> = fs::read_dir(root.join("bin")).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(names.len(), 1, "{names:?}");
        let _ = fs::remove_dir_all(&root);
        assert!(place(&env::current_exe().unwrap()).is_err());
    }
}
