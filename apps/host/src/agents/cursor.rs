//! Cursor CLI, kept running as an Agent Client Protocol server, one process for each
//! workspace. It has no setting that limits its tools or takes system instructions, so it works
//! only in a workspace, and the instructions open a chat's first message. It keeps the user's
//! own configuration: MCP servers, commands and skills. The browser tools are given to each
//! session.
use super::acp::{self, Connection, Failure, State};
use crate::agents::{self, Adapter, Model, Parse, Turn, SERVER};
use crate::{bridge::auth, chat::probe};
use serde_json::{json, Map, Value};
use std::{
    collections::HashMap,
    env, fs,
    path::{Path, PathBuf},
    process::Command,
    sync::{mpsc::{Receiver, RecvTimeoutError}, Arc, Mutex},
    time::{Duration, Instant},
};

/// How long a listed model catalogue is used before it is asked for again.
const MODELS_KEPT: Duration = Duration::from_secs(600);
/// `mcp list` starts every enabled server before it answers.
const MCP_WAIT: Duration = Duration::from_secs(40);
const START_WAIT: Duration = Duration::from_secs(60);
/// Opening a session loads the user's configuration and starts their MCP servers.
const SESSION_WAIT: Duration = Duration::from_secs(120);
const SETTING_WAIT: Duration = Duration::from_secs(30);
const POLL: Duration = Duration::from_millis(20);
/// The JSON-RPC code for "sign in first".
const AUTH_REQUIRED: i64 = -32000;

/// The model catalogue as Cursor last listed it, and when.
static MODELS: Mutex<Option<(Option<Instant>, Value)>> = Mutex::new(None);

fn catalogue_file() -> PathBuf {
    crate::chat::workspace().join("cursor-models.json")
}

/// The kept catalogue: this process's, or the one an earlier run saved.
fn catalogue() -> Value {
    let mut kept = acp::lock(&MODELS);
    kept.get_or_insert_with(|| {
        let saved = fs::read(catalogue_file()).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok());
        (None, saved.unwrap_or(Value::Null))
    }).1.clone()
}

/// Whether the catalogue is missing or old enough to ask for again.
pub fn models_are_stale() -> bool {
    catalogue();
    acp::lock(&MODELS).as_ref().is_none_or(|(at, list)| {
        list.is_null() || at.is_none_or(|at| at.elapsed() >= MODELS_KEPT)
    })
}

fn keep_catalogue(connection: &Connection) -> Result<(), Failure> {
    let list = connection.call("cursor/list_available_models", json!({}), SESSION_WAIT)?;
    if models_from(&list).is_empty() { return Err("Cursor listed no models.".into()); }
    let _ = auth::private_dir(&crate::chat::workspace());
    let _ = auth::write_private(&catalogue_file(), list.to_string().as_bytes());
    *acp::lock(&MODELS) = Some((Some(Instant::now()), list));
    Ok(())
}

pub fn has_models() -> bool {
    !models_from(&catalogue()).is_empty()
}

/// Ask Cursor for its models. Starts Cursor in the chat folder if needed.
pub fn refresh_models() -> Result<(), Failure> {
    let program = agents::locate("cursor-agent").ok_or("Cursor CLI was not found on PATH.")?;
    let folder = crate::chat::workspace();
    let _ = auth::private_dir(&folder);
    let connection = connect(&program, &folder)?;
    let listed = {
        let _busy = acp::lock(&connection.busy);
        keep_catalogue(&connection)
    };
    // Turns run in workspaces, which have their own connections.
    acp::discard(&connection);
    listed
}

/// The option that sets how much a model thinks, apart from whether it does at all.
fn effort_option(options: &Value) -> Option<&Value> {
    options.as_array()?.iter().find(|option| option["category"] == "thought_level" && option["id"] != "thinking")
}

/// The panel calls Cursor's own choice "auto", as its CLI does.
fn panel_id(model: &str) -> &str {
    if model == "default" { "auto" } else { model }
}

fn models_from(list: &Value) -> Vec<Model> {
    list["models"].as_array().into_iter().flatten().filter_map(|model| {
        let id = panel_id(model["value"].as_str()?).to_owned();
        let effort = effort_option(&model["configOptions"]);
        let efforts = effort.and_then(|option| option["options"].as_array()).into_iter().flatten()
            .filter_map(|level| level["value"].as_str().map(str::to_owned)).collect();
        Some(Model { id, efforts, effort: effort.and_then(|option| option["currentValue"].as_str().map(str::to_owned)) })
    }).collect()
}

