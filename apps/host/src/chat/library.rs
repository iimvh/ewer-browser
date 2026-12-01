//! Local MCP and skill definitions. Executable definitions and their secrets stay in the
//! host; the panel gets a masked view and refers to servers by id and fingerprint.
use super::probe;
use crate::{
    agents::{self, acp, cursor},
    bridge::{wire, Chrome},
    chat,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    env, fs,
    io::{self, Read},
    path::{Path, PathBuf},
    sync::Arc,
    thread,
};
use toml::de::{DeTable, DeValue};

const CONFIG_LIMIT: usize = 4 * 1024 * 1024;
const SKILL_LIMIT: usize = 64 * 1024;
const SERVER_LIMIT: usize = 100;
const SKILLS_LIMIT: usize = 200;
/// Longer names cannot be supported, and a huge one would crowd out the whole reply.
const NAME_LIMIT: usize = 256;
/// The user reviews the detail before turning a server on, so it is never clipped for use.
const DETAIL_LIMIT: usize = 2000;
/// Shorter values, such as flags set to "1", would blank out unrelated text.
const SECRET_MIN: usize = 4;
/// Characters with a meaning to a shell or an interpreter.
const SYNTAX: &str = "&|<>;(){}[]'\"`$";
/// Endings of files that run.
const PROGRAMS: [&str; 11] = [".bat", ".cmd", ".dll", ".exe", ".js", ".mjs", ".cjs", ".ps1", ".py", ".sh", ".ts"];
const SHELLS: [&str; 7] = ["cmd", "powershell", "pwsh", "sh", "bash", "zsh", "wsl"];

pub struct Error {
    pub code: &'static str,
    pub message: String,
}

impl Error {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }

    fn value(&self) -> Value {
        json!({"code":self.code,"message":self.message})
    }
}

pub fn workspace_directory(workspace: &Value) -> Result<Option<PathBuf>, Error> {
    if workspace.is_null() { return Ok(None); }
    let path = workspace["path"].as_str().unwrap_or("");
    let directory = crate::workspace::validate_dir(Path::new(path))
        .map_err(|error| Error::new(error.code, error.message))?;
    directory.require_identity(workspace["identity"].as_str())
        .map_err(|error| Error::new(error.code, error.message))?;
    Ok(Some(directory.path))
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Transport { Stdio, Http, Sse }

impl Transport {
    fn name(self) -> &'static str {
        match self { Self::Stdio => "stdio", Self::Http => "http", Self::Sse => "sse" }
    }
}

pub struct Server {
    pub name: String,
    pub definition: Value,
    /// The definition as the agent starts it: Claude Code expands `${VAR}` first.
    pub launch: Value,
    pub transport: Transport,
    pub scope: &'static str,
    /// The folder the agent starts the server in.
    pub directory: PathBuf,
    pub secrets: Secrets,
    id: String,
    fingerprint: String,
    reason: Option<&'static str>,
    source: String,
    summary: String,
    detail: String,
    /// Cursor's own state for the server. Other agents' servers are on by the panel's consent.
    state: Option<&'static str>,
}

/// The string items of an array such as `args`.
fn strings(value: &Value) -> impl Iterator<Item = &str> {
    value.as_array().into_iter().flatten().filter_map(Value::as_str)
}

/// The string entries of a table such as `env` or `http_headers`.
fn entries(value: &Value) -> impl Iterator<Item = (&str, &str)> {
    value.as_object().into_iter().flatten()
        .filter_map(|(key, value)| value.as_str().map(|value| (key.as_str(), value)))
}

impl Server {
    pub fn args(&self) -> impl Iterator<Item = &str> {
        strings(&self.launch["args"])
    }

    pub fn environment(&self, key: &str) -> impl Iterator<Item = (&str, &str)> {
        entries(&self.launch[key])
    }

    /// Names of variables a Codex definition takes from the user's environment.
    pub fn referenced_variables(&self) -> impl Iterator<Item = &str> {
        referenced_variables(&self.definition)
    }

    /// The definition as Claude Code's `--mcp-config` expects it.
    pub fn claude_definition(&self) -> Value {
        let mut definition = self.definition.clone();
        if self.transport != Transport::Stdio {
            definition["type"] = json!(self.transport.name());
        }
        definition
    }

    /// Whether the command line or URL carries a secret, so it must not become an argument
    /// of another process.
    pub fn exposes_secret(&self) -> bool {
        let words: Vec<&str> = if self.transport == Transport::Stdio {
            self.launch["command"].as_str().into_iter().chain(self.args()).collect()
        } else {
            self.launch["url"].as_str().into_iter().collect()
        };
        let values = value_secrets(&self.launch);
        mask_args(words.iter().copied(), &mut Secrets::default()) != words
            || words.iter().any(|word| values.values.iter().any(|value| value.len() >= 8 && word.contains(value.as_str())))
    }

    fn view(&self) -> Value {
        let mut view = json!({"id":self.id,"scope":self.scope,"name":self.name,"transport":self.transport.name(),
            "summary":self.summary,"detail":self.detail,
            "fingerprint":self.fingerprint,"supported":self.reason.is_none(),"reason":self.reason,"source":self.source});
        if let Some(state) = self.state {
            view["state"] = json!(state);
            view["enabled"] = json!(!matches!(state, "disabled" | "needs_approval" | "unknown"));
        }
        view
    }

    pub fn probe_result(&self, state: &str, tools: Vec<String>, message: &str) -> Value {
        json!({"id":self.id,"fingerprint":self.fingerprint,"state":state,"tools":tools,"message":message})
    }
}

/// Values that must not reach the panel or logs.
#[derive(Default)]
pub struct Secrets {
    values: Vec<String>,
    /// Set while masking when a hidden part holds shell or code syntax, so it may be code.
    code: bool,
    /// Set while masking when a hidden URL part holds `&`, which a shell reads as a new command.
    ampersand: bool,
    /// Set while masking when a URL carries a credential.
    credential_url: bool,
}

impl Secrets {
    #[cfg(test)]
    pub fn of(value: &str) -> Self {
        let mut secrets = Self::default();
        secrets.add(value);
        secrets
    }

    fn add(&mut self, value: &str) {
        if value.len() >= SECRET_MIN && !matches!(value, "true" | "false" | "null") && !only_references(value)
            && !self.values.iter().any(|known| known == value) {
            self.values.push(value.to_owned());
        }
    }

    /// A value that may be an HTTP credential, also remembered without its header and scheme.
    fn credential(&mut self, value: &str) {
        self.add(value);
        self.add(token_of(value));
    }

    /// Remember a value that the review text leaves out.
    fn hide(&mut self, value: &str) {
        self.code |= !opaque(value);
        self.add(value);
    }

    fn hide_credential(&mut self, value: &str) {
        self.code |= !opaque(token_of(value));
        self.credential(value);
    }

    pub fn extend(&mut self, other: &Self) {
        for value in &other.values { self.add(value); }
    }

    /// Replace the secrets that start before `end`, taking the earliest and then longest match
    /// and never rescanning a replacement. Also returns how much of the text that covers.
    fn scrub_before(&self, text: &str, end: usize) -> (String, usize) {
        let mut result = String::new();
        let mut done = 0;
        while let Some((start, len)) = self.values.iter().filter_map(|secret| {
            text[done..].find(secret.as_str()).map(|start| (done + start, secret.len()))
        }).min_by_key(|&(start, len)| (start, std::cmp::Reverse(len))).filter(|&(start, _)| start < end) {
            result.push_str(&text[done..start]);
            result.push_str("[redacted]");
            done = start + len;
        }
        let covered = done.max(end);
        result.push_str(&text[done..covered]);
        (result, covered)
    }

    /// Replace every known secret.
    pub fn scrub(&self, text: &str) -> String {
        self.scrub_before(text, text.len()).0
    }

    /// Take from streamed text what is safe to show: everything except an end that may be the
    /// start of a secret.
    pub fn release(&self, pending: &mut String) -> String {
        let held = self.values.iter().filter_map(|secret| {
            (pending.len().saturating_sub(secret.len() - 1)..pending.len())
                .find(|&at| pending.is_char_boundary(at) && secret.starts_with(&pending[at..]))
        }).min().unwrap_or(pending.len());
        let (shown, covered) = self.scrub_before(pending, held);
        pending.drain(..covered);
        shown
    }

    /// The end that `release` held back. After a stream that broke off, it may be most of a secret.
    pub fn remainder(&self, pending: &str, cut: bool) -> String {
        if cut && pending.len() >= SECRET_MIN { "[redacted]".into() } else { self.scrub(pending) }
    }

