//! The Windows build is a window program, so it opens no console of its own. A command line
//! mode (`mcp`, `ui`, `--version`) still needs standard streams. An agent passes pipes, which
//! the program inherits. Started from a terminal there are none, so this joins that terminal.

#[cfg(windows)]
pub fn attach() {
    use windows::{
        core::w,
        Win32::{
            Foundation::{GENERIC_READ, GENERIC_WRITE, HANDLE},
            Storage::FileSystem::{CreateFileW, FILE_ATTRIBUTE_NORMAL, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING},
            System::Console::{
                AttachConsole, GetStdHandle, SetStdHandle, ATTACH_PARENT_PROCESS, STD_ERROR_HANDLE, STD_HANDLE,
                STD_INPUT_HANDLE, STD_OUTPUT_HANDLE,
            },
        },
    };
    // SAFETY: plain Win32 calls on this process's own standard handles.
    let missing = |which: STD_HANDLE| unsafe { GetStdHandle(which) }.map_or(true, |h: HANDLE| h.is_invalid() || h.0.is_null());
    unsafe {
        let wanted = [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE];
        if !wanted.iter().any(|&which| missing(which)) || AttachConsole(ATTACH_PARENT_PROCESS).is_err() {
            return;
        }
        for which in wanted.into_iter().filter(|&which| missing(which)) {
            let name = if which == STD_INPUT_HANDLE { w!("CONIN$") } else { w!("CONOUT$") };
            let access = if which == STD_INPUT_HANDLE { GENERIC_READ } else { GENERIC_WRITE };
            if let Ok(handle) =
                CreateFileW(name, access.0, FILE_SHARE_READ | FILE_SHARE_WRITE, None, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, None)
            {
                let _ = SetStdHandle(which, handle);
            }
        }
    }
}

#[cfg(not(windows))]
pub fn attach() {}

/// Tell the user why the window could not open. Without a console, a message on stderr is lost.
pub fn fail(message: &str) {
    eprintln!("{message}");
    #[cfg(windows)]
    show(message, true);
}

/// Print a result. A program started from a menu or a double click has no console, so the
/// message goes in a box instead.
pub fn say(message: &str) {
    #[cfg(windows)]
    {
        use windows::Win32::System::Console::{GetStdHandle, STD_OUTPUT_HANDLE};
        // SAFETY: reads this process's own standard output handle.
        let console = unsafe { GetStdHandle(STD_OUTPUT_HANDLE) }.map_or(false, |h| !h.is_invalid() && !h.0.is_null());
        if !console {
            show(message, false);
            return;
        }
    }
    println!("{message}");
}

#[cfg(windows)]
fn show(message: &str, error: bool) {
    use windows::{
        core::PCWSTR,
        Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_ICONINFORMATION, MB_OK},
    };
    let text: Vec<u16> = message.encode_utf16().chain(Some(0)).collect();
    let title: Vec<u16> = "Ewer Browser".encode_utf16().chain(Some(0)).collect();
    let icon = if error { MB_ICONERROR } else { MB_ICONINFORMATION };
    // SAFETY: both strings are null terminated and outlive the call.
    unsafe { MessageBoxW(None, PCWSTR(text.as_ptr()), PCWSTR(title.as_ptr()), MB_OK | icon) };
}