/// A Cursor command that does not open a browser to sign in or colour its output.
fn command_in(program: &Path, directory: &Path) -> Command {
    let _ = auth::private_dir(&crate::chat::workspace());
    let mut command = Command::new(program);
    command.current_dir(directory).env("NO_OPEN_BROWSER", "1").env("NO_COLOR", "1")
        .env_remove("EWER_BROWSER_TOKEN");
    super::detach(&mut command);
    command
}

/// Text without terminal escape sequences.
fn plain(text: &str) -> String {
    let mut result = String::new();
    let mut characters = text.chars();
    while let Some(ch) = characters.next() {
        if ch != '\u{1b}' {
            if ch != '\r' { result.push(ch); }
        } else if characters.next() == Some('[') {
            characters.by_ref().find(|ch| ch.is_ascii_alphabetic());
        }
    }
    result
}

/// Each server's name and state from `mcp list`, whose lines read `name: status`.
fn server_states(output: &str) -> Vec<(String, &'static str)> {
    output.lines().filter_map(|line| {
        // An error message may hold more colons.
        let (name, status) = line.trim().split_once(": ")?;
        let status = status.to_ascii_lowercase();
        let state = if status.starts_with("ready") || status.starts_with("connected") { "ready" }
            else if status.starts_with("disabled") { "disabled" }
            else if status.contains("needs approval") { "needs_approval" }
            else if status.contains("authentication") { "needs_auth" }
            else if status.starts_with("loading") { "loading" }
            else if status.starts_with("error") { "error" }
            else { return None };
        Some((name.to_owned(), state))
    }).collect()
}

/// What Cursor says about the MCP servers it sees from this folder.
pub fn mcp_states(directory: &Path, pool: &probe::Pool) -> Result<Vec<(String, &'static str)>, String> {
    run_mcp(directory, &["list"], pool).map(|output| server_states(&output))
}

/// Turn a server on or off for this folder, as Cursor itself records it.
pub fn mcp_toggle(directory: &Path, name: &str, enabled: bool, pool: &probe::Pool) -> Result<(), String> {
    // A name starting with a dash would be read as an option.
    if name.starts_with('-') { return Err("The server name is invalid.".into()); }
    // Cursor rewrites its lists of servers, so two switches must not run at once.
    static SWITCHING: Mutex<()> = Mutex::new(());
    let _one = SWITCHING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    run_mcp(directory, &[if enabled { "enable" } else { "disable" }, name], pool).map(drop)
}

fn run_mcp(directory: &Path, arguments: &[&str], pool: &probe::Pool) -> Result<String, String> {
    let program = agents::locate("cursor-agent").ok_or("Cursor CLI was not found on PATH.")?;
    let mut command = command_in(&program, directory);
    command.arg("mcp").args(arguments);
    match probe::output(pool, &mut command, MCP_WAIT) {
        Ok((true, output)) => Ok(plain(&output)),
        Ok((false, _)) => Err(format!("Cursor CLI could not {} MCP servers.", arguments[0])),
        Err(reason) => Err(reason.into()),
    }
}

/// The command that serves the Agent Client Protocol in a folder. A workspace chat runs without
/// approval prompts, as the user's terminal would with `--force`.
fn server_command(program: &Path, folder: &Path) -> Command {
    let mut command = command_in(program, folder);
    command.args(["--force", "--sandbox", "disabled", "acp"]);
    command
}

fn connect(program: &Path, folder: &Path) -> Result<Arc<Connection>, Failure> {
    acp::connect(folder, || server_command(program, folder), |connection| {
        connection.call("initialize", json!({"protocolVersion":1,
            "clientInfo":{"name":"ewer-browser","version":env!("CARGO_PKG_VERSION")},
            "clientCapabilities":{"fs":{"readTextFile":false,"writeTextFile":false},"terminal":false,
                // Models are chosen by name, with their settings apart.
                "_meta":{"parameterizedModelPicker":true}}}), START_WAIT).map(drop)
    })
}

/// The browser tools, for one chat's session. The server outlives turns, so it asks the host
/// which turn each call belongs to.
fn browser_server(chat: &str, program: &Path) -> Value {
    let mut variables = vec![("EWER_BROWSER_CHAT".to_owned(), chat.to_owned()), ("EWER_BROWSER_LIVE".to_owned(), "1".to_owned())];
    // Where the installation token is on either system, or the token itself.
    for name in ["EWER_BROWSER_PORT", "EWER_BROWSER_TOKEN", "LOCALAPPDATA", "XDG_DATA_HOME", "SYSTEMROOT"] {
        if let Ok(value) = env::var(name) {
            variables.push((name.to_owned(), value));
        }
    }
    let variables: Vec<_> = variables.into_iter().map(|(name, value)| json!({"name":name,"value":value})).collect();
    json!([{"name":SERVER,"command":program,"args":["mcp"],"env":variables}])
}