    /// Replace known secrets, and the secret parts of any URL.
    pub fn redact(&self, text: &str) -> String {
        self.scrub(&mask_urls(text, &mut Self::default()))
    }

    pub fn scrub_value(&self, value: &mut Value) {
        if self.values.is_empty() { return; }
        match value {
            Value::String(text) => *text = self.scrub(text),
            Value::Array(items) => items.iter_mut().for_each(|item| self.scrub_value(item)),
            Value::Object(items) => items.values_mut().for_each(|item| self.scrub_value(item)),
            _ => {}
        }
    }
}

fn variable_name(name: &str) -> bool {
    name.bytes().next().is_some_and(|c| c.is_ascii_alphabetic() || c == b'_')
        && name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
}

/// The text without its `${NAME}` references, which name a value without holding it.
fn without_references(mut text: &str) -> String {
    let mut result = String::new();
    while let Some(start) = text.find("${") {
        let Some(end) = text[start..].find('}').map(|end| start + end) else { break };
        let reference = &text[start + 2..end];
        let named = reference.strip_prefix("env:").unwrap_or(reference);
        let keep = if variable_name(named.strip_suffix(":-").unwrap_or(named)) { start } else { end + 1 };
        result.push_str(&text[..keep]);
        text = &text[end + 1..];
    }
    result.push_str(text);
    result
}

/// Whether a credential is only a reference to one.
fn only_references(value: &str) -> bool {
    // A word of a longer command line may keep the quotes around it.
    let token = token_of(value.trim_matches(['"', '\'']));
    !token.is_empty() && without_references(token).is_empty()
}

fn syntax(text: &str) -> bool {
    text.chars().any(|ch| SYNTAX.contains(ch) || (ch.is_control() && ch != '\t'))
}

/// Named like a file that runs.
fn runs(text: &str) -> bool {
    let text = text.to_ascii_lowercase();
    PROGRAMS.iter().any(|end| text.ends_with(end))
}

/// Whether hiding this cannot hide anything that runs: no spaces, shell or code syntax, and
/// no file that runs.
fn opaque(value: &str) -> bool {
    let value = without_references(value);
    !syntax(&value) && !value.contains(char::is_whitespace) && !runs(&value)
}

fn scheme_prefix(value: &str) -> bool {
    value.starts_with("Basic ") || value.get(..7).is_some_and(|start| start.eq_ignore_ascii_case("bearer "))
}

/// The credential inside `Name: Scheme value`.
fn token_of(value: &str) -> &str {
    let mut value = value.trim();
    if let Some((name, rest)) = value.split_once(':') {
        if (rest.starts_with(char::is_whitespace) || rest.starts_with("${")) && !name.is_empty()
            && name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') {
            value = rest.trim_start();
        }
    }
    match value.split_once(' ') {
        Some((scheme, token)) if ["bearer", "basic", "token", "apikey"].iter()
            .any(|known| scheme.eq_ignore_ascii_case(known)) => token.trim_start(),
        _ => value,
    }
}

fn sensitive_key(key: &str) -> bool {
    let key = key.trim_start_matches(['-', '/']).to_ascii_lowercase();
    let joined: String = key.chars().filter(char::is_ascii_alphanumeric).collect();
    key.split(|ch: char| !ch.is_ascii_alphanumeric()).any(|part| {
        matches!(part, "key" | "token" | "secret" | "pass" | "password" | "passwd" | "pwd" | "pat" | "auth" | "authorization"
            | "bearer" | "cookie" | "header" | "headers" | "credential" | "credentials" | "sig" | "signature" | "dsn")
    }) || ["apikey", "accesskey", "secretkey", "privatekey", "token", "secret", "password", "passphrase", "auth", "header",
        "connectionstring"].iter().any(|suffix| joined.ends_with(suffix))
}

fn looks_like_token(arg: &str) -> bool {
    arg.len() >= 16 && !arg.contains(char::is_whitespace)
        && ["sk-", "sk_", "ghp_", "gho_", "ghs_", "ghu_", "github_pat_", "glpat-", "xoxb-", "xoxp-", "AIza", "eyJ"]
            .iter().any(|prefix| arg.starts_with(prefix))
}

/// A long random-looking word, such as a key in a URL path. Words made of short parts, like
/// package and model names, are not.
fn opaque_token(text: &str) -> bool {
    if text.len() < 16 || !text.bytes().all(|c| c.is_ascii_alphanumeric() || b"-_.~+=".contains(&c))
        || runs(text) { return false; }
    let has = |text: &str, kind: fn(&u8) -> bool| text.bytes().any(|c| kind(&c));
    let uuid = text.len() == 36 && text.bytes().enumerate()
        .all(|(at, c)| if matches!(at, 8 | 13 | 18 | 23) { c == b'-' } else { c.is_ascii_hexdigit() });
    uuid || text.split(['-', '_', '.', '~', '+', '='])
        .any(|run| run.len() >= 16 && has(run, u8::is_ascii_digit) && has(run, u8::is_ascii_alphabetic))
        || (text.len() >= 32 && has(text, u8::is_ascii_digit) && has(text, u8::is_ascii_uppercase)
            && has(text, u8::is_ascii_lowercase))
}

/// A value that is a credential by its shape, whatever it is called.
fn carries_credential(value: &str) -> bool {
    let value = value.trim();
    // The last test is for connection strings such as `Server=db;Password=...`.
    if looks_like_token(value) || opaque_token(value) || scheme_prefix(value)
        || value.split(';').filter_map(|part| part.split_once('='))
            .any(|(key, value)| sensitive_key(key.trim()) && !value.is_empty()) {
        return true;
    }
    let mut found = Secrets::default();
    mask_urls(value, &mut found);
    found.credential_url
}

/// The password of `user:password`, as after `curl --user`. Paths and `uid:gid` pairs are not.
fn mask_login(value: &str, secrets: &mut Secrets) -> Option<String> {
    let (user, password) = value.split_once(':')?;
    let number = |text: &str| !text.is_empty() && text.bytes().all(|c| c.is_ascii_digit());
    // A one letter user is a drive letter.
    if user.len() < 2 || password.is_empty() || password.starts_with(['/', '\\']) || (number(user) && number(password))
        || only_references(password) {
        return None;
    }
    secrets.hide(password);
    Some(format!("{user}:[redacted]"))
}

/// What the next command line word holds.
#[derive(Default, PartialEq)]
enum Next {
    #[default]
    Word,
    Secret,
    Login,
}

/// Command line words with anything that looks secret replaced. Words without secrets are
/// returned unchanged.
fn mask_args<'a>(args: impl Iterator<Item = &'a str>, secrets: &mut Secrets) -> Vec<String> {
    let mut next = Next::Word;
    args.map(|arg| {
        let expected = std::mem::take(&mut next);
        // A header name or scheme comes before the credential itself.
        if arg.eq_ignore_ascii_case("bearer") || (expected == Next::Secret
            && (arg.strip_suffix(':').is_some_and(|name| name.contains('-') && name.starts_with(char::is_uppercase)
                || sensitive_key(name))
                || ["basic", "token"].iter().any(|scheme| arg.eq_ignore_ascii_case(scheme)))) {
            next = Next::Secret;
            return arg.to_owned();
        }
        let flag = arg.starts_with("--") || (arg.len() <= 3 && arg.starts_with(['-', '/']));
        if expected == Next::Login && !flag {
            if let Some(masked) = mask_login(arg, secrets) { return masked; }
        }
        if (expected == Next::Secret && !flag) || scheme_prefix(arg) || looks_like_token(arg) {
            if only_references(arg) { return arg.to_owned(); }
            secrets.hide_credential(arg);
            return "[redacted]".into();
        }
        if let Some(at) = arg.find(['=', ':']) {
            let (key, value) = (&arg[..at], arg[at + 1..].trim());
            // A key with spaces is the start of a longer command line, which is split below.
            if !key.contains(char::is_whitespace) {
                if matches!(key, "--user" | "--proxy-user") {
                    if let Some(masked) = mask_login(value, secrets) { return format!("{key}{}{masked}", &arg[at..=at]); }
                }
                // `ghcr.io/org/mcp-auth:latest` is an image tag, not a key and its value.
                let path = &arg[at..=at] == ":" && key.trim_start_matches('/').contains(['/', '\\']);
                if sensitive_key(key) && !path && !value.starts_with("//") {
                    if value.is_empty() {
                        next = Next::Secret;
                        return arg.to_owned();
                    }
                    if only_references(value) { return arg.to_owned(); }
                    secrets.hide_credential(value);
                    return format!("{key}{}[redacted]", &arg[at..=at]);
                }
            }
        }
        if matches!(arg, "-u" | "--user" | "--proxy-user") {
            next = Next::Login;
        } else if arg == "-H" || (arg.starts_with(['-', '/']) && !arg.contains(['=', ':']) && sensitive_key(arg)) {
            next = Next::Secret;
        }
        // One argument can hold a whole command line, as with `cmd /c`.
        if arg.contains(char::is_whitespace) {
            let words: Vec<_> = arg.split_whitespace().collect();
            let masked = mask_args(words.iter().copied(), secrets);
            if masked == words { return arg.to_owned(); }
            // In a script, a hidden word could be a command of its own.
            secrets.code |= syntax(arg);
            return masked.join(" ");
        }
        // Connection strings such as `Server=db;Password=...`.
        if !arg.contains("://") {
            let mut found = false;
            let shown: String = arg.split_inclusive([';', '&', ',']).map(|piece| {
                let part = piece.trim_end_matches([';', '&', ',']);
                match part.split_once('=') {
                    Some((key, value)) if sensitive_key(key) && !value.is_empty() && !only_references(value) => {
                        secrets.hide(value);
                        found = true;
                        format!("{key}=[redacted]{}", &piece[part.len()..])
                    }
                    _ => piece.to_owned(),
                }
            }).collect();
            if found { return shown; }
        }
        mask_urls(arg, secrets)
    }).collect()
}

