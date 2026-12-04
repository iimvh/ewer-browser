//! A minimal WebSocket client for Chrome's DevTools endpoint on the loopback interface.
//!
//! Only what the protocol needs: one text message per frame stream, ping answered, close
//! honoured. The peer is a child process of this program on 127.0.0.1, so the handshake
//! checks the status line and does not verify `Sec-WebSocket-Accept`.

use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::TcpStream;

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

const MAX_MESSAGE: usize = 256 * 1024 * 1024;

pub struct Reader {
    input: BufReader<TcpStream>,
    out: TcpStream,
}

pub struct Writer {
    out: TcpStream,
}

const BASE64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
fn base64(bytes: &[u8]) -> String {
    let mut text = String::new();
    for chunk in bytes.chunks(3) {
        let n = chunk.iter().enumerate().fold(0u32, |n, (i, b)| n | (*b as u32) << (16 - 8 * i));
        for i in 0..4 {
            if i <= chunk.len() {
                text.push(BASE64[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                text.push('=');
            }
        }
    }
    text
}

/// Open `ws://127.0.0.1:port/path` and return a reader and a writer for it.
pub fn connect(port: u16, path: &str) -> Result<(Reader, Writer)> {
    let stream = TcpStream::connect(("127.0.0.1", port))?;
    stream.set_nodelay(true)?;
    let mut key = [0u8; 16];
    getrandom::getrandom(&mut key)?;
    let mut out = stream.try_clone()?;
    write!(
        out,
        "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {}\r\nSec-WebSocket-Version: 13\r\n\r\n",
        base64(&key)
    )?;
    let mut input = BufReader::new(stream);
    let mut status = String::new();
    input.read_line(&mut status)?;
    if !status.starts_with("HTTP/1.1 101") {
        return Err(format!("DevTools refused the connection: {}", status.trim()).into());
    }
    loop {
        let mut line = String::new();
        if input.read_line(&mut line)? == 0 {
            return Err("DevTools closed during the handshake".into());
        }
        if line == "\r\n" {
            break;
        }
    }
    let writer = Writer { out: out.try_clone()? };
    Ok((Reader { input, out }, writer))
}

fn frame(opcode: u8, payload: &[u8]) -> Result<Vec<u8>> {
    let mut mask = [0u8; 4];
    getrandom::getrandom(&mut mask)?;
    let mut data = vec![0x80 | opcode];
    match payload.len() {
        n if n < 126 => data.push(0x80 | n as u8),
        n if n <= 0xFFFF => {
            data.push(0x80 | 126);
            data.extend((n as u16).to_be_bytes());
        }
        n => {
            data.push(0x80 | 127);
            data.extend((n as u64).to_be_bytes());
        }
    }
    data.extend(mask);
    data.extend(payload.iter().enumerate().map(|(i, b)| b ^ mask[i % 4]));
    Ok(data)
}

impl Writer {
    pub fn send(&mut self, text: &str) -> Result<()> {
        self.out.write_all(&frame(0x1, text.as_bytes())?)?;
        Ok(())
    }
    pub fn shutdown(&self) {
        let _ = self.out.shutdown(std::net::Shutdown::Both);
    }
}

impl Reader {
    /// The next text message, or `None` once the peer closes.
    pub fn next(&mut self) -> Result<Option<String>> {
        let mut message = Vec::new();
        loop {
            let mut head = [0u8; 2];
            match self.input.read_exact(&mut head) {
                Ok(()) => {}
                Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
                Err(e) => return Err(e.into()),
            }
            let (fin, opcode) = (head[0] & 0x80 != 0, head[0] & 0x0F);
            let masked = head[1] & 0x80 != 0;
            let length = match head[1] & 0x7F {
                126 => {
                    let mut b = [0u8; 2];
                    self.input.read_exact(&mut b)?;
                    u16::from_be_bytes(b) as u64
                }
                127 => {
                    let mut b = [0u8; 8];
                    self.input.read_exact(&mut b)?;
                    u64::from_be_bytes(b)
                }
                n => n as u64,
            };
            if length as usize + message.len() > MAX_MESSAGE {
                return Err("DevTools message is too large".into());
            }
            let mut mask = [0u8; 4];
            if masked {
                self.input.read_exact(&mut mask)?;
            }
            let mut payload = vec![0u8; length as usize];
            self.input.read_exact(&mut payload)?;
            if masked {
                payload.iter_mut().enumerate().for_each(|(i, b)| *b ^= mask[i % 4]);
            }
            match opcode {
                0x0 | 0x1 | 0x2 => {
                    message.extend(payload);
                    if fin {
                        return Ok(Some(String::from_utf8(message)?));
                    }
                }
                0x8 => return Ok(None),
                0x9 => self.out.write_all(&frame(0xA, &payload)?)?,
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::base64;
    #[test]
    fn base64_matches_the_standard_vectors() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    }
}