/// What a message needs from the connection.
pub struct Target<'a> {
    pub program: &'a Path,
    pub workspace: &'a Path,
    pub chat: &'a str,
    /// This executable, which serves the browser tools over MCP.
    pub mcp_program: &'a Path,
    /// The session of the chat's earlier messages.
    pub session: Option<&'a str>,
    pub model: &'a str,
    pub effort: Option<&'a str>,
}

struct Session {
    id: String,
    /// No message has been sent to it, so it needs the instructions.
    new: bool,
    notice: Option<&'static str>,
}

fn open_session(connection: &Connection, state: &mut State, target: &Target) -> Result<Session, Failure> {
    let servers = browser_server(target.chat, target.mcp_program);
    let mut notice = None;
    if let Some(id) = target.session {
        let unused = state.unused.get(target.chat).is_some_and(|unused| unused == id);
        if state.sessions.contains(id) {
            return Ok(Session { id: id.to_owned(), new: unused, notice: None });
        }
        match connection.call("session/load", json!({"sessionId":id,"cwd":target.workspace,"mcpServers":servers}), SESSION_WAIT) {
            Ok(loaded) => {
                state.sessions.insert(id.to_owned());                state.options = loaded["configOptions"].clone();
                return Ok(Session { id: id.to_owned(), new: false, notice: None });
            }
            Err(failure) if failure.code == Some(AUTH_REQUIRED) || !connection.alive() => return Err(failure),
            Err(_) => notice = Some("Cursor could not restore the earlier conversation, so this message starts a new one."),
        }
    }
    if let Some(id) = state.unused.get(target.chat) {
        return Ok(Session { id: id.clone(), new: true, notice });
    }
    let opened = connection.call("session/new", json!({"cwd":target.workspace,"mcpServers":servers}), SESSION_WAIT)?;
    let id = opened["sessionId"].as_str().filter(|id| !id.is_empty() && id.len() <= 128)
        .ok_or("Cursor did not return a session.")?.to_owned();
    state.sessions.insert(id.clone());
    state.unused.insert(target.chat.to_owned(), id.clone());
    state.options = opened["configOptions"].clone();
    Ok(Session { id, new: true, notice })
}

/// The agent's current value of a setting.
fn current<'a>(options: &'a Value, id: &str) -> Option<&'a str> {
    options.as_array()?.iter().find(|option| option["id"] == id)?["currentValue"].as_str()
}

/// Choose the model and thinking level. Each change is a request to Cursor's service, so only
/// what differs is sent. Cursor keeps the choice as its default.
fn choose(connection: &Connection, state: &mut State, session: &str, target: &Target) -> Result<(), Failure> {
    let set = |state: &mut State, id: &str, value: &str| -> Result<(), Failure> {
        let changed = connection.call("session/set_config_option",
            json!({"sessionId":session,"configId":id,"value":value}), SETTING_WAIT)?;
        state.options = changed["configOptions"].clone();
        Ok(())
    };
    let model = if target.model == "auto" { "default" } else { target.model };
    if current(&state.options, "model") != Some(model) {
        set(state, "model", model)?;
    }
    let default = models_from(&catalogue()).into_iter().find(|m| m.id == target.model).and_then(|m| m.effort);
    let wanted = target.effort.map(str::to_owned).or(default);
    let option = effort_option(&state.options).and_then(|option| option["id"].as_str().map(str::to_owned));
    if let (Some(id), Some(wanted)) = (option, wanted) {
        if current(&state.options, &id) != Some(&wanted) {
            set(state, &id, &wanted)?;
        }
    }
    Ok(())
}

/// Start Cursor and the chat's session ahead of its next message.
pub fn prepare(target: &Target) -> Result<(), Failure> {
    let connection = connect(target.program, target.workspace)?;
    let mut state = acp::lock(&connection.busy);
    let session = open_session(&connection, &mut state, target)?;
    choose(&connection, &mut state, &session.id, target)
}

/// What a running turn needs from the host.
pub struct Hooks<'a> {
    pub emit: &'a dyn Fn(Value),
    pub stopped: &'a dyn Fn() -> bool,
    /// Given the connection, so that Stop can close it while a request is waiting.
    pub connected: &'a dyn Fn(&Arc<Connection>),
    /// The panel's answers to the agent's questions.
    pub answers: &'a Receiver<Value>,
    /// What a browser tool returned, which Cursor does not report.
    pub browser_result: &'a dyn Fn(&str) -> Option<String>,
}