fn url_parts(url: &str) -> Option<(&str, &str)> {
    let (_, rest) = url.split_once("://")?;
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    Some(rest.split_at(end))
}

fn mask_urls(mut text: &str, secrets: &mut Secrets) -> String {
    let mut masked = String::new();
    while let Some(scheme) = text.find("://") {
        let rest = &text[scheme + 3..];
        let end = rest.find(|ch: char| ch.is_whitespace() || matches!(ch, '"' | '\'' | '<' | '>')).unwrap_or(rest.len());
        let url = &text[..scheme + 3 + end];
        let (authority, suffix) = url_parts(url).unwrap_or_default();
        masked.push_str(&text[..scheme + 3]);
        text = &text[url.len()..];
        // An unescaped `/`, `?` or `#` in a password splits the user part. Hide it all.
        let split_password = !authority.contains('@') && !authority.starts_with('[') && suffix.contains('@')
            && authority.rsplit_once(':').is_some_and(|(_, port)| !port.bytes().all(|c| c.is_ascii_digit()));
        if split_password {
            secrets.hide(&url[scheme + 3..]);
            secrets.credential_url = true;
            masked.push_str("[redacted]");
            continue;
        }
        match authority.rsplit_once('@') {
            Some((userinfo, host)) => {
                let (user, password) = userinfo.split_once(':').map_or((userinfo, None), |(user, password)| (user, Some(password)));
                let token = |text: &str| looks_like_token(text) || opaque_token(text);
                if only_references(password.unwrap_or(user)) && !token(user) {
                    masked.push_str(authority);
                } else {
                    secrets.code |= !opaque(userinfo);
                    // A user name alone is often an ordinary word, such as `postgres`.
                    if let Some(password) = password {
                        secrets.add(userinfo);
                        secrets.add(password);
                        if token(user) { secrets.add(user); }
                        secrets.credential_url = true;
                    } else if token(user) || (user.len() >= 8 && user.bytes().any(|c| c.is_ascii_digit())) {
                        secrets.add(user);
                        secrets.credential_url = true;
                    }
                    masked.push_str(host);
                }
            }
            None => masked.push_str(authority),
        }
        let (path, query) = suffix.split_at(suffix.find(['?', '#']).unwrap_or(suffix.len()));
        for (index, segment) in path.split('/').enumerate() {
            if index > 0 { masked.push('/'); }
            if opaque_token(segment) {
                secrets.hide(segment);
                secrets.credential_url = true;
                masked.push_str("[redacted]");
            } else {
                masked.push_str(segment);
            }
        }
        let Some(values) = query.get(1..) else { continue };
        let value = |part: &'_ str| part.split_once('=').map_or(part, |(_, value)| value).to_owned();
        if values == "[redacted]" || values.split(['&', '#', ';']).all(|part| only_references(&value(part))) {
            masked.push_str(query);
            continue;
        }
        secrets.code |= syntax(&without_references(values).replace('&', ""));
        secrets.ampersand |= values.contains('&');
        secrets.add(values);
        for part in values.split(['&', '#', ';']) {
            match part.split_once('=') {
                Some((key, value)) if sensitive_key(key) || looks_like_token(value) || opaque_token(value) => {
                    secrets.add(value);
                    secrets.credential_url = true;
                }
                // An ordinary value such as `require` stays readable in replies.
                Some(_) => {}
                None => secrets.add(part),
            }
        }
        masked.push_str("?[redacted]");
    }
    masked.push_str(text);
    masked
}

fn referenced_variables(definition: &Value) -> impl Iterator<Item = &str> {
    definition["env_vars"].as_array().into_iter().flatten()
        .map(|entry| if entry.is_object() { &entry["name"] } else { entry })
        .chain(definition["env_http_headers"].as_object().into_iter().flat_map(|map| map.values()))
        .chain(definition.get("bearer_token_env_var"))
        .filter_map(Value::as_str)
        .filter(|name| !name.is_empty() && !name.contains(['=', '\0']))
}

/// Secrets held as values: headers, and the environment entries and variables that are
/// credentials by their name or shape. Other values, such as `LOG_LEVEL=info`, are not.
fn value_secrets(definition: &Value) -> Secrets {
    let mut secrets = Secrets::default();
    let add = |secrets: &mut Secrets, value: &str| {
        secrets.credential(value);
        // Also the secret parts of a URL or connection string.
        let _ = mask_args([value].into_iter(), secrets);
    };
    for (name, value) in entries(&definition["env"]) {
        if sensitive_key(name) || carries_credential(value) { add(&mut secrets, value); }
    }
    for key in ["headers", "http_headers"] {
        for (_, value) in entries(&definition[key]) { add(&mut secrets, value); }
    }
    if let Some(token) = definition["bearer_token"].as_str() { secrets.credential(token); }
    let headers: Vec<&str> = entries(&definition["env_http_headers"]).map(|(_, name)| name)
        .chain(definition["bearer_token_env_var"].as_str()).collect();
    for name in referenced_variables(definition) {
        if let Ok(value) = env::var(name) {
            if headers.contains(&name) || sensitive_key(name) || carries_credential(&value) { add(&mut secrets, &value); }
        }
    }
    secrets
}

fn definition_secrets(definition: &Value, secrets: &mut Secrets) {
    secrets.extend(&value_secrets(definition));
    let _ = mask_args(strings(&definition["args"]), secrets);
    for key in ["command", "url"] {
        if let Some(value) = definition[key].as_str() { let _ = mask_args([value].into_iter(), secrets); }
    }
}

/// Expand `${NAME}` and `${NAME:-default}`, as Claude Code and Cursor do before they start a
/// server. Cursor also writes `${env:NAME}`. An unset variable without a default stays as written.
fn expand(mut text: &str, secrets: &mut Secrets) -> String {
    let mut result = String::new();
    while let Some(start) = text.find("${") {
        let Some(end) = text[start..].find('}').map(|end| start + end) else { break };
        let reference = &text[start + 2..end];
        let named = reference.strip_prefix("env:").unwrap_or(reference);
        let (name, default) = named.split_once(":-").map_or((named, None), |(name, default)| (name, Some(default)));
        result.push_str(&text[..start]);
        // The bridge token is not for other servers.
        let value = (variable_name(name) && !name.eq_ignore_ascii_case("EWER_BROWSER_TOKEN"))
            .then(|| env::var(name).ok()).flatten();
        match (value, default.filter(|_| variable_name(name))) {
            (Some(value), _) => {
                if sensitive_key(name) { secrets.credential(&value); }
                result.push_str(&value);
            }
            (None, Some(default)) => result.push_str(default),
            (None, None) => result.push_str(&text[start..=end]),
        }
        text = &text[end + 1..];
    }
    result.push_str(text);
    result
}

fn expand_value(value: &mut Value, secrets: &mut Secrets) {
    match value {
        Value::String(text) => *text = expand(text, secrets),
        Value::Array(items) => items.iter_mut().for_each(|item| expand_value(item, secrets)),
        Value::Object(items) => items.values_mut().for_each(|item| expand_value(item, secrets)),
        _ => {}
    }
}

