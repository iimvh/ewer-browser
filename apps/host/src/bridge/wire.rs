use serde_json::Value;
use std::io::{self, BufRead, Read, Write};

pub const MAX_REQUEST: usize = 1024 * 1024;
pub const MAX_RESPONSE: usize = 8 * 1024 * 1024;
pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

pub fn read_native(input: &mut impl Read) -> Result<Option<Value>> {
    let mut header = [0u8; 4];
    if input.read(&mut header[..1])? == 0 {
        return Ok(None);
    }
    input.read_exact(&mut header[1..])?;
    let length = u32::from_le_bytes(header) as usize;
    if length == 0 || length > MAX_RESPONSE {
        return Err("Invalid Chrome native message size".into());
    }
    let mut bytes = vec![0; length];
    input.read_exact(&mut bytes)?;
    Ok(Some(serde_json::from_slice(&bytes)?))
}

/// One message framed for Chrome, which refuses frames over 1 MiB.
pub fn native_frame(message: &Value) -> Result<Vec<u8>> {
    let bytes = serde_json::to_vec(message)?;
    if bytes.len() > MAX_REQUEST {
        return Err("Command exceeds Chrome's 1 MiB frame limit".into());
    }
    let mut frame = (bytes.len() as u32).to_le_bytes().to_vec();
    frame.extend(bytes);
    Ok(frame)
}

pub fn write_native(output: &mut impl Write, message: &Value) -> Result<()> {
    output.write_all(&native_frame(message)?)?;
    output.flush()?;
    Ok(())
}

pub fn read_line(input: &mut impl BufRead, limit: usize) -> Result<Option<Value>> {
    let mut bytes = Vec::new();
    let count = input.take(limit as u64 + 1).read_until(b'\n', &mut bytes)?;
    if count == 0 {
        return Ok(None);
    }
    if count > limit || !bytes.ends_with(b"\n") {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Incomplete or oversized message",
        )
        .into());
    }
    Ok(Some(serde_json::from_slice(&bytes)?))
}

pub fn write_line(output: &mut impl Write, message: &Value) -> Result<()> {
    serde_json::to_writer(&mut *output, message)?;
    output.write_all(b"\n")?;
    output.flush()?;
    Ok(())
}