/// A request from the agent that waits for the user.
struct Question {
    /// The id the response goes to.
    request: Value,
    kind: &'static str,
    params: Value,
}

/// Send one message and stream its turn until the agent ends it.
pub fn turn(target: &Target, instructions: &str, context: &str, text: &str, parse: &mut Parse, hooks: &Hooks)
    -> Result<(), Failure> {
    let started = Instant::now();
    let stopped = || -> Result<(), Failure> { if (hooks.stopped)() { Err("Stopped.".into()) } else { Ok(()) } };
    let connection = connect(target.program, target.workspace)?;
    (hooks.connected)(&connection);
    stopped()?;
    let mut state = acp::lock(&connection.busy);
    let session = open_session(&connection, &mut state, target)?;
    choose(&connection, &mut state, &session.id, target)?;
    stopped()?;
    (hooks.emit)(json!({"type":"session","id":session.id}));
    if let Some(notice) = session.notice {
        (hooks.emit)(json!({"type":"notice","text":notice}));
    }
    let prompt = Cursor::prompt(session.new.then_some(instructions), context, text);
    let (_listening, sender, messages) = connection.listen(&session.id);
    let request = connection.request("session/prompt",
        json!({"sessionId":session.id,"prompt":[{"type":"text","text":prompt}]}), &sender)?;
    state.unused.remove(target.chat);
    let mut questions: HashMap<String, Question> = HashMap::new();
    let mut asked = 0;
    let outcome = loop {
        if (hooks.stopped)() {
            // Cancelled, then closed: a command the agent started must not keep running.
            let _ = connection.notify("session/cancel", json!({"sessionId":session.id}));
            acp::discard(&connection);
            break Err("Stopped.".into());
        }
        while let Ok(answer) = hooks.answers.try_recv() {
            let Some(id) = answer["id"].as_str() else { continue };
            let Some(question) = questions.get(id) else { continue };
            let Some(response) = response(question.kind, &question.params, &answer) else { continue };
            connection.respond(&question.request, response)?;
            (hooks.emit)(json!({"type":"question_closed","id":id,"skipped":answer["skip"] == true}));
            questions.remove(id);
        }
        let message = match messages.recv_timeout(POLL) {
            Ok(message) => message,
            Err(RecvTimeoutError::Timeout) if connection.alive() => continue,
            Err(_) => {
                let errors = parse.secrets.scrub(&connection.errors());
                break Err(Failure { code: None, message: format!("Cursor stopped during the turn. {}", agents::clip(errors.trim(), 1500)) });
            }
        };
        let Some(method) = message["method"].as_str() else {
            if message["id"] == request { break acp::result(message); }
            continue;
        };
        if message.get("id").is_none() {
            if method == "session/update" {
                for mut event in update(&message["params"]["update"], parse) {
                    fill_browser_result(&mut event, parse, hooks);
                    (hooks.emit)(event);
                }
            }
            continue;
        }
        let params = &message["params"];
        let kind = match method {
            "cursor/ask_question" => "questions",
            "cursor/create_plan" => "plan",
            "session/request_permission" => {
                // Web requests ask although the chat runs without approvals, as the terminal
                // would not. Anything else that still asks is the user's to decide.
                let web = params["toolCall"]["toolCallId"].as_str().is_some_and(|id| id.starts_with("web_"));
                if web {
                    connection.respond(&message["id"], json!({"outcome":{"outcome":"selected","optionId":"allow-once"}}))?;
                    continue;
                }
                "permission"
            }
            // Notes about to-do lists and subtasks need no answer of substance.
            "cursor/update_todos" | "cursor/task" | "cursor/generate_image" => {
                connection.respond(&message["id"], json!({}))?;
                continue;
            }
            _ => {
                connection.refuse(&message["id"], "Ewer Browser does not support this request.")?;
                continue;
            }
        };
        asked += 1;
        let id = format!("q{asked}");
        parse_flush(parse, hooks);
        (hooks.emit)(question_event(&id, kind, params, parse));
        questions.insert(id, Question { request: message["id"].clone(), kind, params: params.clone() });
    };
    for id in questions.keys() {
        (hooks.emit)(json!({"type":"question_closed","id":id,"skipped":true}));
    }
    // After an error the process may be in any state.
    let result = outcome.inspect_err(|_| acp::discard(&connection))?;
    parse_flush(parse, hooks);
    // Steps the agent never finished.
    parse.coding_steps.clear();
    let ok = result["stopReason"] == "end_turn";
    if !ok {
        let reason = result["stopReason"].as_str().unwrap_or("unknown");
        (hooks.emit)(json!({"type":"error","message":format!("Cursor ended the turn: {reason}.")}));
    }
    (hooks.emit)(json!({"type":"done","ok":ok,"ms":started.elapsed().as_millis() as u64,"session":session.id}));
    Ok(())
}