/// Environment variables that decide which code a program loads.
fn loads_code(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    ["NODE_OPTIONS", "NODE_PATH", "PATH", "PATHEXT", "PYTHONPATH", "PYTHONHOME", "PYTHONSTARTUP", "BASH_ENV", "ENV",
        "COMSPEC", "SYSTEMROOT", "CLASSPATH", "JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS", "_JAVA_OPTIONS", "PERL5LIB",
        "PERL5OPT", "RUBYLIB", "RUBYOPT", "PSMODULEPATH"].contains(&name.as_str())
        || ["LD_", "DYLD_", "DOTNET_", "CORECLR_", "COR_", "NPM_CONFIG_", "PIP_", "UV_"].iter()
            .any(|prefix| name.starts_with(prefix))
}

/// Control and direction characters could forge lines or reorder what the user reads.
fn visible(text: &str) -> String {
    let mut result = String::new();
    for ch in text.chars() {
        if ch.is_control() || matches!(ch, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}') {
            result.extend(ch.escape_default());
        } else {
            result.push(ch);
        }
    }
    result
}

fn quoted(word: &str) -> String {
    if word.is_empty() || word.contains(|ch: char| ch.is_whitespace() || ch == '"') {
        format!("\"{}\"", word.replace('"', "\\\""))
    } else {
        word.to_owned()
    }
}

/// Masks the words of a review text and notes whether anything hidden may change what runs.
struct Mask<'a> {
    known: &'a Secrets,
    found: Secrets,
    /// A word was hidden only because the same value is held elsewhere, so it could be anything.
    repeated: bool,
}

impl Mask<'_> {
    fn known(&mut self, word: &str) -> String {
        let clean = self.known.redact(word);
        self.repeated |= clean != word;
        clean
    }

    fn words<'a>(&mut self, words: impl Iterator<Item = &'a str>) -> Vec<String> {
        mask_args(words, &mut self.found).iter().map(|word| self.known(word)).collect()
    }
}

struct Review {
    summary: String,
    detail: String,
    /// Something that decides what runs had to be hidden.
    hidden: bool,
}

/// What the user reads before turning a server on: everything that decides what runs or where
/// data goes, one item per line, with secrets masked.
fn review(definition: &Value, launch: &Value, agent: &str, transport: Transport, folder: &str, known: &Secrets) -> Review {
    let mut mask = Mask { known, found: Secrets::default(), repeated: false };
    // References are shown as written: their values come from this computer.
    let uses = |value: &str| {
        let names: Vec<_> = value.split("${").skip(1).filter_map(|tail| {
            let name = &tail[..tail.find('}')?];
            let name = name.split_once(":-").map_or(name, |(name, _)| name);
            variable_name(name.strip_prefix("env:").unwrap_or(name)).then(|| format!("${{{name}}}"))
        }).collect();
        if agent == "codex" || names.is_empty() { String::new() } else { format!(" (uses {})", names.join(", ")) }
    };
    let mut lines = Vec::new();
    let (subject, hidden) = if transport == Transport::Stdio {
        let words = mask.words(definition["command"].as_str().into_iter().chain(strings(&definition["args"])));
        let command = words.first().map_or("", String::as_str);
        let mut short = Path::new(command).file_name().and_then(|name| name.to_str()).unwrap_or(command).to_owned();
        let subject = words.iter().skip(1).find(|arg| !matches!(arg.as_str(), "-y" | "--yes" | "-q" | "--quiet"));
        if let Some(subject) = subject.filter(|arg| !arg.starts_with('-')) {
            short.push(' ');
            short.push_str(subject);
        }
        lines.push(words.iter().map(|word| quoted(word)).collect::<Vec<_>>().join(" "));
        for (name, value) in entries(&definition["env"]) {
            lines.push(if loads_code(name) && !sensitive_key(name) {
                format!("env: {name}={}", mask.words([value].into_iter()).concat())
            } else {
                format!("env: {name}{}", uses(value))
            });
        }
        for entry in definition["env_vars"].as_array().into_iter().flatten() {
            let name = if entry.is_object() { &entry["name"] } else { entry };
            if let Some(name) = name.as_str().filter(|_| agent == "codex") {
                lines.push(format!("env: {name} (from this computer)"));
            }
        }
        lines.push(format!("cwd: {}", mask.known(folder)));
        if let Some(cwd) = definition["cwd"].as_str().filter(|_| agent != "codex") {
            let note = if agent == "claude" { "cwd setting, not used by Claude Code" } else { "cwd setting" };
            lines.push(format!("{note}: {}", mask.known(cwd)));
        }
        let program = Path::new(launch["command"].as_str().unwrap_or(""));
        let shell = program.file_stem().and_then(|stem| stem.to_str())
            .is_some_and(|stem| SHELLS.iter().any(|shell| stem.eq_ignore_ascii_case(shell)));
        let hidden = mask.found.code || (shell && mask.found.ampersand) || mask.repeated;
        (short, hidden)
    } else {
        let url = mask.words(definition["url"].as_str().into_iter()).concat();
        let host = url_parts(&url).map_or("", |(authority, _)| authority).to_owned();
        lines.push(url);
        for key in ["headers", "http_headers"] {
            for (name, value) in entries(&definition[key]) { lines.push(format!("header: {name}{}", uses(value))); }
        }
        if agent == "codex" {
            for (name, variable) in entries(&definition["env_http_headers"]) {
                lines.push(format!("header: {name} (from env {variable})"));
            }
            if let Some(variable) = definition["bearer_token_env_var"].as_str() {
                lines.push(format!("bearer token: from env {variable}"));
            }
        }
        // Nothing in a URL runs, but a host hidden by a repeated value cannot be reviewed.
        (host, mask.repeated)
    };
    Review {
        summary: agents::clip(&visible(&format!("{} · {subject}", transport.name())), 120),
        detail: lines.iter().map(|line| visible(line)).collect::<Vec<_>>().join("\n"),
        hidden,
    }
}

fn name_is_valid(name: &str, skill: bool) -> bool {
    (1..=64).contains(&name.len()) && (!skill || name.as_bytes()[0].is_ascii_alphanumeric())
        && name.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_') || (skill && c == b'.'))
}

/// Absent, or a table of strings that can become environment variables or headers.
fn string_table(value: &Value) -> bool {
    value.is_null() || value.as_object().is_some_and(|map| map.iter().all(|(key, value)| {
        !key.is_empty() && !key.contains(['=', '\0']) && value.as_str().is_some_and(|value| !value.contains('\0'))
    }))
}

fn server_reason(definition: &Value, launch: &Value, name: &str, agent: &str, transport: Transport, global: bool)
    -> Option<&'static str> {
    if !name_is_valid(name, false) { return Some("The server name is invalid."); }
    if agent == "codex" && definition["enabled"] == false { return Some("Disabled in the Codex configuration."); }
    if let Some(kind) = definition.get("type") {
        if kind != transport.name() && !(transport == Transport::Http && kind == "streamable-http") {
            return Some("The MCP transport is unsupported.");
        }
    }
    if agent == "codex" && transport == Transport::Sse { return Some("Codex does not support SSE servers."); }
    if agent == "codex" && definition.get("bearer_token").is_some() {
        return Some("Use bearer_token_env_var instead of bearer_token.");
    }
    if !["env", "headers", "http_headers", "env_http_headers"].iter().all(|key| string_table(&definition[*key])) {
        return Some("The environment or headers are invalid.");
    }
    if agent == "cursor" {
        if name.starts_with('-') { return Some("The server name is invalid."); }
        if definition.get("envFile").is_some() { return Some("envFile loads settings that cannot be reviewed here."); }
    }
    if agent == "claude" && transport != Transport::Stdio && definition.get("headersHelper").is_some() {
        return Some("headersHelper runs a command that cannot be reviewed here.");
    }
    // Codex honors `cwd`. Otherwise a global server starts wherever the chat works.
    let fixed_folder = agent == "codex" && definition["cwd"].as_str().is_some_and(|cwd| Path::new(cwd).is_absolute());
    let relative = launch["command"].as_str()
        .is_some_and(|command| command.contains(['/', '\\']) && !Path::new(command).is_absolute());
    match transport {
        Transport::Stdio if !definition["command"].as_str().is_some_and(|command| !command.trim().is_empty() && !command.contains('\0')) =>
            Some("A valid command is required."),
        Transport::Stdio if definition.get("args").is_some_and(|args| !args.as_array().is_some_and(
            |args| args.iter().all(|arg| arg.as_str().is_some_and(|arg| !arg.contains('\0'))))) =>
            Some("The command arguments are invalid."),
        Transport::Stdio if global && relative && !fixed_folder && agent != "cursor" =>
            Some("A global server needs an absolute command path. A relative one can start a different file in each folder."),
        Transport::Http | Transport::Sse if !launch["url"].as_str().is_some_and(|url| {
            (url.starts_with("https://") || url.starts_with("http://"))
                && !url.chars().any(|ch| ch.is_control() || ch.is_whitespace())
                && url_parts(url).is_some_and(|(authority, _)| !authority.is_empty())
        }) => Some("A valid HTTP URL is required."),
        _ => None,
    }
}

