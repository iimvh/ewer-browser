mod agents;
mod bridge;
mod chat;
mod mcp;
mod workspace;

use bridge::{auth, tool_error, wire, Chrome, ChromeComponent};
use chat::library;
use ewer_kernel::Kernel;
use mcp::tools;
use serde_json::{json, Value};
use std::{
    env,
    io::{self, BufReader},
    net::{Ipv4Addr, Shutdown, SocketAddrV4, TcpListener, TcpStream},
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc::{self, RecvTimeoutError},
        Arc,
    },
    thread,
    time::Duration,
};
use wire::{read_line, write_line, Result, MAX_REQUEST, MAX_RESPONSE};

const VERSION: &str = env!("CARGO_PKG_VERSION");
const TIMEOUT: Duration = Duration::from_secs(5);
/// Longer than the host's 45 s Chrome deadline.
const REPLY_WAIT: Duration = Duration::from_secs(55);
fn address() -> Result<SocketAddrV4> {
    let port = match env::var("EWER_BROWSER_PORT") {
        Ok(port) => port.parse::<u16>()?,
        Err(env::VarError::NotPresent) => 47831,
        Err(e) => return Err(e.into()),
    };
    if port == 0 {
        return Err("Invalid Ewer Browser port".into());
    }
    Ok(SocketAddrV4::new(Ipv4Addr::LOCALHOST, port))
}

fn dispatch(request: Value, chrome: &Chrome, session: &str, turn_id: Option<&str>) -> Option<Value> {
    let id = request.get("id");
    let error = |code: i32, message: &str| json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}});
    let Some(method) = request["method"].as_str() else {
        return Some(error(-32600, "Invalid Request"));
    };
    if request["jsonrpc"] != "2.0" {
        return Some(error(-32600, "Expected JSON-RPC 2.0"));
    }
    let id = id?;
    if !id.is_string() && !id.is_number() {
        return Some(error(-32600, "Invalid request id"));
    }
    let result = match method {
        "initialize" => {
            let supported = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];
            let version = request["params"]["protocolVersion"]
                .as_str()
                .filter(|v| supported.contains(v))
                .unwrap_or("2025-11-25");
            json!({"protocolVersion":version,"capabilities":{"tools":{}},"serverInfo":{"name":"ewer-browser","version":VERSION},"instructions":tools::INSTRUCTIONS})
        }
        "ping" => json!({}),
        // Chat sessions are named for their chat.
        "tools/list" => tools::list(session.starts_with("chat-")),
        "tools/call" => {
            let Some(name) = request["params"]["name"].as_str() else {
                return Some(error(-32602, "Missing tool name"));
            };
            let empty = json!({});
            let args = request["params"].get("arguments").unwrap_or(&empty);
            let Some(obj) = args.as_object() else {
                return Some(error(-32602, "Expected arguments object"));
            };
            if let Err(e) = tools::arguments(name, obj) {
                return Some(error(-32602, &e.to_string()));
            }
            // A chat's questions are answered before they reach here.
            if name == tools::ASK {
                tool_error("Only a side panel chat can ask the user.")
            } else {
                chrome.call_for_turn(session, turn_id, name, args).unwrap_or_else(tool_error)
            }
        }
        _ => return Some(error(-32601, "Method not found")),
    };
    Some(json!({"jsonrpc":"2.0","id":id,"result":result}))
}