fn parse_flush(parse: &mut Parse, hooks: &Hooks) {
    if let Some(event) = parse.flush(false) {
        (hooks.emit)(event);
    }
}

/// Whether the failure means the user must sign in.
pub fn signed_out(failure: &Failure) -> bool {
    failure.code == Some(AUTH_REQUIRED)
}

fn fill_browser_result(event: &mut Value, parse: &mut Parse, hooks: &Hooks) {
    if event["type"] != "tool_result" { return; }
    let Some(name) = event["id"].as_str().and_then(|id| parse.browser.remove(id)) else { return };
    if let Some(text) = (hooks.browser_result)(&name) {
        event["text"] = json!(parse.clip(&text, 400));
    }
}

/// What the panel shows for a request that waits for the user.
fn question_event(id: &str, kind: &str, params: &Value, parse: &Parse) -> Value {
    let text = |value: &Value, max| parse.clip(value.as_str().unwrap_or(""), max);
    let option = |id: &Value, label: &Value| json!({"id":id,"label":text(label, 300)});
    let mut event = json!({"type":"question","id":id,"kind":kind});
    match kind {
        "questions" => {
            event["title"] = json!(text(&params["title"], 300));
            event["questions"] = params["questions"].as_array().into_iter().flatten().take(16).map(|question| json!({
                "id":question["id"],"prompt":text(&question["prompt"], 1000),"multiple":question["allowMultiple"] == true,
                "options":question["options"].as_array().into_iter().flatten().take(32)
                    .map(|o| option(&o["id"], &o["label"])).collect::<Vec<_>>()})).collect();
        }
        "plan" => {
            event["title"] = json!(text(&params["name"], 300));
            let overview = params["overview"].as_str().unwrap_or("");
            let plan = params["plan"].as_str().unwrap_or("");
            let joined = [overview, plan].into_iter().filter(|part| !part.trim().is_empty()).collect::<Vec<_>>().join("\n\n");
            event["plan"] = json!(parse.clip(&joined, 32 * 1024));
        }
        _ => {
            event["title"] = json!(text(&params["toolCall"]["title"], 600));
            // "Always" would change the user's Cursor permissions for good.
            let options: Vec<_> = params["options"].as_array().into_iter().flatten()
                .filter(|o| o["kind"] != "allow_always").map(|o| option(&o["optionId"], &o["name"])).collect();
            event["questions"] = json!([{"id":"permission","prompt":"Cursor asks for permission.","multiple":false,"options":options}]);
        }
    }
    event
}

/// The response for the panel's answer, or nothing if the answer does not fit the question.
fn response(kind: &str, params: &Value, answer: &Value) -> Option<Value> {
    let skip = answer["skip"] == true;
    let chosen = |question: &str| -> Vec<&str> {
        answer["answers"].as_array().into_iter().flatten().filter(|a| a["question"] == question)
            .flat_map(|a| a["options"].as_array().into_iter().flatten().filter_map(Value::as_str)).collect()
    };
    let outcome = match kind {
        "plan" if skip => json!({"outcome":"rejected","reason":"The user rejected the plan."}),
        "plan" => json!({"outcome":"accepted"}),
        "questions" if skip => json!({"outcome":"skipped","reason":"The user skipped the questions."}),
        "questions" => {
            let mut answers = Vec::new();
            for question in params["questions"].as_array()? {
                let id = question["id"].as_str()?;
                let selected = chosen(id);
                let offered = |option: &str| question["options"].as_array().into_iter().flatten().any(|o| o["id"] == option);
                if !selected.iter().all(|option| offered(option))
                    || (selected.len() > 1 && question["allowMultiple"] != true) { return None; }
                if !selected.is_empty() {
                    answers.push(json!({"questionId":id,"selectedOptionIds":selected}));
                }
            }
            if answers.is_empty() { return None; }
            json!({"outcome":"answered","answers":answers})
        }
        _ if skip => json!({"outcome":"cancelled"}),
        _ => {
            let option = *chosen("permission").first()?;
            if !params["options"].as_array()?.iter().any(|o| o["optionId"] == option && o["kind"] != "allow_always") { return None; }
            json!({"outcome":"selected","optionId":option})
        }
    };
    Some(json!({"outcome":outcome}))
}