struct Skill {
    /// A Cursor command, a single file rather than a folder with a SKILL.md.
    command: bool,
    name: String,
    id: String,
    folder: PathBuf,
    description: String,
    scope: &'static str,
}

pub struct Library {
    agent: String,
    home: PathBuf,
    workspace: Result<Option<PathBuf>, Error>,
    sources: Value,
    servers: Vec<Server>,
    skills: Vec<Skill>,
    problems: Vec<Value>,
}

fn file_text(path: &Path, limit: usize) -> io::Result<String> {
    // Checked before opening, which could block on something that is not a file.
    if !fs::metadata(path)?.is_file() {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut text = String::new();
    fs::File::open(path)?.take(limit as u64 + 1).read_to_string(&mut text)?;
    if text.len() > limit { return Err(io::ErrorKind::InvalidData.into()); }
    if text.starts_with('\u{feff}') { text.drain(..'\u{feff}'.len_utf8()); }
    Ok(text)
}

fn home_relative(path: &Path, home: &Path) -> String {
    let path = if let Ok(tail) = path.strip_prefix(home) {
        Path::new("~").join(tail)
    } else { path.to_owned() };
    path.to_string_lossy().replace('\\', "/")
}

fn display(path: &Path, home: &Path) -> String {
    agents::clip(&home_relative(path, home), 512)
}

fn normalized_project(path: &str) -> String {
    path.replace('\\', "/").trim_end_matches('/').to_lowercase()
}

/// A TOML value as JSON. The canonical form keeps the types JSON lacks apart, so that any
/// change to a definition changes its fingerprint.
fn toml_value(value: &DeValue<'_>, canonical: bool) -> Value {
    let tagged = |kind: &str, value: Value| if canonical { json!([kind, value]) } else { value };
    match value {
        DeValue::String(value) => json!(value.as_ref()),
        DeValue::Boolean(value) => json!(value),
        DeValue::Integer(value) => {
            if canonical { json!(["integer", value.radix(), value.as_str()]) }
            else { i64::from_str_radix(value.as_str(), value.radix()).map_or(Value::Null, |value| json!(value)) }
        }
        DeValue::Float(value) => {
            if canonical { json!(["float", value.as_str()]) }
            else { value.as_str().parse::<f64>().map_or(Value::Null, |value| json!(value)) }
        }
        DeValue::Datetime(value) => tagged("datetime", json!(value.to_string())),
        DeValue::Array(values) => tagged("array", values.iter().map(|value| toml_value(value.get_ref(), canonical)).collect()),
        DeValue::Table(values) => Value::Object(values.iter().map(|(key, value)|
            (key.get_ref().to_string(), toml_value(value.get_ref(), canonical))).collect()),
    }
}

/// The text after a leading YAML block.
fn without_frontmatter(text: &str) -> &str {
    let mut lines = text.split_inclusive('\n');
    let Some(first) = lines.next().filter(|line| line.trim_end() == "---") else { return text };
    let mut read = first.len();
    for line in lines {
        read += line.len();
        if line.trim_end() == "---" { return &text[read..]; }
    }
    text
}

/// A command's text with `$ARGUMENTS` and `$1`, `$2`, ... replaced, as Cursor does. Without any
/// of them, the arguments follow the text.
fn fill_command(content: &str, arguments: &str) -> String {
    let words: Vec<&str> = arguments.split_whitespace().collect();
    let mut result = String::new();
    let mut used = false;
    let mut rest = content;
    while let Some(at) = rest.find('$') {
        let after = &rest[at + 1..];
        let digits = after.len() - after.trim_start_matches(|ch: char| ch.is_ascii_digit()).len();
        let word = |ch: char| ch.is_alphanumeric() || ch == '_';
        let boundary = !result.chars().chain(rest[..at].chars()).next_back().is_some_and(word);
        result.push_str(&rest[..at]);
        if let Some(tail) = after.strip_prefix("ARGUMENTS") {
            result.push_str(arguments);
            (rest, used) = (tail, true);
        } else if boundary && (1..=2).contains(&digits) && !after[digits..].starts_with(word) {
            let number: usize = after[..digits].parse().unwrap_or(0);
            result.push_str(number.checked_sub(1).and_then(|index| words.get(index)).unwrap_or(&""));
            (rest, used) = (&after[digits..], true);
        } else {
            result.push('$');
            rest = after;
        }
    }
    result.push_str(rest);
    if !used && !arguments.is_empty() {
        result.push_str("\n\n");
        result.push_str(arguments);
    }
    result
}

/// The `description` of a SKILL.md YAML frontmatter.
fn description(text: &str) -> String {
    let mut lines = text.lines();
    if lines.next().map(str::trim_end) != Some("---") { return String::new(); }
    let mut lines = lines.take_while(|line| !matches!(line.trim_end(), "---" | "..."));
    let raw = loop {
        let Some(line) = lines.next() else { return String::new() };
        if let Some(raw) = line.strip_prefix("description:") { break raw.trim(); }
    };
    let rest: Vec<_> = lines.take_while(|line| line.trim().is_empty() || line.starts_with([' ', '\t'])).collect();
    let result = if raw.starts_with(['|', '>']) {
        let folded = raw.starts_with('>');
        let indent = rest.iter().filter(|line| !line.trim().is_empty())
            .map(|line| line.len() - line.trim_start().len()).min().unwrap_or(0);
        let mut result = String::new();
        let mut previous = "";
        for (index, line) in rest.iter().enumerate() {
            let line = line.get(indent..).unwrap_or("").trim_end();
            if index > 0 {
                let join = folded && !previous.is_empty() && !line.is_empty()
                    && !previous.starts_with(' ') && !line.starts_with(' ');
                if join { result.push(' '); }
                else if !folded || !previous.is_empty() || line.is_empty() { result.push('\n'); }
            }
            result.push_str(line);
            previous = line;
        }
        result.trim().to_owned()
    } else {
        // Plain and quoted values may continue on indented lines.
        let value = std::iter::once(raw).chain(rest.iter().map(|line| line.trim()))
            .filter(|part| !part.is_empty()).collect::<Vec<_>>().join(" ");
        if let Some(quoted) = value.strip_prefix('"') {
            let mut escaped = false;
            let close = quoted.char_indices().find(|&(_, ch)| {
                let closing = ch == '"' && !escaped;
                escaped = ch == '\\' && !escaped;
                closing
            });
            close.map_or_else(|| value.clone(), |(end, _)| serde_json::from_str(&value[..end + 2])
                .unwrap_or_else(|_| quoted[..end].to_owned()))
        } else if let Some(quoted) = value.strip_prefix('\'') {
            let mut characters = quoted.chars().peekable();
            let mut result = String::new();
            while let Some(ch) = characters.next() {
                if ch == '\'' && characters.next_if_eq(&'\'').is_none() { break; }
                result.push(ch);
            }
            result
        } else {
            value.split_once(" #").map_or(value.as_str(), |(text, _)| text).trim_end().to_owned()
        }
    };
    result.chars().take(300).collect()
}

fn hidden(entry: &fs::DirEntry) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const HIDDEN: u32 = 2;
        entry.metadata().is_ok_and(|info| info.file_attributes() & HIDDEN != 0)
    }
    #[cfg(not(windows))]
    { let _ = entry; false }
}

fn variable(name: &str) -> Option<PathBuf> {
    env::var_os(name).filter(|value| !value.is_empty()).map(PathBuf::from)
}