fn client(mut stream: TcpStream, key: &str, chrome: &Chrome, chats: &chat::Chats) -> Result<()> {
    stream.set_read_timeout(Some(TIMEOUT))?;
    stream.set_write_timeout(Some(Duration::from_secs(10)))?;
    let mut input = BufReader::new(stream.try_clone()?);
    // The read timeout restarts with every byte, so also bound the whole handshake. A client
    // that trickles bytes must not keep one of the limited connection slots.
    let socket = stream.try_clone()?;
    let (authenticated, deadline) = mpsc::channel::<()>();
    thread::spawn(move || {
        if deadline.recv_timeout(TIMEOUT) == Err(RecvTimeoutError::Timeout) {
            let _ = socket.shutdown(Shutdown::Both);
        }
    });
    auth::accept(&mut input, &mut stream, key)?;
    drop(authenticated);
    // On Windows a cloned socket keeps its own timeout, so set it on the handle that reads.
    // An agent may think for minutes between calls.
    input.get_ref().set_read_timeout(None)?;
    let mut session = auth::nonce()?;
    // A client started for a panel chat joins that chat's browser session, which outlives
    // the client so tabs and handles carry over to the next turn.
    let mut chat = false;
    let mut turn_id = None;
    // A server that outlives turns, whose calls belong to whichever turn is running.
    let mut live = false;
    let mut chat_id = String::new();
    let result = (|| -> Result<()> {
        let mut first = true;
        while let Some(request) = read_line(&mut input, MAX_REQUEST)? {
            if std::mem::take(&mut first) && request["method"] == "ewer/chat" {
                let id = request["params"]["chat"].as_str().filter(|s| {
                    !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric())
                });
                let id = id.ok_or("Invalid browser chat id")?;
                turn_id = match request["params"].get("turnId") {
                    None => None,
                    Some(value) => Some(crate::chat::valid_id(value, 64).ok_or("Invalid browser turn id")?.to_owned()),
                };
                session = format!("chat-{id}");
                chat = true;
                live = request["params"]["live"] == true;
                chat_id = id.to_owned();
                continue;
            }
            let tool = (request["method"] == "tools/call").then(|| request["params"]["name"].as_str()).flatten()
                .map(str::to_owned);
            if live && tool.is_some() {
                match chats.live_turn(&chat_id) {
                    Some(running) => turn_id = running,
                    None => {
                        if let Some(request_id) = request.get("id") {
                            let ended = tool_error("This Ewer Browser turn has ended.");
                            write_line(&mut stream, &json!({"jsonrpc":"2.0","id":request_id,"result":ended}))?;
                        }
                        continue;
                    }
                }
            }
            if chat && tool.as_deref() == Some(tools::ASK) {
                if let Some(response) = ask(&request, chats, &chat_id, turn_id.as_deref()) {
                    if live {
                        chats.browser_result(&chat_id, tools::ASK, response["result"]["content"][0]["text"].as_str().unwrap_or(""));
                    }
                    write_line(&mut stream, &response)?;
                }
                continue;
            }
            if let Some(response) = dispatch(request, chrome, &session, turn_id.as_deref()) {
                if let Some(tool) = tool.as_deref().filter(|_| live) {
                    chats.browser_result(&chat_id, tool, response["result"]["content"][0]["text"].as_str().unwrap_or(""));
                }
                write_line(&mut stream, &response)?;
            }
        }
        Ok(())
    })();
    if !chat {
        let _ = chrome.call(&session, "disconnect", &json!({}));
    }
    result
}

/// Put the agent's question to the user and wait for the answer.
fn ask(request: &Value, chats: &chat::Chats, chat: &str, turn_id: Option<&str>) -> Option<Value> {
    let id = request.get("id")?;
    let arguments = request["params"]["arguments"].as_object();
    let checked = arguments.ok_or_else(|| "Expected arguments object".to_owned()).and_then(|arguments| {
        tools::arguments(tools::ASK, arguments).map_err(|e| e.to_string())?;
        chats.ask(chat, turn_id, arguments)
    });
    let result = match checked {
        Ok(text) => json!({"content":[{"type":"text","text":text}]}),
        Err(message) => tool_error(message),
    };
    Some(json!({"jsonrpc":"2.0","id":id,"result":result}))
}

fn listen() -> Result<(String, TcpListener)> {
    let key = auth::token()?;
    let addr = address()?;
    let listener = TcpListener::bind(addr).map_err(|e| {
        format!("Cannot bind {addr}. Another Ewer Browser may already be running. {e}")
    })?;
    Ok((key, listener))
}