/// One `session/update`: reply text, or a step the agent takes. A step is announced once its
/// input is complete.
fn update(update: &Value, state: &mut Parse) -> Vec<Value> {
    let mut events = vec![];
    match update["sessionUpdate"].as_str() {
        Some("agent_message_chunk") => {
            events.extend(state.stream(update["content"]["text"].as_str().unwrap_or("")));
        }
        Some("tool_call" | "tool_call_update") => {
            let Some(id) = update["toolCallId"].as_str() else { return events };
            let call = state.calls.entry(id.to_owned()).or_default();
            // Updates carry only what changed.
            for key in ["kind", "title", "rawInput", "rawOutput", "content", "status"] {
                if !update[key].is_null() { call.insert(key.into(), update[key].clone()); }
            }
            let call = Value::Object(call.clone());
            // Questions and plans appear as cards instead.
            if matches!(call["rawInput"]["_toolName"].as_str(), Some("askQuestion" | "createPlan")) { return events; }
            let status = call["status"].as_str().unwrap_or("pending");
            if status == "pending" { return events; }
            let complete = matches!(status, "completed" | "failed");
            let (name, input) = describe(&call, state);
            if state.coding_steps.insert(id.to_owned()) {
                events.extend(state.flush(false));
                if call["rawInput"]["providerIdentifier"].as_str().is_some_and(|server| server.ends_with(SERVER)) {
                    state.browser.insert(id.to_owned(), name.clone());
                }
                events.push(json!({"type":"tool","id":id,"name":name,"input":input}));
            }
            if complete {
                state.coding_steps.remove(id);
                state.calls.remove(id);
                events.push(step_result(id, &call, &input, state));
            }
        }
        _ => {}
    }
    events
}

/// The panel's name and input for a step.
fn describe(call: &Value, state: &Parse) -> (String, Value) {
    let input = &call["rawInput"];
    let kind = call["kind"].as_str().unwrap_or("other");
    if let Some(command) = input["command"].as_str().filter(|_| kind == "execute") {
        return ("command_execution".into(), json!({"command":state.activity(command, 300)}));
    }
    if let Some(path) = input["path"].as_str().filter(|_| matches!(kind, "edit" | "delete")) {
        let kind = if kind == "edit" { "update" } else { "delete" };
        return ("file_change".into(), json!({"changes":[{"path":state.activity(path, 300),"kind":kind}]}));
    }
    if let Some(tool) = input["toolName"].as_str() {
        let server = input["providerIdentifier"].as_str().unwrap_or("");
        let name = if server.ends_with(SERVER) { tool.to_owned() } else { format!("mcp__{server}__{tool}") };
        return (state.secrets.scrub(&name), state.input(&input["args"]));
    }
    let name = input["_toolName"].as_str().unwrap_or_else(|| if kind == "other" {
        call["title"].as_str().unwrap_or("tool")
    } else { kind });
    let mut rest: Map<String, Value> = input.as_object().cloned().unwrap_or_default();
    rest.remove("_toolName");
    (state.clip(name, 80), state.input(&Value::Object(rest)))
}

fn step_result(id: &str, call: &Value, input: &Value, state: &Parse) -> Value {
    let output = &call["rawOutput"];
    let command = call["kind"] == "execute";
    let failure = ["error", "rejected", "permissionDenied"].iter().find(|key| !output[**key].is_null() && output[**key] != false);
    let ok = call["status"] != "failed" && failure.is_none()
        && output["exitCode"].as_i64().is_none_or(|code| code == 0);
    let text = if command {
        let printed = |key: &str| output[key].as_str().unwrap_or("");
        format!("{}{}", printed("stdout"), printed("stderr"))
    } else if let Some(key) = failure {
        output["reason"].as_str().or(output[*key].as_str()).map_or_else(|| format!("The step ended with: {key}"), str::to_owned)
    } else {
        output["content"].as_str().unwrap_or("").to_owned()
    };
    let text = if command || matches!(call["kind"].as_str(), Some("edit" | "delete")) { state.activity(&text, 400) }
        else { state.clip(&text, 400) };
    let mut event = json!({"type":"tool_result","id":id,"ok":ok,"text":text});
    if command {
        event["input"] = input.clone();
        if !output["exitCode"].is_null() { event["exitCode"] = output["exitCode"].clone(); }
    }
    event
}