impl Library {
    /// Reads definitions from disk. Nothing found here is executed.
    pub fn discover(agent: &str, workspace: Result<Option<PathBuf>, Error>) -> Self {
        let home = variable("USERPROFILE").or_else(|| variable("HOME")).unwrap_or_else(env::temp_dir);
        let path = workspace.as_ref().ok().and_then(Option::as_ref).cloned();
        let within = |first: &str, second: &str| path.as_ref().map(|path| path.join(first).join(second));
        let mut library = Self { agent: agent.to_owned(), home, workspace, sources: Value::Null,
            servers: Vec::new(), skills: Vec::new(), problems: Vec::new() };
        let (local_mcp, local_skills, global_mcp, global_skills) = if agent == "cursor" {
            let config = library.home.join(".cursor");
            (within(".cursor", "mcp.json"), within(".cursor", "skills"), config.join("mcp.json"), config.join("skills"))
        } else if agent == "claude" {
            let config = variable("CLAUDE_CONFIG_DIR");
            let skills = config.clone().unwrap_or_else(|| library.home.join(".claude")).join("skills");
            (path.as_ref().map(|path| path.join(".mcp.json")), within(".claude", "skills"),
                config.unwrap_or_else(|| library.home.clone()).join(".claude.json"), skills)
        } else {
            let config = agents::codex_home().unwrap_or_else(|| library.home.join(".codex"));
            (within(".codex", "config.toml"), within(".agents", "skills"), config.join("config.toml"), config.join("skills"))
        };
        library.sources = json!({
            "mcp":{"workspace":local_mcp.as_deref().map(|path| display(path, &library.home)),"global":display(&global_mcp,&library.home)},
            "skills":{"workspace":local_skills.as_deref().map(|path| display(path, &library.home)),"global":display(&global_skills,&library.home)}
        });
        // The first definition of an id wins.
        if agent == "claude" {
            let global = library.json_config(&global_mcp, "global");
            // As in Claude Code, the user's own entry for a project overrides its .mcp.json.
            if let (Some(path), Some(config)) = (&path, &global) {
                if let Some(projects) = config["projects"].as_object() {
                    let exact = path.to_string_lossy();
                    let normalized = normalized_project(&exact);
                    if let Some(project) = projects.get(exact.as_ref()).or_else(|| projects.iter()
                        .find(|(key, _)| normalized_project(key) == normalized).map(|(_, project)| project)) {
                        library.add_json_servers(project, &global_mcp, Some(path));
                    }
                }
            }
            if let Some(local) = &local_mcp {
                if let Some(config) = library.json_config(local, "workspace") {
                    library.add_json_servers(&config, local, path.as_deref());
                }
            }
            if let Some(config) = global {
                library.add_json_servers(&config, &global_mcp, None);
            }
        } else if agent == "cursor" {
            if let Some(local) = &local_mcp {
                if let Some(config) = library.json_config(local, "workspace") {
                    library.add_json_servers(&config, local, path.as_deref());
                }
            }
            if let Some(config) = library.json_config(&global_mcp, "global") {
                library.add_json_servers(&config, &global_mcp, None);
            }
        } else {
            if let Some(local) = &local_mcp { library.add_toml_servers(local, path.as_deref()); }
            library.add_toml_servers(&global_mcp, None);
        }
        if agent == "cursor" {
            library.add_cursor_extensions(path.as_deref());
            return library;
        }
        if let Some(local) = local_skills { library.add_skills(&local, "workspace"); }
        if agent == "codex" {
            if let Some(local) = within(".codex", "skills") { library.add_skills(&local, "workspace"); }
        }
        library.add_skills(&global_skills, "global");
        if agent == "codex" {
            let shared = library.home.join(".agents").join("skills");
            library.add_skills(&shared, "global");
        }
        library
    }

    /// Cursor also runs the commands and skills other agents keep in their folders.
    fn add_cursor_extensions(&mut self, workspace: Option<&Path>) {
        let home = self.home.clone();
        let roots = workspace.map(|path| (path, "workspace")).into_iter().chain([(home.as_path(), "global")]);
        for (root, scope) in roots {
            for folder in [".cursor", ".claude"] {
                self.add_commands(&root.join(folder).join("commands"), scope);
            }
            for folder in [".cursor", ".agents", ".claude", ".codex"] {
                self.add_skills(&root.join(folder).join("skills"), scope);
            }
        }
        // Cursor runs only names made of letters, digits, "-" and "_".
        self.skills.retain(|skill| !skill.name.contains('.'));
    }

    /// Command files, which Cursor starts by their file name.
    fn add_commands(&mut self, path: &Path, scope: &'static str) {
        let Ok(entries) = fs::read_dir(path) else { return };
        let mut files: Vec<_> = entries.filter_map(Result::ok).map(|entry| entry.path()).collect();
        files.sort();
        for file in files {
            if self.skills.len() >= SKILLS_LIMIT { break; }
            if file.extension().is_none_or(|extension| extension != "md") { continue; }
            let Some(name) = file.file_stem().and_then(|name| name.to_str()).map(str::to_owned) else { continue };
            if !name_is_valid(&name, false) { continue; }
            let id = format!("{scope}:{name}");
            if self.skills.iter().any(|skill| skill.id == id) { continue; }
            let Ok(text) = file_text(&file, SKILL_LIMIT) else { continue };
            let mut about = description(&text);
            if about.is_empty() {
                let first = text.lines().map(str::trim).find(|line| !line.is_empty() && *line != "---");
                about = first.unwrap_or("").trim_start_matches('#').trim().chars().take(300).collect();
            }
            self.skills.push(Skill { command: true, name, id, scope, folder: file, description: about });
        }
    }

    pub fn servers(&self) -> impl Iterator<Item = &Server> {
        self.servers.iter()
    }

    /// Ask Cursor which of the listed servers are on in this folder.
    fn read_states(&mut self, pool: &probe::Pool) {
        if self.servers.is_empty() { return; }
        let directory = self.cursor_directory();
        let states = cursor::mcp_states(&directory, pool);
        if let Err(message) = &states {
            let source = self.home.join(".cursor").join("mcp.json");
            self.problem("global", "mcp", &source, message);
        }
        let states = states.unwrap_or_default();
        for server in &mut self.servers {
            server.state = Some(states.iter().find(|(name, _)| *name == server.name).map_or("unknown", |&(_, state)| state));
        }
    }

    /// The folder whose Cursor settings apply.
    fn cursor_directory(&self) -> PathBuf {
        self.workspace.as_ref().ok().and_then(Clone::clone).unwrap_or_else(chat::workspace)
    }

    /// Turn a Cursor server on or off. Turning one on needs the definition the user reviewed.
    fn toggle(&mut self, id: &str, fingerprint: &str, enabled: bool, pool: &probe::Pool) -> Result<(), Error> {
        if !matches!(self.workspace, Ok(Some(_))) {
            return Err(Error::new("unavailable", "Choose a workspace to turn Cursor's MCP servers on or off."));
        }
        let name = if enabled {
            self.resolve(id, fingerprint)?.name.clone()
        } else {
            self.servers.iter().find(|server| server.id == id && !server.name.starts_with('-'))
                .ok_or_else(|| Error::new("not_found", "The MCP server was not found."))?.name.clone()
        };
        cursor::mcp_toggle(&self.cursor_directory(), &name, enabled, pool)
            .map_err(|message| Error::new("unavailable", message))?;
        // A running Cursor read the servers when it started.
        acp::reset();
        Ok(())
    }

    /// The text of the Cursor command a message starts with, with its arguments filled in.
    pub fn command_text(&self, text: &str) -> Option<String> {
        let message = text.trim_start().strip_prefix('/')?;
        let end = message.find(char::is_whitespace).unwrap_or(message.len());
        let (name, arguments) = (&message[..end], message[end..].trim());
        let command = self.skills.iter().find(|skill| skill.command && skill.name == name)?;
        let content = file_text(&command.folder, SKILL_LIMIT).ok()?;
        Some(fill_command(without_frontmatter(&content).trim(), arguments))
    }

    fn problem(&mut self, scope: &str, kind: &str, path: &Path, message: &str) {
        if self.problems.len() < SERVER_LIMIT {
            self.problems.push(json!({"scope":scope,"kind":kind,"path":display(path,&self.home),"message":message}));
        }
    }

    fn config_text(&mut self, path: &Path, scope: &str) -> Option<String> {
        match file_text(path, CONFIG_LIMIT) {
            Ok(text) => Some(text),
            Err(error) if error.kind() == io::ErrorKind::NotFound => None,
            Err(_) => {
                self.problem(scope, "mcp", path, "Cannot read the MCP configuration. It must be a UTF-8 file of at most 4 MB.");
                None
            }
        }
    }

    fn json_config(&mut self, path: &Path, scope: &str) -> Option<Value> {
        // Parser errors can quote the file, so they are not passed on.
        match serde_json::from_str::<Value>(&self.config_text(path, scope)?) {
            Ok(value) if value.is_object() => Some(value),
            _ => {
                self.problem(scope, "mcp", path, "Invalid JSON MCP configuration.");
                None
            }
        }
    }