/// Serve agents over the local port and take the user interface's messages on stdin, sending
/// its events on stdout in Native Messaging frames. This is the interface tests and other
/// front ends drive; the application window uses the same messages through channels.
fn ui_bus() -> Result<()> {
    let (key, listener) = listen()?;
    let key = Arc::new(key);
    let mut kernel = Kernel::new();
    kernel.install(ChromeComponent)?;
    kernel.install(chat::ChatComponent)?;
    let chrome = kernel
        .get::<Chrome>("browser")
        .ok_or("Chrome bridge failed to initialize")?;
    let chats = kernel
        .get::<chat::Chats>("chat")
        .ok_or("Chat service failed to initialize")?;
    let mut ready = json!({"type":"ready","version":VERSION,"capabilities":{
        "library":1,"workspace":1,"workspaceAgents":["claude","codex","cursor"]}});
    // A Linux desktop may have no folder dialog, so the panel also takes a typed path.
    if cfg!(unix) {
        ready["capabilities"]["workspacePath"] = json!(1);
    }
    let workspaces = workspace::WorkspaceRequests::new(Arc::clone(&chrome));
    let libraries = library::Requests::new(Arc::clone(&chrome));
    wire::write_native(&mut io::stdout().lock(), &ready)?;
    if let Some(events) = chrome.take_events() {
        thread::spawn(move || {
            for event in events {
                // A message over the frame limit is dropped; the rest still flow.
                if let Err(e) = wire::write_native(&mut io::stdout().lock(), &event) {
                    eprintln!("Dropped a message to the interface: {e}");
                }
            }
        });
    }
    let server = Arc::clone(&chrome);
    let running = Arc::clone(&chats);
    thread::spawn(move || {
        let clients = Arc::new(AtomicUsize::new(0));
        for stream in listener.incoming() {
            let Ok(stream) = stream else {
                break;
            };
            if clients.load(Ordering::Relaxed) >= 64 {
                continue;
            }
            clients.fetch_add(1, Ordering::Relaxed);
            let (clients, chrome, key, chats) =
                (Arc::clone(&clients), Arc::clone(&server), Arc::clone(&key), Arc::clone(&running));
            thread::spawn(move || {
                if let Err(e) = client(stream, &key, &chrome, &chats) {
                    eprintln!("Local client disconnected: {e}");
                }
                clients.fetch_sub(1, Ordering::Relaxed);
            });
        }
    });
    let mut input = io::stdin().lock();
    let result = (|| -> Result<()> {
        while let Some(message) = wire::read_native(&mut input)? {
            if message["type"] == "workspace" {
                workspaces.handle(&message);
            } else if message.get("type").is_none() && message.get("id").is_some() {
                chrome.deliver(&message);
            } else if message["type"] == "browser" && message["action"] == "end_chat" {
                if let Some(chat) = crate::chat::valid_id(&message["chat"], 64) {
                    chrome.end_chat(chat);
                }
            } else if message["type"] == "chat" {
                let mut message = message;
                // The agent hears which tabs it controls, unless the interface said so itself.
                if message["action"] == "send" && message.get("context").is_none() {
                    let context = crate::chat::valid_id(&message["chat"], 64).and_then(|chat| chrome.chat_context(chat));
                    if let Some(context) = context {
                        message["context"] = json!(context);
                    }
                }
                chats.handle(&message);
            } else if message["type"] == "library" {
                libraries.handle(message);
            }
        }
        Ok(())
    })();
    // Agents and servers started from the panel must not outlive the Chrome connection.
    chats.stop_all();
    libraries.stop_all();
    chrome.shutdown();
    result
}

