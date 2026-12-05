use super::wire::{read_line, write_line, Result};
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::Sha256;
use std::{
    env,
    fmt::Write as _,
    fs,
    io::{self, BufRead, Write},
    path::{Path, PathBuf},
};

/// Where the installation keeps its token and the chat's files.
pub fn data_dir() -> Option<PathBuf> {
    let folder = |name: &str| env::var_os(name).map(PathBuf::from).filter(|path| path.is_absolute());
    let (dir, earlier) = if cfg!(windows) {
        let base = folder("LOCALAPPDATA")?;
        (base.join("Zic"), base.join("EwerBrowser"))
    } else {
        let data = folder("XDG_DATA_HOME").or_else(|| Some(folder("HOME")?.join(".local").join("share")))?;
        (data.join("zic"), data.join("ewer-browser"))
    };
    // The product had another name. Move its folder once, so the profile and chats carry over.
    if !dir.exists() && earlier.is_dir() {
        let _ = fs::rename(&earlier, &dir);
    }
    Some(dir)
}

/// Create a folder only this user can enter. Windows folders inherit the installer's access list.
pub fn private_dir(path: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)
}

/// Write a file only this user can read.
pub fn write_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)?.write_all(bytes)
}

/// The token for the application that serves agents. The first run makes one, which the agent
/// clients this user starts then read from the same file.
pub fn token_or_create() -> Result<String> {
    if env::var_os("ZIC_TOKEN").is_none() {
        let dir = data_dir().ok_or(if cfg!(windows) { "LOCALAPPDATA unavailable" } else { "HOME unavailable" })?;
        let path = dir.join("agent.token");
        if !path.exists() {
            private_dir(&dir)?;
            write_private(&path, nonce()?.as_bytes())?;
        }
    }
    token()
}

pub fn token() -> Result<String> {
    let key = match env::var("ZIC_TOKEN") {
        Ok(key) => key,
        Err(env::VarError::NotPresent) => {
            let path = data_dir()
                .ok_or(if cfg!(windows) { "LOCALAPPDATA unavailable" } else { "HOME unavailable" })?
                .join("agent.token");
            fs::read_to_string(path).map_err(|e| {
                format!("Cannot read Zic installation token. Run the installer. {e}")
            })?
        }
        Err(error) => return Err(error.into()),
    };
    let key = key.trim_start_matches('\u{feff}').trim();
    if !(32..=256).contains(&key.len()) {
        return Err("Invalid Zic token length".into());
    }
    Ok(key.to_owned())
}

fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        write!(out, "{byte:02x}").unwrap();
    }
    out
}

pub fn nonce() -> Result<String> {
    let mut bytes = [0; 32];
    getrandom::getrandom(&mut bytes)
        .map_err(|e| format!("OS random generator unavailable: {e}"))?;
    Ok(hex(&bytes))
}

fn get_hex<'a>(message: &'a Value, key: &str) -> Result<&'a str> {
    message[key]
        .as_str()
        .filter(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or_else(|| "Invalid authentication handshake".into())
}

fn authenticator(key: &str, role: &[u8], client: &str, host: &str) -> Hmac<Sha256> {
    let mut mac =
        Hmac::<Sha256>::new_from_slice(key.as_bytes()).expect("HMAC accepts any key length");
    mac.update(b"zic/v1/");
    mac.update(role);
    mac.update(client.as_bytes());
    mac.update(host.as_bytes());
    mac
}

fn verify(mac: Hmac<Sha256>, proof: &str) -> Result<()> {
    let bytes = (0..64)
        .step_by(2)
        .map(|i| u8::from_str_radix(&proof[i..i + 2], 16))
        .collect::<std::result::Result<Vec<_>, _>>()?;
    mac.verify_slice(&bytes)
        .map_err(|_| "Authentication failed".into())
}
fn next(input: &mut impl BufRead) -> Result<Value> {
    read_line(input, 512)?.ok_or_else(|| "Peer disconnected during authentication".into())
}

pub fn accept(input: &mut impl BufRead, output: &mut impl Write, key: &str) -> Result<()> {
    let init = next(input)?;
    let client = get_hex(&init, "client_nonce")?;
    let host = nonce()?;
    let proof = authenticator(key, b"host", client, &host)
        .finalize()
        .into_bytes();
    write_line(output, &json!({"host_nonce":host, "proof":hex(&proof)}))?;
    let response = next(input)?;
    verify(
        authenticator(key, b"client", client, &host),
        get_hex(&response, "proof")?,
    )?;
    write_line(output, &json!({"authenticated":true}))
}
pub fn connect(input: &mut impl BufRead, output: &mut impl Write, key: &str) -> Result<()> {
    let client = nonce()?;
    write_line(output, &json!({"client_nonce":client}))?;
    let response = next(input)?;
    let host = get_hex(&response, "host_nonce")?;
    verify(
        authenticator(key, b"host", &client, host),
        get_hex(&response, "proof")?,
    )?;
    let proof = authenticator(key, b"client", &client, host)
        .finalize()
        .into_bytes();
    write_line(output, &json!({"proof":hex(&proof)}))?;
    if next(input)?["authenticated"] != true {
        return Err("Host did not accept credentials".into());
    }
    Ok(())
}