    fn add_json_servers(&mut self, config: &Value, path: &Path, workspace: Option<&Path>) {
        let Some(servers) = config.get("mcpServers") else { return };
        if let Some(entries) = servers.as_object() {
            for (name, definition) in entries {
                self.add_server(name, definition.clone(), definition, path, workspace);
            }
        } else {
            self.problem(if workspace.is_some() { "workspace" } else { "global" }, "mcp", path, "Expected an mcpServers object.");
        }
    }

    fn add_toml_servers(&mut self, path: &Path, workspace: Option<&Path>) {
        let scope = if workspace.is_some() { "workspace" } else { "global" };
        let Some(text) = self.config_text(path, scope) else { return };
        let Ok(config) = DeTable::parse(&text) else {
            self.problem(scope, "mcp", path, "Invalid TOML MCP configuration.");
            return;
        };
        let Some(servers) = config.get_ref().iter().find(|(key, _)| key.get_ref().as_ref() == "mcp_servers") else { return };
        let Some(entries) = servers.1.get_ref().as_table() else {
            self.problem(scope, "mcp", path, "Expected an mcp_servers table.");
            return;
        };
        for (name, definition) in entries.iter() {
            let definition = definition.get_ref();
            self.add_server(name.get_ref(), toml_value(definition, false), &toml_value(definition, true), path, workspace);
        }
    }

    fn add_server(&mut self, name: &str, definition: Value, canonical: &Value, path: &Path, workspace: Option<&Path>) {
        // Cursor keeps the user's own servers, so one that shadows the browser server is listed
        // for them to turn off.
        if self.servers.len() >= SERVER_LIMIT || (self.agent != "cursor" && name.eq_ignore_ascii_case(agents::SERVER)) { return; }
        let scope = if workspace.is_some() { "workspace" } else { "global" };
        if name.len() > NAME_LIMIT {
            self.problem(scope, "mcp", path, "Skipped an MCP server whose name is longer than 256 bytes.");
            return;
        }
        let id = format!("{scope}:{name}");
        if self.servers.iter().any(|server| server.id == id) { return; }
        let transport = match definition["type"].as_str() {
            Some("sse") => Transport::Sse,
            Some("http" | "streamable-http") => Transport::Http,
            _ if definition["url"].is_string() && !definition["command"].is_string() => Transport::Http,
            _ => Transport::Stdio,
        };
        // JSON objects serialize with sorted keys.
        let fingerprint = format!("{:x}", Sha256::digest(json!([scope, name, canonical]).to_string().as_bytes()));
        let mut secrets = Secrets::default();
        let mut launch = definition.clone();
        // Claude Code and Cursor expand references and start servers where the chat works; Codex
        // does neither.
        let expands = self.agent != "codex";
        if expands {
            for key in ["command", "args", "env", "url", "headers"] {
                if let Some(value) = launch.get_mut(key) { expand_value(value, &mut secrets); }
            }
        }
        definition_secrets(&launch, &mut secrets);
        // Claude Code starts every server in the folder it works in and has no `cwd` setting.
        // Codex is given the folder with each server.
        let folder = if expands { self.workspace.as_ref().ok().and_then(Option::as_deref) } else { workspace };
        let folder = folder.map_or_else(chat::workspace, Path::to_owned);
        let directory = match definition["cwd"].as_str() {
            Some(cwd) if !expands && transport == Transport::Stdio => folder.join(cwd),
            _ => folder,
        };
        let review = review(&definition, &launch, &self.agent, transport, &home_relative(&directory, &self.home), &secrets);
        let reason = server_reason(&definition, &launch, name, &self.agent, transport, workspace.is_none())
            .or(review.hidden.then_some("Part of it must be hidden as a secret but may decide what runs. Move secrets to env or headers."))
            .or((review.detail.len() > DETAIL_LIMIT).then_some("It is too long to review in full."));
        self.servers.push(Server { state: None, id, name: name.to_owned(), fingerprint, transport, definition, launch, reason, scope,
            directory, secrets, source: display(path, &self.home), summary: review.summary,
            detail: agents::clip(&review.detail, DETAIL_LIMIT) });
    }

    fn add_skills(&mut self, path: &Path, scope: &'static str) {
        let entries = match fs::read_dir(path) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return,
            Err(_) => {
                self.problem(scope, "skills", path, "Cannot read the skills directory.");
                return;
            }
        };
        let mut entries: Vec<_> = entries.filter_map(Result::ok).collect();
        entries.sort_by_key(fs::DirEntry::file_name);
        for entry in entries {
            if self.skills.len() >= SKILLS_LIMIT { break; }
            let Ok(name) = entry.file_name().into_string() else { continue };
            // `is_dir` follows directory links.
            if !name_is_valid(&name, true) || hidden(&entry) || !entry.path().is_dir() { continue; }
            let id = format!("{scope}:{name}");
            if self.skills.iter().any(|skill| skill.id == id) { continue; }
            let folder = entry.path();
            let file = folder.join("SKILL.md");
            match file_text(&file, SKILL_LIMIT) {
                Ok(text) => self.skills.push(Skill { command: false, name, id, scope, folder, description: description(&text) }),
                Err(error) if error.kind() == io::ErrorKind::NotFound => (),
                Err(_) => self.problem(scope, "skills", &file, "Cannot read SKILL.md. It must be a UTF-8 file of at most 64 KB."),
            }
        }
    }

    fn view(&self) -> Value {
        let workspace = match &self.workspace {
            Ok(None) => json!({"status":"none"}),
            Ok(Some(_)) => json!({"status":"ok"}),
            Err(error) => json!({"status":"error","error":error.value()}),
        };
        let skills: Vec<_> = self.skills.iter().map(|skill| {
            let file = if skill.command { skill.folder.clone() } else { skill.folder.join("SKILL.md") };
            json!({"id":skill.id,"scope":skill.scope,"name":skill.name,
                "description":skill.description,"path":display(&file,&self.home)})
        }).collect();
        json!({"agent":self.agent,"workspace":workspace,"sources":self.sources,
            "mcp":self.servers.iter().map(Server::view).collect::<Vec<_>>(),"skills":skills,"problems":self.problems})
    }

    fn resolve(&self, id: &str, fingerprint: &str) -> Result<&Server, Error> {
        if id.starts_with("workspace:") {
            if let Err(error) = &self.workspace { return Err(Error::new(error.code, &error.message)); }
        }
        let server = self.servers.iter().find(|server| server.id == id)
            .ok_or_else(|| Error::new("not_found", "The MCP server was not found."))?;
        if server.fingerprint != fingerprint { return Err(Error::new("changed", "The MCP server definition changed.")); }
        if let Some(reason) = server.reason { return Err(Error::new("unsupported", reason)); }
        Ok(server)
    }

    /// The servers a turn may start. Every choice must have passed [`selection`].
    pub fn selected(&self, choices: &[Value], notices: &mut Vec<String>) -> Vec<&Server> {
        // CLI names have one namespace. A selected workspace definition wins over a global one.
        let mut matched: Vec<&Server> = Vec::new();
        let mut names = HashMap::new();
        for (id, fingerprint) in choices.iter().filter_map(selection) {
            let name = id.split_once(':').map_or(id, |(_, name)| name);
            match self.resolve(id, fingerprint) {
                Ok(server) => {
                    if let Some(&index) = names.get(name) {
                        let previous: &Server = matched[index];
                        if previous.id != server.id {
                            if server.scope == "workspace" { matched[index] = server; }
                            notices.push(format!("MCP server \"{name}\" was selected in both scopes. The workspace definition is used."));
                        }
                    } else {
                        names.insert(name, matched.len());
                        matched.push(server);
                    }
                }
                Err(error) => {
                    let detail = match error.code {
                        "changed" => "changed since you turned it on. Review it in MCP servers.".to_owned(),
                        "not_found" => "was skipped because it could not be found. Review it in MCP servers.".to_owned(),
                        _ => format!("was skipped. {}", error.message),
                    };
                    notices.push(format!("MCP server \"{name}\" {detail}"));
                }
            }
        }
        matched
    }

    pub fn skill_prompt(&self, id: &str, text: &str, context: &str) -> Result<String, Error> {
        let missing = || Error::new("skill_missing", "The selected skill is unavailable. Review it in Skills.");
        let skill = self.skills.iter().find(|skill| skill.id == id).ok_or_else(missing)?;
        let content = file_text(&skill.folder.join("SKILL.md"), SKILL_LIMIT).map_err(|_| missing())?;
        let command = text.trim_start();
        let end = command.find(char::is_whitespace).unwrap_or(command.len());
        let rest = if command[..end].strip_prefix('/') == Some(skill.name.as_str()) { &command[end..] } else { command }.trim();
        let user = if rest.is_empty() { "Run this skill." } else { rest };
        let browser = if context.is_empty() { String::new() } else { format!("[Browser]\n{context}\n\n") };
        Ok(format!("[Skill: {}]\nSkill folder: {}\n{}\n\n{browser}[User]\n{user}",
            skill.name, skill.folder.components().collect::<PathBuf>().display(), content.trim_end()))
    }
}