fn mcp() -> Result<()> {
    let addr = address()?;
    let key = auth::token()?;
    let mut stream = TcpStream::connect_timeout(&addr.into(), TIMEOUT).map_err(|e| {
        format!("Start the Ewer Browser application first. {e}")
    })?;
    stream.set_read_timeout(Some(TIMEOUT))?;
    stream.set_write_timeout(Some(Duration::from_secs(10)))?;
    let mut input = BufReader::new(stream.try_clone()?);
    auth::connect(&mut input, &mut stream, &key)?;
    if let Ok(chat) = env::var("EWER_BROWSER_CHAT") {
        let mut params = json!({"chat":chat});
        if let Ok(turn) = env::var("EWER_BROWSER_TURN") {
            params["turnId"] = json!(turn);
        }
        if env::var_os("EWER_BROWSER_LIVE").is_some() {
            params["live"] = json!(true);
        }
        write_line(&mut stream, &json!({"jsonrpc":"2.0","method":"ewer/chat","params":params}))?;
    }
    // Set on the cloned handle that reads.
    input.get_ref().set_read_timeout(Some(REPLY_WAIT))?;
    let mut stdin = io::stdin().lock();
    let mut stdout = io::stdout().lock();
    while let Some(mut request) = read_line(&mut stdin, MAX_REQUEST)? {
        if request.get("id").is_none() {
            continue;
        }
        if request["method"] == "tools/call" && request["params"]["name"] == "upload_file" {
            match upload_path(&request["params"]["arguments"]["path"]) {
                Ok(path) => request["params"]["arguments"]["path"] = json!(path),
                Err(e) => {
                    let id = request["id"].clone();
                    write_line(&mut stdout, &json!({"jsonrpc":"2.0","id":id,"error":{"code":-32602,"message":e.to_string()}}))?;
                    continue;
                }
            }
        }
        write_line(&mut stream, &request)?;
        // A question waits for a person.
        let asking = request["method"] == "tools/call" && request["params"]["name"] == tools::ASK;
        if asking {
            input.get_ref().set_read_timeout(Some(chat::ASK_WAIT + TIMEOUT))?;
        }
        let response = read_line(&mut input, MAX_RESPONSE + MAX_REQUEST)?
            .ok_or("Chrome session disconnected")?;
        if asking {
            input.get_ref().set_read_timeout(Some(REPLY_WAIT))?;
        }
        write_line(&mut stdout, &response)?;
    }
    Ok(())
}

/// The agent's own process decides which files it may hand to a web page. Chrome starts the
/// host, so only this client sees the agent's environment. Without roots, uploads are off.
fn upload_path(raw: &Value) -> Result<String> {
    let roots = env::var_os("EWER_BROWSER_UPLOAD_ROOTS")
        .ok_or("upload_file is off. Set EWER_BROWSER_UPLOAD_ROOTS in this MCP server's environment to the directories agents may upload from.")?;
    let raw = raw.as_str().ok_or("Invalid path")?;
    let file = std::fs::canonicalize(raw).map_err(|_| format!("No file at {raw}"))?;
    if !file.is_file() {
        return Err(format!("{raw} is not a file").into());
    }
    let allowed = env::split_paths(&roots)
        .filter_map(|root| std::fs::canonicalize(root).ok())
        .any(|root| file.starts_with(&root));
    if !allowed {
        return Err(format!("{raw} is outside EWER_BROWSER_UPLOAD_ROOTS").into());
    }
    // Chrome expects an ordinary path, not the verbatim form canonicalize returns on Windows.
    let text = file.to_string_lossy();
    Ok(match text.strip_prefix(r"\\?\UNC\") {
        Some(rest) => format!(r"\\{rest}"),
        None => text.strip_prefix(r"\\?\").unwrap_or(&text).to_owned(),
    })
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        Some("mcp") if args.len() == 1 => mcp(),
        Some("--version") if args.len() == 1 => {
            println!("Ewer Browser {VERSION}");
            Ok(())
        }
        Some("ui") if args.len() == 1 => ui_bus(),
        _ => Err("Usage: ewer-browser mcp | ui | --version".into()),
    };
    if let Err(e) = result {
        eprintln!("{e}");
        std::process::exit(1);
    }
}