/// Cursor runs a command or skill for every `/name` that starts the prompt or follows a space.
/// A zero width space keeps text from a web page, such as a tab title, from doing that.
fn inert(text: &str) -> String {
    let mut result = String::with_capacity(text.len());
    let mut boundary = true;
    for ch in text.chars() {
        if ch == '/' && boundary { result.push('\u{200b}'); }
        boundary = ch.is_whitespace() || ch == '\u{feff}';
        result.push(ch);
    }
    result
}

pub struct Cursor;

impl Cursor {
    /// The prompt for one turn. The user's own text is passed as typed, so Cursor expands the
    /// commands and skills named in it.
    pub fn prompt(instructions: Option<&str>, context: &str, text: &str) -> String {
        let mut parts = Vec::new();
        if let Some(instructions) = instructions {
            parts.push(format!("[Instructions]\n{}", inert(instructions)));
        }
        if !context.is_empty() {
            parts.push(format!("[Browser]\n{}", inert(context)));
        }
        if parts.is_empty() { return text.to_owned(); }
        parts.push(format!("[User]\n{text}"));
        parts.join("\n\n")
    }
}

impl Adapter for Cursor {
    fn name(&self) -> &'static str {
        "cursor"
    }
    fn label(&self) -> &'static str {
        "Cursor CLI"
    }
    // The installer also adds `agent`, a name other programs may use.
    fn program(&self) -> &'static str {
        "cursor-agent"
    }
    fn workspace_only(&self) -> bool {
        true
    }
    /// What Cursor last listed. The host asks again in the background when it is old.
    fn models(&self) -> Vec<Model> {
        models_from(&catalogue())
    }
    /// The server that turns go through, rather than one command for each.
    fn command(&self, program: &Path, turn: &Turn) -> Command {
        server_command(program, turn.workspace.unwrap_or_else(|| Path::new(".")))
    }
    /// One message of the server.
    fn parse(&self, line: &str, state: &mut Parse) -> Vec<Value> {
        match serde_json::from_str::<Value>(line) {
            Ok(message) if message["method"] == "session/update" => update(&message["params"]["update"], state),
            _ => vec![],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chat::library::Secrets;

    fn run(updates: &[Value], state: &mut Parse) -> Vec<Value> {
        updates.iter().flat_map(|u| Cursor.parse(&json!({"method":"session/update","params":{"update":u}}).to_string(), state)).collect()
    }

    #[test]
    fn replies_and_steps_become_panel_events() {
        let chunk = |text: &str| json!({"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":text}});
        let mut state = Parse::default();
        let events = run(&[
            chunk("Let me look."),
            json!({"sessionUpdate":"tool_call","toolCallId":"s","kind":"execute","status":"pending","rawInput":{"command":"ls"}}),
            json!({"sessionUpdate":"tool_call","toolCallId":"m","kind":"other","status":"pending",
                "rawInput":{"providerIdentifier":"ewer-browser","toolName":"list_tabs","args":{}}}),
            json!({"sessionUpdate":"tool_call_update","toolCallId":"s","status":"in_progress"}),
            json!({"sessionUpdate":"tool_call_update","toolCallId":"m","status":"completed","rawOutput":{"success":true}}),
            json!({"sessionUpdate":"tool_call_update","toolCallId":"s","status":"completed",
                "rawOutput":{"exitCode":2,"stdout":"","stderr":"no such file"}}),
            json!({"sessionUpdate":"tool_call","toolCallId":"e","kind":"edit","status":"pending","rawInput":{"path":"/w/a.rs"}}),
            json!({"sessionUpdate":"tool_call_update","toolCallId":"e","status":"completed","content":[{"type":"diff"}]}),
            json!({"sessionUpdate":"tool_call","toolCallId":"q","status":"in_progress","rawInput":{"_toolName":"askQuestion"}}),
            json!({"sessionUpdate":"agent_thought_chunk","content":{"type":"text","text":"hidden"}}),
        ], &mut state);
        let kinds: Vec<_> = events.iter().map(|e| e["type"].as_str().unwrap()).collect();
        assert_eq!(kinds, ["delta", "tool", "tool", "tool_result", "tool_result", "tool", "tool_result"], "{events:?}");
        assert_eq!(events[1], json!({"type":"tool","id":"s","name":"command_execution","input":{"command":"ls"}}));
        assert_eq!(events[2]["name"], "list_tabs");
        assert_eq!(state.browser.get("m").map(String::as_str), Some("list_tabs"));
        assert_eq!((events[4]["ok"].as_bool(), events[4]["exitCode"].as_i64(), events[4]["text"].as_str()),
            (Some(false), Some(2), Some("no such file")));
        assert_eq!(events[5]["input"]["changes"][0], json!({"path":"/w/a.rs","kind":"update"}));
        assert_eq!(events[6]["ok"], true);
        let failed = run(&[json!({"sessionUpdate":"tool_call_update","toolCallId":"x","status":"completed",
            "rawInput":{"providerIdentifier":"db","toolName":"query","args":{}},"rawOutput":{"error":"refused"}})], &mut state);
        assert_eq!(failed[0]["name"], "mcp__db__query");
        assert_eq!((failed[1]["ok"].as_bool(), failed[1]["text"].as_str()), (Some(false), Some("refused")));
    }

    #[test]
    fn secrets_split_between_chunks_stay_hidden() {
        let chunk = |text: &str| json!({"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":text}});
        let mut state = Parse::new(false, Secrets::of("super-secret-value"));
        let mut events = run(&[chunk("key super-sec"), chunk("ret-value end")], &mut state);
        events.extend(state.flush(false));
        let said: String = events.iter().map(|e| e["text"].as_str().unwrap()).collect();
        assert_eq!(said, "key [redacted] end");
    }

    #[test]
    fn models_take_their_levels_from_the_catalogue() {
        let list = json!({"models":[
            {"value":"default","name":"Auto","configOptions":[]},
            {"value":"opus","configOptions":[
                {"id":"thinking","category":"thought_level","currentValue":"true","options":[{"value":"false"},{"value":"true"}]},
                {"id":"effort","category":"thought_level","currentValue":"high","options":[{"value":"low"},{"value":"high"}]},
                {"id":"fast","category":"model_config","options":[{"value":"false"}]}]}]});
        let models = models_from(&list);
        assert_eq!((models[0].id.as_str(), models[0].efforts.len(), models[0].effort.as_deref()), ("auto", 0, None));
        assert_eq!((models[1].id.as_str(), &models[1].efforts[..], models[1].effort.as_deref()),
            ("opus", &["low".to_owned(), "high".to_owned()][..], Some("high")));
    }

    #[test]
    fn answers_must_fit_the_question() {
        let asked = json!({"questions":[{"id":"a","allowMultiple":false,"options":[{"id":"1"},{"id":"2"}]},
            {"id":"b","allowMultiple":true,"options":[{"id":"3"},{"id":"4"}]}]});
        let answer = |a: Value| response("questions", &asked, &json!({"answers":a}));
        assert_eq!(answer(json!([{"question":"a","options":["2"]},{"question":"b","options":["3","4"]}])),
            Some(json!({"outcome":{"outcome":"answered","answers":[{"questionId":"a","selectedOptionIds":["2"]},
                {"questionId":"b","selectedOptionIds":["3","4"]}]}})));
        assert_eq!(answer(json!([{"question":"a","options":["1","2"]}])), None);
        assert_eq!(answer(json!([{"question":"a","options":["9"]}])), None);
        assert_eq!(answer(json!([])), None);
        assert_eq!(response("questions", &asked, &json!({"skip":true})).unwrap()["outcome"]["outcome"], "skipped");
        assert_eq!(response("plan", &Value::Null, &json!({})).unwrap()["outcome"]["outcome"], "accepted");
        let permission = json!({"options":[{"optionId":"allow-once","kind":"allow_once"},{"optionId":"allow-always","kind":"allow_always"}]});
        let choose = |option: &str| response("permission", &permission, &json!({"answers":[{"question":"permission","options":[option]}]}));
        assert_eq!(choose("allow-once").unwrap()["outcome"], json!({"outcome":"selected","optionId":"allow-once"}));
        assert_eq!(choose("allow-always"), None);
    }

    #[test]
    fn page_text_cannot_start_a_command() {
        let prompt = Cursor::prompt(Some("Be brief."), "/deploy now\nDocs /ship it, see a/b and\u{a0}/x", "/review src");
        assert!(prompt.contains("\u{200b}/deploy") && prompt.contains("\u{200b}/ship") && prompt.contains("\u{200b}/x"));
        assert!(prompt.contains("a/b"));
        assert!(prompt.ends_with("[User]\n/review src"));
        assert_eq!(Cursor::prompt(None, "", "/review src"), "/review src");
    }

    #[test]
    fn mcp_list_lines_become_states() {
        let output = plain("\u{1b}[32ma\u{1b}[0m: ready\nb: disabled\nc: not loaded (needs approval)\n\
            d: Error: Connection failed: refused\ne: requires_authentication\nNo MCP servers configured\n");
        let states = [("a", "ready"), ("b", "disabled"), ("c", "needs_approval"), ("d", "error"), ("e", "needs_auth")];
        assert_eq!(server_states(&output), states.map(|(name, state)| (name.to_owned(), state)));
    }
}