/// The id and fingerprint of a well-formed server choice.
pub fn selection(value: &Value) -> Option<(&str, &str)> {
    let id = value["id"].as_str()?;
    let (scope, name) = id.split_once(':')?;
    let fingerprint = value["fingerprint"].as_str()?;
    (matches!(scope, "global" | "workspace") && name_is_valid(name, false)
        && fingerprint.len() == 64 && fingerprint.bytes().all(|c| c.is_ascii_hexdigit())).then_some((id, fingerprint))
}

pub struct Requests {
    chrome: Arc<Chrome>,
    probes: Arc<probe::Pool>,
}

impl Requests {
    pub fn new(chrome: Arc<Chrome>) -> Self {
        Self { chrome, probes: Arc::default() }
    }

    /// Answers on a separate thread: disks and servers may be slow.
    pub fn handle(&self, request: Value) {
        let invalid = || Error::new("invalid_request", "Invalid library request.");
        let Some(id) = request["requestId"].as_str().filter(|id| !id.is_empty() && id.len() <= 64).map(str::to_owned) else {
            self.chrome.notify(packet("", Err(invalid())));
            return;
        };
        let probe = request["action"] == "probe";
        let toggle = request["action"] == "toggle";
        let server = request["id"].is_string() && request["fingerprint"].is_string();
        // Cursor reports its own servers' states and switches them; the others are only checked.
        let valid = match request["agent"].as_str() {
            Some("claude" | "codex") => request["action"] == "list" || (probe && server),
            Some("cursor") => request["action"] == "list" || (toggle && server && request["enabled"].is_boolean()),
            _ => false,
        };
        if !valid {
            self.chrome.notify(packet(&id, Err(invalid())));
            return;
        }
        let (chrome, probes, response_id) = (Arc::clone(&self.chrome), Arc::clone(&self.probes), id.clone());
        if thread::Builder::new().spawn(move || {
            let workspace = workspace_directory(&request["workspace"]);
            let mut library = Library::discover(request["agent"].as_str().unwrap_or(""), workspace);
            let text = |key: &str| request[key].as_str().unwrap_or("");
            let result = if probe {
                library.resolve(text("id"), text("fingerprint")).map(|server| ("probe", probe::check(server, &probes)))
            } else {
                let switched = if toggle {
                    library.toggle(text("id"), text("fingerprint"), request["enabled"] == true, &probes)
                } else { Ok(()) };
                switched.map(|()| {
                    if library.agent == "cursor" { library.read_states(&probes); }
                    ("library", library.view())
                })
            };
            let mut response = packet(&id, result);
            if wire::native_frame(&response).is_err() {
                response = packet(&id, Err(Error::new("unavailable", "The library is too large to display.")));
            }
            chrome.notify(response);
        }).is_err() {
            self.chrome.notify(packet(&response_id, Err(Error::new("unavailable", "Cannot start the library request."))));
        }
    }

    pub fn stop_all(&self) { self.probes.shutdown(); }
}

fn packet(id: &str, result: Result<(&str, Value), Error>) -> Value {
    match result {
        Ok((key, value)) => json!({"type":"library_result","requestId":id,"status":"ok",(key):value}),
        Err(error) => json!({"type":"library_result","requestId":id,"status":"error","error":error.value()}),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn masked(words: &[&str]) -> String {
        mask_args(words.iter().copied(), &mut Secrets::default()).join(" ")
    }

    #[test]
    fn secret_arguments_and_urls_are_masked() {
        for words in [
            &["--api-key", "hidden-value"][..],
            &["--token=hidden-value"],
            &["/token:hidden-value"],
            &["API_KEY=hidden-value"],
            &["--header", "X-Custom: hidden-value"],
            &["-H", "X-Custom: hidden-value"],
            &["Authorization: Bearer hidden-value"],
            &["--header=Authorization:hidden-value"],
            &["/c", "npx server --password hidden-value"],
            &["Server=db;Password=hidden-value"],
            &["ghp_hidden-value-0123456789"],
            &["https://user:hidden-value@example.test/path"],
            &["--url=https://example.test/?access=hidden-value"],
            &["https://example.test/?token=x&other=hidden-value"],
            &["postgres://admin:hidden#value@db/app"],
            &["/c", "curl -H X-Custom: hidden-value"],
            &["--token", "hidden-value:"],
            &["https://ghp_hidden-value-0123456789:${PW}@example.test/"],
        ] {
            let result = masked(words);
            assert!(!result.contains("hidden"), "{words:?} -> {result}");
        }
        for words in [&["-y", "server-postgres", "--port", "5432"][..], &["/c", "npx  -y server"], &["C:\\Program Files\\tool.exe"],
            &["http://localhost:3000/mcp"], &["--no-auth", "--verbose"], &["ghcr.io/org/mcp-auth:latest"],
            &["https://example.test/dist/index-8f3a9b2c1d4e5f6a7b8c.js"], &["postgres://app:${PW}@db/app"],
            &["--header", "Authorization:${AUTH}"], &["/c", "npx srv --header \"Authorization: Bearer ${TOKEN}\""]] {
            assert_eq!(masked(words), words.join(" "));
        }
    }

    #[test]
    fn streamed_text_holds_back_only_what_may_become_a_secret() {
        let mut secrets = Secrets::default();
        for secret in ["abcd", "abcdefgh", "Việt-secret"] { secrets.add(secret); }
        for (pieces, expected) in [
            // A short secret that starts a longer one.
            (&["x abcd", "ef", "gh y"][..], "x [redacted] y"),
            (&["x abcd", "ef", " y"], "x [redacted]ef y"),
            (&["Việ", "t-sec", "ret."], "[redacted]."),
            (&["plain ", "text"], "plain text"),
            (&["ends with ab"], "ends with ab"),
        ] {
            let mut pending = String::new();
            let mut shown = String::new();
            for piece in pieces {
                pending.push_str(piece);
                shown.push_str(&secrets.release(&mut pending));
                assert!(!shown.contains("abc") && !shown.contains("Việt"), "{pieces:?}: {shown}");
            }
            shown.push_str(&secrets.remainder(&pending, false));
            assert_eq!(shown, expected, "{pieces:?}");
        }
        assert_eq!(secrets.remainder("abcde", true), "[redacted]");
    }

    #[test]
    fn commands_take_their_arguments() {
        assert_eq!(fill_command("Review $ARGUMENTS now", "a b"), "Review a b now");
        assert_eq!(fill_command("$1 then $2, not $3; cost$1 and $x", "a b"), "a then b, not ; cost$1 and $x");
        assert_eq!(fill_command("Steps", "src"), "Steps\n\nsrc");
        assert_eq!(fill_command("Steps", ""), "Steps");
        assert_eq!(without_frontmatter("---\ndescription: x\n---\nBody"), "Body");
        assert_eq!(without_frontmatter("--- not closed\nBody"), "--- not closed\nBody");
    }

    #[test]
    fn frontmatter_descriptions_are_read() {
        for (frontmatter, expected) in [
            ("description: Plain text # comment", "Plain text"),
            ("description: Plain\n  continued\nname: x", "Plain continued"),
            ("description:\n  On the next line", "On the next line"),
            ("description: 'It''s quoted'", "It's quoted"),
            ("description: \"Say \\\"hi\\\"\" # comment", "Say \"hi\""),
            ("description: >-\n  One\n  two\n\n  Three\nname: x", "One two\nThree"),
            ("description: |\n  One\n  two", "One\ntwo"),
            ("name: x", ""),
        ] {
            assert_eq!(description(&format!("---\n{frontmatter}\n---\nBody")), expected, "{frontmatter}");
        }
        assert_eq!(description("No frontmatter\ndescription: x"), "");
        assert_eq!(description(&format!("---\ndescription: {}\n---", "é".repeat(400))).chars().count(), 300);
    }
}
