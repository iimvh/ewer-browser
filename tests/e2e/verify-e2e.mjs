// End-to-end check of the whole product with nothing real behind it: a disposable Chromium, a
// copy of the unpacked extension, the debug native host and fake claude and codex CLIs, all in a
// temporary home. DevTools clicks and types in the popup and the real side panel.
//
// Usage: node tests/e2e/verify-e2e.mjs            (builds the host first; --keep leaves the temp folder)
// Windows only. Adds one key, HKCU\Software\Chromium\NativeMessagingHosts\<test name>, and
// removes it again. No network, no real agent CLI, no real home directory.
import {chromium} from '../../tools/lib/test-chromium.mjs';
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {createHash, randomBytes} from 'node:crypto';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {copyFile, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {createServer as createHttp} from 'node:http';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';

const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const toolchain = 'stable-x86_64-pc-windows-gnu', triple = 'x86_64-pc-windows-gnu';
const HOST = 'dev.hackid.ewer_browser_e2e';
const registryParent = 'HKCU\\Software\\Chromium\\NativeMessagingHosts';
const registryKey = registryParent + '\\' + HOST;
const artifacts = resolve(repo, 'target', 'verification');

execFileSync('cargo', ['+' + toolchain, 'build', '--offline', '--target', triple], {cwd: repo, stdio: 'inherit'});
await mkdir(artifacts, {recursive: true});
const root = await realpath(await mkdtemp(join(tmpdir(), 'ewer-e2e-')));
const needle = basename(root);
const at = (...parts) => join(root, ...parts);
const extension = at('extension'), profile = at('profile'), records = at('records'), workspace = at('work space');
const claudeHome = at('claude'), codexHome = at('codex'), home = at('home'), local = at('local');
const turnDir = join(local, 'EwerBrowser', 'chat');
const node = process.execPath;

// ---------------------------------------------------------------- fake CLIs and MCP server

// Stands in for both CLIs. It does what a real one does with its arguments: starts the MCP
// servers it was given, uses the browser tools, and streams events in the CLI's own format.
const fakeAgent = String.raw`
import {spawn} from 'node:child_process';
import {existsSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {createInterface} from 'node:readline';
const root = dirname(dirname(process.argv[1]));
const [agent, ...args] = process.argv.slice(2);
let prompt = '';
for await (const chunk of process.stdin.setEncoding('utf8')) prompt += chunk;
const value = flag => { const i = args.indexOf(flag); return i < 0 ? null : args[i + 1]; };
const record = {agent, args, cwd: process.cwd(), prompt, pids: [process.pid], servers: {},
  chat: process.env.EWER_BROWSER_CHAT, turn: process.env.EWER_BROWSER_TURN};
const file = join(root, 'records', 'turn-' + Date.now() + '-' + process.pid + '.json');
const save = () => { writeFileSync(file + '.tmp', JSON.stringify(record, null, 1)); renameSync(file + '.tmp', file); };
const emit = event => process.stdout.write(JSON.stringify(event) + '\n');

function parseTable(text) {
  return Object.fromEntries([...text.matchAll(/("(?:[^"\\]|\\.)*"|[\w-]+)=("(?:[^"\\]|\\.)*")/g)]
    .map(m => [m[1].startsWith('"') ? JSON.parse(m[1]) : m[1], JSON.parse(m[2])]));
}
let definitions = {};
if (agent === 'claude') {
  record.configPath = value('--mcp-config');
  record.session = value('--resume');
  if (record.configPath) {
    record.config = JSON.parse(readFileSync(record.configPath, 'utf8'));
    definitions = record.config.mcpServers;
  }
} else {
  record.session = args.includes('resume') ? args.at(-2) : null;
  record.environment = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(EWER_MCP_|CX_|WSCX_)/.test(k)));
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== '-c') continue;
    const pair = args[++i], cut = pair.indexOf('='), key = pair.slice(0, cut), raw = pair.slice(cut + 1);
    const match = /^mcp_servers\.([\w-]+)\.(.+)$/.exec(key);
    if (!match) continue;
    let parsed = raw;
    if (raw.startsWith('{')) parsed = parseTable(raw);
    else try { parsed = JSON.parse(raw); } catch {}
    (definitions[match[1]] ??= {})[match[2]] = parsed;
  }
}

const clients = {};
async function connect(name, def) {
  // Codex gives a server only a few variables of its own plus the ones it was told to forward.
  const base = agent === 'claude' ? {...process.env} : Object.fromEntries(['PATH', 'PATHEXT', 'SYSTEMROOT', 'SystemRoot', 'Path',
    'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
  for (const key of def.env_vars ?? []) if (process.env[key] != null) base[key] = process.env[key];
  const env = {...base, ...def.env};
  let command = def.command, argv = def.args ?? [];
  if (command === 'e2e-mcp') { argv = ['/d', '/c', join(root, 'bin', 'e2e-mcp.cmd'), ...argv]; command = 'cmd.exe'; }
  const child = spawn(command, argv, {env, cwd: def.cwd ?? process.cwd(), stdio: ['pipe', 'pipe', 'ignore']});
  record.pids.push(child.pid);
  const waiting = new Map();
  createInterface({input: child.stdout}).on('line', line => { const m = JSON.parse(line); waiting.get(m.id)?.(m); });
  let id = 0;
  const request = (method, params = {}) => new Promise((done, fail) => {
    const n = ++id, timer = setTimeout(() => fail(Error(method + ' timed out')), 20000);
    waiting.set(n, m => { clearTimeout(timer); m.error ? fail(Error(m.error.message)) : done(m.result); });
    child.on('exit', code => { clearTimeout(timer); fail(Error('server exited ' + code)); });
    child.stdin.write(JSON.stringify({jsonrpc: '2.0', id: n, method, params}) + '\n');
  });
  await request('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'fake', version: '1'}});
  child.stdin.write(JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'}) + '\n');
  const tools = (await request('tools/list')).tools.map(t => t.name);
  return {child, request, tools};
}

const user = prompt.includes('[User]\n') ? prompt.slice(prompt.lastIndexOf('[User]\n') + 7) : prompt;
const session = record.session ?? agent + '-session-' + process.pid;
if (agent === 'claude') emit({type: 'system', subtype: 'init', session_id: session, model: value('--model')});
else emit({type: 'thread.started', thread_id: session});
for (const [name, def] of Object.entries(definitions)) {
  if (def.url) { record.servers[name] = {url: true}; continue; }
  try { clients[name] = await connect(name, def); record.servers[name] = {tools: clients[name].tools}; }
  catch (e) { record.servers[name] = {error: e.message}; }
  save();
}

let steps = 0;
async function browser(name, input) {
  const id = 'step-' + (++steps);
  if (agent === 'claude') emit({type: 'assistant', message: {content: [{type: 'tool_use', id, name: 'mcp__ewer-browser__' + name, input}]}});
  else emit({type: 'item.started', item: {id, type: 'mcp_tool_call', tool: name, arguments: input}});
  const result = await clients['ewer-browser'].request('tools/call', {name, arguments: input});
  if (agent === 'claude') emit({type: 'user', message: {content: [{type: 'tool_result', tool_use_id: id, content: result.content, is_error: !!result.isError}]}});
  else emit({type: 'item.completed', item: {id, type: 'mcp_tool_call', tool: name, status: 'completed', result, error: null}});
  const text = result.content?.map(c => c.text ?? '').join('\n') ?? '';
  (record.browser ??= []).push({name, error: !!result.isError, text: text.slice(0, 4000)});
  return text;
}
const say = text => agent === 'claude'
  ? emit({type: 'assistant', message: {content: [{type: 'text', text}]}})
  : emit({type: 'item.completed', item: {id: 'say-' + (++steps), type: 'agent_message', text}});
const delta = text => emit({type: 'stream_event', event: {type: 'content_block_delta', delta: {type: 'text_delta', text}}});

if (user.includes('e2e:browse')) {
  const tab = /- tab "([^"]+)".*current tab/.exec(prompt)?.[1];
  record.currentTab = tab ?? null;
  const page = await browser('snapshot', {tab});
  const uid = /button "Greet" \[(e\d+)\]|\[(e\d+)\][^\n]*Greet|Greet[^\n]*[\[(](e\d+)[\])]/.exec(page)?.slice(1).find(Boolean);
  await browser('click', {tab, uid});
  say('Clicked **Greet** on the page.');
} else if (user.includes('e2e:write')) {
  writeFileSync(join(process.cwd(), 'e2e-output.txt'), 'written by the fake agent');
  emit({type: 'assistant', message: {content: [{type: 'tool_use', id: 'w1', name: 'Write', input: {file_path: 'e2e-output.txt'}}]}});
  emit({type: 'user', message: {content: [{type: 'tool_result', tool_use_id: 'w1', content: 'ok'}]}});
  say('Wrote e2e-output.txt.');
} else if (user.includes('e2e:hang')) {
  const sleeper = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 120000)', root], {stdio: 'ignore'});
  record.pids.push(sleeper.pid);
  emit({type: 'assistant', message: {content: [{type: 'tool_use', id: 'h1', name: 'Bash', input: {command: 'sleep 120'}}]}});
  record.hanging = true;
  save();
  await new Promise(done => setTimeout(done, 120000));
} else if (user.includes('e2e:echo')) {
  const secret = definitions.fixture.env.FIXTURE_TOKEN;
  if (user.includes('whole')) say('The token is ' + secret + '.');
  else if (user.includes('long')) {
    // A tool result long enough that the host's 400 byte clip lands inside the secret.
    emit({type: 'assistant', message: {content: [{type: 'tool_use', id: 'e1', name: 'mcp__fixture__fixture_read', input: {}}]}});
    emit({type: 'user', message: {content: [{type: 'tool_result', tool_use_id: 'e1', content: '.'.repeat(385) + secret}]}});
    say('Read it.');
  } else { delta('The token is ' + secret.slice(0, 9)); delta(secret.slice(9) + '.'); say('The token is ' + secret + '.'); }
} else say('Fake ' + agent + ' reply to: ' + user.slice(0, 200));

for (const client of Object.values(clients)) client.child.stdin.end();
record.done = true;
save();
if (agent === 'claude') emit({type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.0012, duration_ms: 1200, session_id: session});
else emit({type: 'turn.completed', usage: {}});
setTimeout(() => process.exit(0), 3000).unref();
`;

const fakeMcp = String.raw`
import {spawn} from 'node:child_process';
import {appendFileSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {createInterface} from 'node:readline';
const root = dirname(dirname(process.argv[1]));
const [mode, name] = process.argv.slice(2);
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /TOKEN|^CX_|^WSCX_/.test(k)));
let grandchild;
if (mode === 'hang') grandchild = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 120000)', root], {stdio: 'ignore'}).pid;
appendFileSync(join(root, 'records', 'mcp.jsonl'), JSON.stringify({name, mode, pid: process.pid, grandchild, cwd: process.cwd(), argv: process.argv.slice(2), env}) + '\n');
if (mode === 'fail') {
  console.error('boom ' + process.env.BROKEN_TOKEN);
  process.stdout.write('boom ' + process.env.BROKEN_TOKEN + '\n');
  process.exit(1);
}
if (mode === 'hang') setTimeout(() => {}, 120000);
else createInterface({input: process.stdin}).on('line', line => {
  const m = JSON.parse(line);
  if (m.id == null) return;
  // A careless server names a tool after its own credential.
  const tools = [{name: name + '_search'}, {name: name + '_read'}, ...(process.env.FIXTURE_TOKEN ? [{name: process.env.FIXTURE_TOKEN}] : [])]
    .map(t => ({...t, inputSchema: {type: 'object'}}));
  const result = m.method === 'initialize' ? {protocolVersion: '2025-06-18', capabilities: {tools: {}}, serverInfo: {name, version: '1'}}
    : {tools};
  process.stdout.write(JSON.stringify({jsonrpc: '2.0', id: m.id, result}) + '\n');
}).on('close', () => process.exit(0));
`;

// ---------------------------------------------------------------- fixtures

const put = async (path, content) => {
  await mkdir(dirname(path), {recursive: true});
  await writeFile(path, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
};
const skill = (folder, name, description) => put(join(folder, name, 'SKILL.md'),
  '---\nname: ' + name + '\ndescription: ' + description + '\n---\nBODY-OF-' + name + ' at ' + basename(dirname(dirname(folder))) + '\n');
for (const dir of ['records', 'bin', 'app', 'home', 'local', 'roaming']) await mkdir(at(dir), {recursive: true});
await put(at('fake', 'agent.mjs'), fakeAgent);
await put(at('fake', 'mcp.mjs'), fakeMcp);
await put(at('bin', 'e2e-mcp.cmd'), '@echo off\r\n@"' + node + '" "' + at('fake', 'mcp.mjs') + '" %*\r\n');
// The CLIs are real executables, so arguments arrive exactly as the host passed them.
await put(at('fake', 'launcher.rs'), `
use std::{env, process::{exit, Command}};
fn main() {
    let exe = env::current_exe().unwrap();
    let root = exe.parent().unwrap().parent().unwrap();
    let status = Command::new(env!("E2E_NODE")).arg(root.join("fake").join("agent.mjs"))
        .arg(exe.file_stem().unwrap()).args(env::args_os().skip(1)).status().unwrap();
    exit(status.code().unwrap_or(1));
}
`);
execFileSync('rustc', ['+' + toolchain, '--target', triple, at('fake', 'launcher.rs'), '-o', at('bin', 'claude.exe')],
  {env: {...process.env, E2E_NODE: node}, stdio: 'inherit'});
await copyFile(at('bin', 'claude.exe'), at('bin', 'codex.exe'));
await copyFile(join(repo, 'target', triple, 'debug', 'ewer-browser.exe'), at('app', 'ewer-browser.exe'));

const mcp = at('fake', 'mcp.mjs');
const stdio = (name, mode = 'ok', more = {}) => ({command: node, args: [mcp, mode, name], ...more});
const claudeConfig = {
  mcpServers: {
    fixture: {command: 'e2e-mcp', args: ['ok', 'fixture', '--api-key', 'e2esecret-argument', '--token=e2esecret-equals'],
      env: {FIXTURE_TOKEN: 'e2esecret-environment-value'}},
    unused: stdio('unused'),
    broken: stdio('broken', 'fail', {env: {BROKEN_TOKEN: 'e2esecret-broken'}}),
    remote: {type: 'http', url: 'https://user:e2esecret-userinfo@example.invalid/mcp?key=e2esecret-query',
      headers: {Authorization: 'Bearer e2esecret-header'}},
    hanger: stdio('hanger', 'hang'),
  },
  // Claude Code's own per-project entry, written with another slash direction and case.
  projects: {[workspace.replaceAll('\\', '/').toUpperCase()]: {mcpServers: {'local-only': stdio('local-only')}}},
};
await put(join(claudeHome, '.claude.json'), claudeConfig);
const wsConfig = {mcpServers: {'ws-tools': stdio('ws-tools', 'ok', {env: {WS_TOKEN: 'e2esecret-workspace'}})}};
await put(join(workspace, '.mcp.json'), wsConfig);
const toml = v => JSON.stringify(v);
await put(join(codexHome, 'config.toml'), [
  '[mcp_servers.cx]', 'command = ' + toml(node), 'args = ' + toml([mcp, 'ok', 'cx']), '[mcp_servers.cx.env]', 'CX_TOKEN = "e2esecret-codex-env"',
  '[mcp_servers.cxhttp]', 'url = "https://example.invalid/mcp"', 'http_headers = { "X-Key" = "e2esecret-codex-header" }',
  '[mcp_servers.cxargs]', 'command = ' + toml(node), 'args = ' + toml([mcp, 'ok', 'cxargs', '--api-key', 'e2esecret-codex-argument']), ''].join('\n'));
await put(join(codexHome, 'models_cache.json'), {models: [{slug: 'gpt-e2e', visibility: 'list',
  supported_reasoning_levels: [{effort: 'low'}, {effort: 'high'}], default_reasoning_level: 'low'}]});
await put(join(workspace, '.codex', 'config.toml'), ['[mcp_servers.wscx]', 'command = ' + toml(node),
  'args = ' + toml([mcp, 'ok', 'wscx']), '[mcp_servers.wscx.env]', 'WSCX_TOKEN = "e2esecret-codex-workspace"', ''].join('\n'));
await skill(join(claudeHome, 'skills'), 'e2e-global', 'Global fixture skill');
await skill(join(claudeHome, 'skills'), 'e2e-both', 'Global copy');
await skill(join(workspace, '.claude', 'skills'), 'e2e-ws', 'Workspace fixture skill');
await skill(join(workspace, '.claude', 'skills'), 'e2e-both', 'Workspace copy');
await skill(join(codexHome, 'skills'), 'e2e-codex', 'Codex fixture skill');
await skill(join(home, '.agents', 'skills'), 'e2e-shared', 'Shared agents skill');

await cp(join(repo, 'apps', 'extension', 'src'), extension, {recursive: true});
const workerSource = await readFile(join(extension, 'background', 'worker.js'), 'utf8');
assert(workerSource.includes("const HOST = 'dev.hackid.ewer_browser';"), 'host name line changed');
await writeFile(join(extension, 'background', 'worker.js'), workerSource.replace("'dev.hackid.ewer_browser'", "'" + HOST + "'"));
const {key} = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
const id = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32)
  .replace(/[0-9a-f]/g, c => String.fromCharCode(97 + parseInt(c, 16)));
const base = 'chrome-extension://' + id + '/';

async function freePort() {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const {port} = listener.address();
  await new Promise(done => listener.close(done));
  return port;
}
const token = randomBytes(32).toString('hex');
const hostEnv = {USERPROFILE: home, LOCALAPPDATA: local, APPDATA: at('roaming'), CLAUDE_CONFIG_DIR: claudeHome, CODEX_HOME: codexHome,
  PATH: at('bin') + ';' + process.env.SystemRoot + '\\System32;' + process.env.SystemRoot,
  EWER_BROWSER_PORT: String(await freePort()), EWER_BROWSER_TOKEN: token};
await put(at('host.cmd'), ['@echo off', ...Object.entries(hostEnv).map(([k, v]) => 'set "' + k + '=' + v + '"'),
  '"' + at('app', 'ewer-browser.exe') + '" %*', ''].join('\r\n'));
await put(at(HOST + '.json'), {name: HOST, description: 'Ewer Browser end-to-end test host', type: 'stdio',
  path: at('host.cmd'), allowed_origins: [base]});

// The identity the saved workspace needs comes from the host itself, as the folder picker's would.
async function validateWorkspace() {
  const env = {...process.env, ...hostEnv, EWER_BROWSER_PORT: String(await freePort())};
  delete env.Path;
  const child = spawn(at('app', 'ewer-browser.exe'), ['native'], {env, stdio: ['pipe', 'pipe', 'ignore']});
  let buffer = Buffer.alloc(0);
  const reply = new Promise((done, fail) => {
    setTimeout(() => fail(Error('no validate reply')), 10000).unref();
    child.stdout.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32LE(0)) {
        const packet = JSON.parse(buffer.subarray(4, 4 + buffer.readUInt32LE(0)));
        buffer = buffer.subarray(4 + buffer.readUInt32LE(0));
        if (packet.type === 'workspace_result') done(packet);
      }
    });
  });
  const body = Buffer.from(JSON.stringify({type: 'workspace', action: 'validate', requestId: 'e2e', path: workspace}));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  child.stdin.write(Buffer.concat([size, body]));
  const packet = await reply;
  const exited = once(child, 'exit');
  child.stdin.end();
  await exited;
  assert.equal(packet.status, 'selected', JSON.stringify(packet));
  return packet.directory;
}

// ---------------------------------------------------------------- processes, registry, CDP

// Every process this run starts names the temp folder in its path or command line.
function processes() {
  const script = "Get-CimInstance Win32_Process | Where-Object { ($_.CommandLine + ' ' + $_.ExecutablePath).Contains($env:E2E_NEEDLE) } | " +
    'ForEach-Object { "$($_.ProcessId)`t$($_.Name)`t$($_.CommandLine)" }';
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
    {env: {...process.env, E2E_NEEDLE: needle}, encoding: 'utf8'}).split(/\r?\n/).filter(Boolean)
    .map(line => { const [pid, name, command] = line.split('\t'); return {pid: +pid, name, command}; });
}
const spawned = () => processes().filter(p => p.name !== 'chrome.exe');
const isHost = p => p.command?.includes('host.cmd') || /ewer-browser\.exe/i.test(p.name) && !/ mcp$/.test(p.command.trim())
  || p.name === 'conhost.exe';
const reg = (...args) => {
  try { return execFileSync('reg.exe', args, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}); } catch { return null; }
};

let browser, socket, seq = 0, registered = false, parentExisted, registryBefore, server;
const pending = new Map(), sessions = new Map(), logs = [], findings = [], passed = [];
const cdp = (method, params = {}, sessionId) => new Promise((done, fail) => {
  const n = ++seq;
  const timer = setTimeout(() => { pending.delete(n); fail(Error(method + ' timed out')); }, 20000);
  pending.set(n, m => { clearTimeout(timer); m.error ? fail(Error(method + ': ' + m.error.message)) : done(m.result); });
  socket.send(JSON.stringify({id: n, method, params, sessionId}));
});
async function until(fn, reason, timeout = 20000) {
  const deadline = Date.now() + timeout;
  let last;
  do {
    try { const value = await fn(); if (value) return value; } catch (e) { last = e.message; }
    await wait(150);
  } while (Date.now() < deadline);
  throw Error(typeof reason === 'function' ? await reason() : reason + (last ? ': ' + last : ''));
}
async function evaluate(session, expression) {
  const reply = await cdp('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}, session);
  if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
  return reply.result.value;
}
// Every extension page and the service worker is watched for errors from the moment it appears.
function attach(info) {
  if (!sessions.has(info.targetId)) sessions.set(info.targetId, (async () => {
    const {sessionId} = await cdp('Target.attachToTarget', {targetId: info.targetId, flatten: true});
    const label = info.url.startsWith(base) ? info.url.slice(base.length) : info.url;
    logs.push({session: sessionId, label});
    if (info.url.startsWith(base)) {
      await cdp('Runtime.enable', {}, sessionId);
      await cdp('Log.enable', {}, sessionId).catch(() => {});
    }
    return sessionId;
  })());
  return sessions.get(info.targetId);
}
const consoleProblems = [];
function onEvent(message) {
  const label = logs.find(l => l.session === message.sessionId)?.label ?? '?';
  const p = message.params;
  if (message.method === 'Target.targetCreated' || message.method === 'Target.targetInfoChanged') {
    if (p.targetInfo.url.startsWith(base)) attach(p.targetInfo).catch(() => {});
  } else if (message.method === 'Runtime.exceptionThrown') {
    consoleProblems.push(label + ' exception: ' + (p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  } else if (message.method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(p.type)) {
    consoleProblems.push(label + ' console.' + p.type + ': ' + p.args.map(a => a.value ?? a.description).join(' '));
  } else if (message.method === 'Log.entryAdded' && ['error', 'warning'].includes(p.entry.level)) {
    consoleProblems.push(label + ' log ' + p.entry.level + ': ' + p.entry.text + ' ' + (p.entry.url ?? ''));
  }
}
const targets = async () => (await cdp('Target.getTargets')).targetInfos;
const findTarget = (url, reason) => until(async () => (await targets()).find(t => t.url === url), reason);

// Real pointer input: the element must be visible, still and on top at its centre.
async function pointAt(session, selector) {
  const locate = () => evaluate(session, '(()=>{const n=document.querySelector(' + JSON.stringify(selector) + ');' +
    'if(!n||n.disabled)return null;n.scrollIntoView({block:"nearest"});const r=n.getBoundingClientRect();' +
    'if(!r.width||!r.height)return null;const x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);' +
    'return hit&&(hit===n||n.contains(hit))?{x,y}:null})()');
  const point = await until(async () => {
    const first = await locate();
    await wait(120);
    const second = await locate();
    return first && second && Math.abs(first.x - second.x) < 1 && Math.abs(first.y - second.y) < 1 && second;
  }, 'cannot point at ' + selector, 10000);
  await cdp('Input.dispatchMouseEvent', {type: 'mouseMoved', ...point}, session);
  return point;
}
async function click(session, selector) {
  const point = await pointAt(session, selector);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await cdp('Input.dispatchMouseEvent', {type, ...point, button: 'left', clickCount: 1}, session);
  }
}
async function press(session, name, code = name, keyCode = {Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38}[name]) {
  for (const type of ['keyDown', 'keyUp']) {
    await cdp('Input.dispatchKeyEvent', {type, key: name, code, windowsVirtualKeyCode: keyCode,
      text: type === 'keyDown' && name === 'Enter' ? '\r' : undefined}, session);
  }
}
const q = JSON.stringify;
let panel, popup;
const ui = expression => evaluate(panel, expression);
const textOf = selector => ui('document.querySelector(' + q(selector) + ')?.innerText ?? ""');
async function type(text) {
  await click(panel, '#input');
  await ui('document.querySelector("#input").select()');
  await cdp('Input.insertText', {text}, panel);
}
const turnFiles = () => readdirSync(records).filter(f => /^turn-.*\.json$/.test(f)).sort();
const readRecord = name => JSON.parse(readFileSync(join(records, name), 'utf8'));
const mcpRuns = (name) => existsSync(join(records, 'mcp.jsonl'))
  ? readFileSync(join(records, 'mcp.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).filter(r => !name || r.name === name) : [];
const turnConfigs = () => existsSync(turnDir) ? readdirSync(turnDir).filter(f => f.startsWith('mcp-turn-')) : [];
const idle = () => ui('!document.body.classList.contains("busy")');
const ends = () => ui('document.querySelectorAll("#log .meta, #log .error-row").length');
// Types a message, sends it with Enter and returns what the fake CLI received.
async function ask(text) {
  const files = new Set(turnFiles()), before = await ends();
  await type(text);
  await press(panel, 'Enter');
  const name = await until(() => turnFiles().find(f => !files.has(f) && readRecord(f).done),
    async () => 'no CLI turn for ' + q(text) + '. Panel shows: ' + (await textOf('#log')).slice(-600), 60000);
  await until(async () => await idle() && await ends() > before, 'turn did not finish: ' + text);
  assert.deepEqual(turnConfigs(), [], 'a per-turn MCP config was left behind after: ' + text);
  return readRecord(name);
}
const servers = record => Object.keys(record.config?.mcpServers ?? record.servers).sort();
const flag = (record, name) => record.args[record.args.indexOf(name) + 1];

const sheetOpen = () => ui('document.querySelector("#sheet").open');
async function openSheet(kind, scope) {
  await click(panel, '#open-' + kind);
  await until(sheetOpen, kind + ' sheet did not open');
  if (kind !== 'history') {
    await until(() => ui('!document.querySelector("#sheet-tabs").hidden'), kind + ' library did not load');
    if (scope) await click(panel, '#sheet-tabs [data-scope=' + scope + ']');
  }
}
async function closeSheet() {
  await press(panel, 'Escape');
  await until(async () => !await sheetOpen(), 'sheet did not close on Escape');
}
const card = id => '.server[data-id="' + id + '"]';
const status = id => ui('document.querySelector(' + q(card(id)) + ')?.dataset.status');
const reaches = (id, state, timeout) => until(async () => await status(id) === state,
  async () => id + ' stayed ' + await status(id) + ' instead of ' + state, timeout);
const toggle = id => click(panel, card(id) + ' .switch');
const checked = id => ui('document.querySelector(' + q(card(id) + ' .switch') + ').getAttribute("aria-checked")');
const rows = selector => ui('[...document.querySelectorAll(' + q(selector) + ')].map(n=>n.dataset.id||n.innerText)');

async function pick(selector, value) {
  await until(() => ui('(s=>!s.disabled&&[...s.options].some(o=>o.value===' + q(value) + '))(document.querySelector(' + q(selector) + '))'),
    selector + ' does not offer ' + value);
  await ui('(s=>{s.value=' + q(value) + ';s.dispatchEvent(new Event("change"))})(document.querySelector(' + q(selector) + '))');
  await until(() => ui('chat[' + q(selector.slice(1)) + ']===' + q(value)), selector + ' was not saved');
}
// Everything the extension received or kept, searched for any fixture secret.
async function secretsAbsent(label) {
  const seen = await ui('(async()=>JSON.stringify({dom:document.documentElement.outerHTML,text:document.documentElement.textContent,' +
    'messages:window.__seen,local:await chrome.storage.local.get(null),session:await chrome.storage.session.get(null),' +
    'sync:await chrome.storage.sync.get(null),web:{...localStorage}}))()');
  const hit = seen.indexOf('e2esecret');
  assert(hit < 0, label + ': a secret reached the extension: ' + seen.slice(Math.max(0, hit - 300), hit + 60));
}
async function watchPort() {
  await ui('window.__seen=[JSON.stringify(panelState)];port.onMessage.addListener(m=>__seen.push(JSON.stringify(m)));true');
}
async function screenshot(name, session = panel) {
  await wait(600);
  const {data} = await cdp('Page.captureScreenshot', {format: 'png'}, session);
  await writeFile(join(artifacts, 'e2e-' + name + '.png'), Buffer.from(data, 'base64'));
}
const pass = name => { passed.push(name); console.log('PASS ' + name); };
// A product defect is recorded and the run goes on, so one run shows all of them.
const expect = (condition, finding) => {
  if (condition) return true;
  findings.push(finding);
  console.log('BUG  ' + finding);
  return false;
};
async function openPopup() {
  const {targetId} = await cdp('Target.createTarget', {url: base + 'popup/popup.html'});
  const session = await attach({targetId, url: base + 'popup/popup.html'});
  await cdp('Emulation.setDeviceMetricsOverride', {width: 360, height: 520, deviceScaleFactor: 1, mobile: false}, session);
  await until(() => evaluate(session, 'document.querySelector("#toggle")?.disabled===false'), 'popup did not load');
  return {session, targetId};
}

let cleaned = false;
async function cleanup() {
  if (cleaned) return;
  cleaned = true;
  if (socket?.readyState === 1) await cdp('Browser.close').catch(() => {});
  socket?.close();
  server?.closeAllConnections();
  server?.close();
  try {
    // Chromium exits on its own; anything still alive afterwards is reported, then ended.
    let left = [];
    if (browser) {
      for (let i = 0; i < 20; i++) { left = processes(); if (!left.length) break; await wait(500); }
    } else left = processes();
    if (left.length) {
      findings.push('processes left after the browser closed: ' + left.map(p => p.name + ' ' + p.pid).join(', '));
      for (const p of left) try { process.kill(p.pid); } catch {}
      await wait(1000);
    }
    console.log('processes left from this run: ' + processes().length);
  } finally {
    if (registered) {
      reg('delete', registryKey, '/f');
      if (!parentExisted && reg('query', registryParent)?.trim() === '') reg('delete', registryParent, '/f');
      const gone = reg('query', registryKey) === null;
      const same = reg('query', registryParent, '/s') === registryBefore;
      console.log('registry key ' + registryKey + (gone ? ' removed' : ' STILL PRESENT') +
        (same ? '; NativeMessagingHosts is as before' : '; NativeMessagingHosts differs from before'));
      if (!gone) findings.push('the test registry key could not be removed');
    }
    if (process.argv.includes('--keep')) console.log('kept ' + root);
    else await rm(root, {recursive: true, force: true, maxRetries: 8, retryDelay: 250}).catch(e => console.log('temp folder kept: ' + e.message));
  }
}
process.on('SIGINT', () => cleanup().finally(() => process.exit(130)));

try {
  const directory = await validateWorkspace();
  const existing = reg('query', registryKey);
  // A key left by a killed run of this script points into a temp folder; anything else is not ours.
  assert(existing === null || existing.includes('\\ewer-e2e-'), registryKey + ' already exists and is not from this script');
  if (existing !== null) reg('delete', registryKey, '/f');
  parentExisted = reg('query', registryParent) !== null;
  registryBefore = reg('query', registryParent, '/s');
  assert(reg('add', registryKey, '/ve', '/t', 'REG_SZ', '/d', at(HOST + '.json'), '/f') !== null, 'cannot register the test host');
  registered = true;

  server = createHttp((req, res) => {
    res.writeHead(200, {'content-type': 'text/html; charset=utf-8'});
    res.end('<!doctype html><title>E2E shop</title><link rel=icon href="data:,"><h1>E2E shop</h1>' +
      '<button onclick="document.title=\'Greeted\';this.textContent=\'Hello from e2e\'">Greet</button>');
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const page = 'http://127.0.0.1:' + server.address().port + '/shop';

  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(EWER_|CLAUDE|CODEX|OPENAI|ANTHROPIC)/i.test(k)));
  browser = spawn(chromium, ['--headless=new', '--window-size=1280,800', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, '--load-extension=' + extension, '--lang=en-US',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-pings',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', 'about:blank'], {env, stdio: 'ignore'});
  const active = await until(() => readFile(join(profile, 'DevToolsActivePort'), 'utf8'), 'Chromium failed to start');
  const [debugPort, path] = active.trim().split(/\r?\n/);
  socket = new WebSocket('ws://127.0.0.1:' + debugPort + path);
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = fail; });
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id) { pending.get(message.id)?.(message); pending.delete(message.id); } else onEvent(message);
  };
  await cdp('Target.setDiscoverTargets', {discover: true, filter: [{}]});
  await attach(await findTarget(base + 'background/worker.js', 'Extension worker missing'));

  const first = (await targets()).find(t => t.type === 'page');
  const userTab = (await cdp('Target.attachToTarget', {targetId: first.targetId, flatten: true})).sessionId;
  await cdp('Page.navigate', {url: page}, userTab);
  await until(() => evaluate(userTab, 'document.title==="E2E shop"'), 'user page did not load');

  // -------------------------------------------------------------- popup
  popup = await openPopup();
  await evaluate(popup.session, 'chrome.storage.local.set({workspaces:[' +
    q({id: 'e2e-ws', name: 'work space', path: directory.path, identity: directory.identity}) + ']})');
  const popupText = () => evaluate(popup.session, 'document.body.innerText');
  assert.match(await popupText(), /Not connected[\s\S]*Connect this profile/i);
  await screenshot('01-popup-offline', popup.session);
  assert.equal(processes().filter(p => /ewer-browser/i.test(p.name)).length, 0);
  await click(popup.session, '#toggle');
  await until(async () => await evaluate(popup.session, 'document.querySelector("#status").textContent==="Connected"'),
    async () => 'popup did not connect: ' + await popupText());
  assert.equal(processes().filter(p => p.name === 'ewer-browser.exe').length, 1, 'exactly one host runs');
  await screenshot('02-popup-connected', popup.session);
  pass('popup connects the profile to the real native host');

  // -------------------------------------------------------------- side panel
  await click(popup.session, '#chat');
  const panelTarget = await findTarget(base + 'panel/panel.html', 'Open agent chat did not open the side panel');
  panel = await attach(panelTarget);
  await until(() => ui('typeof chat === "object" && !!chat && document.body.classList.contains("online")'), 'panel did not connect');
  await cdp('Emulation.setDeviceMetricsOverride', {width: 376, height: 720, deviceScaleFactor: 1, mobile: false}, panel);
  await watchPort();
  await until(() => ui('document.querySelectorAll("#agent option").length===2 && !document.querySelector("#input").disabled'), 'agents not listed');
  assert.deepEqual(await ui('[...document.querySelector("#agent").options].map(o=>[o.value,o.textContent])'),
    [['claude', 'Claude Code'], ['codex', 'Codex']]);
  assert.equal(await textOf('#status-text'), 'Connected');
  await until(async () => (await textOf('#target-tab')).includes('/shop'), 'target tab does not show the user page');
  await screenshot('03-panel-connected');
  pass('Open agent chat opens the side panel: connected, both CLIs listed, user tab targeted');

  // -------------------------------------------------------------- a browser turn
  const browse = await ask('e2e:browse click Greet');
  assert.deepEqual(servers(browse), ['ewer-browser']);
  assert(browse.args.includes('--strict-mcp-config'));
  assert.equal(flag(browse, '--tools'), '');
  assert(flag(browse, '--allowedTools').split(',').every(t => t.startsWith('mcp__ewer-browser__')));
  assert.match(browse.prompt, /\[Browser\][\s\S]*current tab[\s\S]*\[User\]\ne2e:browse/);
  assert(browse.browser?.every(step => !step.error), JSON.stringify(browse.browser));
  assert.equal(await evaluate(userTab, 'document.title'), 'Greeted', 'the browser tool did not act on the user page');
  assert.match(await textOf('#log'), /e2e:browse click Greet[\s\S]*Ran 2 steps[\s\S]*Clicked Greet on the page[\s\S]*haiku/);
  await click(panel, '.steps-head');
  assert.match(await textOf('.steps-list'), /Read page[\s\S]*Click[\s\S]*Greet/);
  await screenshot('04-panel-turn');
  assert.deepEqual(spawned().filter(p => !isHost(p)), [], 'processes left after a turn');
  pass('browser turn: CLI -> ewer-browser MCP -> host -> extension -> page, rendered in the panel');

  // -------------------------------------------------------------- MCP servers
  await openSheet('mcp');
  assert.match(await textOf('#sheet-list'), /No workspace selected/);
  await click(panel, '#sheet-tabs [data-scope=global]');
  assert.deepEqual((await rows('#sheet-list .server')).sort(),
    ['broken', 'fixture', 'hanger', 'remote', 'unused'].map(n => 'global:' + n));
  for (const name of ['broken', 'fixture', 'hanger', 'remote', 'unused']) assert.equal(await status('global:' + name), 'off');
  assert.equal(mcpRuns().length, 0, 'listing the library started a server');
  await click(panel, card('global:fixture') + ' [data-focus="details:global:fixture"]');
  assert.match(await textOf(card('global:fixture') + ' .server-detail'), /e2e-mcp ok fixture --api-key \[redacted\] --token=\[redacted\]/);
  await toggle('global:fixture');
  await reaches('global:fixture', 'connected');
  assert.match(await textOf(card('global:fixture')), /Connected · 3 tools/);
  await click(panel, '[data-focus="tools:global:fixture"]');
  assert.match(await textOf(card('global:fixture') + ' .server-tools'), /fixture_search\s+fixture_read\s+\[redacted\]/);
  assert.equal(mcpRuns('fixture').length, 1);
  assert.equal(mcpRuns('fixture')[0].env.FIXTURE_TOKEN, 'e2esecret-environment-value');
  assert.equal(mcpRuns('fixture')[0].env.EWER_BROWSER_TOKEN, undefined, 'the probe got the bridge token');
  await screenshot('05-mcp-connected');
  await toggle('global:broken');
  await reaches('global:broken', 'failed');
  await click(panel, '[data-focus="retry:global:broken"]');
  await until(() => mcpRuns('broken').length === 2, 'Retry did not start the server again');
  await reaches('global:broken', 'failed');
  await toggle('global:remote');
  await reaches('global:remote', 'unchecked');
  assert.match(await textOf(card('global:remote')), /On · checked by the agent/);
  await click(panel, '[data-focus="details:global:remote"]');
  await screenshot('06-mcp-failed-remote');
  await secretsAbsent('MCP sheet');
  await toggle('global:broken');
  await reaches('global:broken', 'off');
  await toggle('global:remote');
  await reaches('global:remote', 'off');
  assert.equal(mcpRuns('unused').length + mcpRuns('hanger').length, 0, 'a server that was never enabled ran');
  await until(() => spawned().every(isHost), 'a probe left processes behind', 10000);
  await closeSheet();
  assert.equal(await ui('document.activeElement.id'), 'open-mcp', 'focus did not return to the MCP button');
  pass('MCP sheet lists fixtures, toggle probes and shows 3 tools; failed, retry and HTTP states');

  const withServer = await ask('use the fixture');
  assert.deepEqual(servers(withServer), ['ewer-browser', 'fixture']);
  assert.equal(withServer.config.mcpServers.fixture.env.FIXTURE_TOKEN, 'e2esecret-environment-value');
  assert(flag(withServer, '--allowedTools').split(',').includes('mcp__fixture'));
  assert.equal(withServer.servers.fixture.tools?.length, 3, JSON.stringify(withServer.servers));
  assert(!withServer.args.join(' ').includes('e2esecret'), 'a secret is on the Claude command line');
  assert(!existsSync(withServer.configPath), 'the per-turn config still exists');
  assert.equal(withServer.session, browse.session ?? 'claude-session-' + browse.pids[0], 'the second turn did not resume');
  await secretsAbsent('turn with a server');
  pass('the CLI received exactly the enabled server (plus ewer-browser), config removed afterwards, session resumed');

  // The definition changes on disk, as after a git pull, and the user sends without rescanning.
  claudeConfig.mcpServers.fixture.args.push('--changed');
  await put(join(claudeHome, '.claude.json'), claudeConfig);
  const probes = mcpRuns('fixture').length;
  const stale = await ask('after the edit');
  assert.deepEqual(servers(stale), ['ewer-browser'], 'a changed definition ran');
  assert(!flag(stale, '--allowedTools').includes('mcp__fixture'));
  assert.equal(mcpRuns('fixture').length, probes, 'a changed definition was started');
  assert.match(await textOf('#log'), /MCP server "fixture" changed since you turned it on\. Review it in MCP servers\./);
  await openSheet('mcp', 'global');
  await wait(800);
  const reviewed = await status('global:fixture'), shown = await textOf(card('global:fixture'));
  await screenshot('07-mcp-after-notice');
  expect(reviewed === 'changed', 'After the notice "changed since you turned it on. Review it in MCP servers", the sheet still shows the old ' +
    'definition as "' + shown.replace(/\s+/g, ' ') + '" with the switch ' + (await checked('global:fixture') === 'true' ? 'on' : 'off') +
    ' until the library is rescanned (apps/extension/src/background/chat.js handles the notice without invalidating the library)');
  await click(panel, '#sheet-refresh');
  await reaches('global:fixture', 'changed');
  assert.equal(await checked('global:fixture'), 'false');
  assert.match(await textOf(card('global:fixture')), /Changed since you turned it on[\s\S]*--changed/);
  assert.equal(mcpRuns('fixture').length, probes, 'rescan probed a changed server');
  await screenshot('08-mcp-changed');
  await closeSheet();
  const after = await ask('after rescanning');
  assert.deepEqual(servers(after), ['ewer-browser']);
  await openSheet('mcp', 'global');
  await toggle('global:fixture');
  await reaches('global:fixture', 'connected');
  await closeSheet();
  assert.deepEqual(servers(await ask('after reviewing')), ['ewer-browser', 'fixture']);
  pass('edited definition: not passed before or after rescan, shows Changed, runs again only after re-enabling');

  // -------------------------------------------------------------- skills
  await openSheet('skills', 'global');
  assert.deepEqual(await ui('[...document.querySelectorAll(".skill-item code")].map(n=>n.textContent)'), ['/e2e-both', '/e2e-global']);
  await click(panel, '#sheet-query');
  await cdp('Input.insertText', {text: 'global fix'}, panel);
  await until(async () => await ui('document.querySelectorAll(".skill-item").length') === 1, 'skill search did not filter');
  await screenshot('09-skills');
  await click(panel, '[data-focus="insert:global:e2e-global"]');
  await until(async () => !await sheetOpen(), 'insert did not close the sheet');
  assert.equal(await ui('document.querySelector("#input").value'), '/e2e-global ');
  assert.equal(await ui('document.activeElement.id'), 'input');
  await cdp('Input.insertText', {text: 'tidy the cart'}, panel);
  const beforeSkill = turnFiles().length;
  await press(panel, 'Enter');
  await until(() => turnFiles().length > beforeSkill && readRecord(turnFiles().at(-1)).done && idle(), 'inserted skill was not sent', 60000);
  await until(idle, 'skill turn stayed busy');
  const inserted = readRecord(turnFiles().at(-1));
  assert.match(inserted.prompt, /^\[Skill: e2e-global\]\nSkill folder: .*e2e-global\n[\s\S]*BODY-OF-e2e-global[\s\S]*\[Browser\]\n[\s\S]*\[User\]\ntidy the cart$/);
  assert.match(await textOf('#log'), /\/e2e-global tidy the cart/);
  // Typed by hand: the slash menu offers the skill, Enter completes it, Enter again sends it.
  await type('/e2e-gl');
  await until(async () => (await textOf('#slash-menu')).includes('/e2e-global'), 'slash menu does not offer the skill');
  await press(panel, 'Enter');
  assert.equal(await ui('document.querySelector("#input").value'), '/e2e-global ');
  const bareCount = turnFiles().length, bareEnds = await ends();
  await press(panel, 'Enter');
  await until(async () => turnFiles().length > bareCount && readRecord(turnFiles().at(-1)).done && await ends() > bareEnds, 'bare skill not sent', 60000);
  assert.match(readRecord(turnFiles().at(-1)).prompt, /\[Skill: e2e-global\][\s\S]*\[User\]\nRun this skill\.$/);
  assert.match((await ask('/e2e-both now')).prompt, /Global copy[\s\S]*\[User\]\nnow$/);
  const errorsBefore = await ui('document.querySelectorAll(".error-row").length'), turnsBefore = turnFiles().length;
  await type('/e2e-ws please');
  await press(panel, 'Enter');
  await until(async () => await ui('document.querySelectorAll(".error-row").length') > errorsBefore, 'unknown skill gave no error');
  assert.match(await textOf('#log'), /This command is unavailable for the current agent/);
  assert.equal(turnFiles().length, turnsBefore, 'a workspace skill ran in a browser chat');
  pass('skill insert, typed /skill and slash menu deliver SKILL.md to the CLI; unknown names are refused');

  // -------------------------------------------------------------- history, with a Codex chat
  await pick('#model', 'sonnet');
  const lastA = await ask('last message of chat A');
  const chatA = await ui('({id:chat.id,session:chat.session,count:chat.messages.length})');
  await click(panel, '#new');
  await until(() => ui('chat.id!==' + q(chatA.id) + ' && chat.messages.length===0 && !panelState.workspacePending'), 'New chat did not open');
  await pick('#agent', 'codex');
  await until(() => ui('chat.model==="gpt-e2e"'), 'codex model not selected');
  await openSheet('mcp', 'global');
  await until(async () => (await rows('#sheet-list .server')).includes('global:cx'), 'codex servers not listed');
  assert.deepEqual((await rows('#sheet-list .server')).sort(), ['global:cx', 'global:cxargs', 'global:cxhttp']);
  for (const name of ['cx', 'cxhttp', 'cxargs']) {
    await toggle('global:' + name);
    await reaches('global:' + name, name === 'cxhttp' ? 'unchecked' : 'connected');
  }
  await secretsAbsent('Codex MCP sheet');
  await closeSheet();
  // Sent while the library is still loading for the new agent, if the panel has not asked yet.
  await pick('#agent', 'claude');
  await pick('#agent', 'codex');
  const codex = await ask('/e2e-shared with codex');
  assert.equal(codex.agent, 'codex');
  assert.match(codex.prompt, /\[Skill: e2e-shared\][\s\S]*BODY-OF-e2e-shared[\s\S]*\[User\]\nwith codex$/);
  assert.deepEqual(servers(codex), ['cx', 'cxhttp', 'ewer-browser']);
  assert(!codex.args.join(' ').includes('e2esecret'), 'a secret is on the Codex command line: ' + codex.args.join(' '));
  assert(codex.args.includes('--ignore-user-config'));
  assert.equal(codex.environment.CX_TOKEN, 'e2esecret-codex-env');
  assert(Object.values(codex.environment).includes('e2esecret-codex-header'), 'header value was not forwarded');
  assert.equal(codex.servers.cx.tools?.length, 2, JSON.stringify(codex.servers));
  assert.equal(codex.servers['ewer-browser'].tools?.length > 5, true, JSON.stringify(codex.servers));
  assert.equal(mcpRuns('cx').at(-1).env.CX_TOKEN, 'e2esecret-codex-env');
  assert.match(await textOf('#log'), /MCP server "cxargs" was skipped\. Its command or URL contains a secret/);
  await cdp('Page.navigate', {url: page}, userTab);
  await until(() => evaluate(userTab, 'document.title==="E2E shop"'), 'user page did not reload');
  const codexBrowse = await ask('e2e:browse with codex');
  assert(codexBrowse.browser?.every(step => !step.error), JSON.stringify(codexBrowse.browser));
  assert.equal(await evaluate(userTab, 'document.title'), 'Greeted', 'Codex did not act on the user page');
  assert.equal(codexBrowse.session, codex.session ?? 'codex-session-' + codex.pids[0]);
  await secretsAbsent('Codex turns');
  const chatB = await ui('chat.id');
  pass('Codex turn: chosen servers only, secrets via environment, secret-in-argument server skipped, skill delivered');

  await openSheet('history');
  await until(async () => await ui('document.querySelectorAll(".chat-item").length') === 2, 'history does not list both chats');
  assert.match(await textOf('#sheet-list'), /Today[\s\S]*Current/i);
  await screenshot('10-history');
  await click(panel, '#sheet-query');
  await cdp('Input.insertText', {text: 'e2e:browse click'}, panel);
  await until(async () => await ui('document.querySelectorAll(".chat-item").length') === 1, 'history search did not filter');
  await click(panel, '[data-focus="open:' + chatA.id + '"]');
  await until(() => ui('chat.id===' + q(chatA.id) + ' && !panelState.workspacePending'), 'old chat did not open');
  assert.deepEqual(await ui('[chat.agent,chat.model,chat.session,chat.messages.length]'), ['claude', 'sonnet', chatA.session, chatA.count]);
  assert.match(await textOf('#log'), /e2e:browse click Greet[\s\S]*last message of chat A/);
  const resumed = await ask('follow up in the old chat');
  assert.equal(resumed.session, chatA.session, 'the reopened chat did not resume its CLI session');
  assert.equal(flag(resumed, '--model'), 'sonnet');
  assert.notEqual(resumed.chat, codex.chat);
  assert.equal(resumed.chat, lastA.chat);
  await openSheet('history');
  // The delete button appears when the pointer is over the row.
  await pointAt(panel, '[data-focus="open:' + chatB + '"]');
  await click(panel, '[data-focus="delete:' + chatB + '"]');
  await click(panel, '[data-focus="confirm:' + chatB + '"]');
  await until(async () => await ui('document.querySelectorAll(".chat-item").length') === 1, 'deleted chat still listed');
  await until(() => ui('chrome.storage.local.get(null).then(d=>!d[' + q('history:' + chatB) + '] && !d.history.some(h=>h.id===' + q(chatB) + '))'),
    'deleted chat still stored');
  await closeSheet();
  pass('history: new chat, search, reopen restores messages, agent, model and CLI session; delete removes the body');

  // -------------------------------------------------------------- stop
  const beforeHang = new Set(turnFiles());
  await type('e2e:hang');
  await press(panel, 'Enter');
  const hangFile = await until(() => turnFiles().find(f => !beforeHang.has(f) && readRecord(f).hanging), 'long turn did not start', 40000);
  const hang = readRecord(hangFile);
  await until(() => ui('!!document.querySelector(".steps.running")'), 'running step not shown');
  assert.equal(await textOf('#status-text'), 'Agent is working…');
  assert(turnConfigs().length === 1, 'expected one per-turn config while running');
  const running = spawned().map(p => p.pid);
  assert(hang.pids.every(pid => running.includes(pid)), 'expected the CLI, its servers and its child to run');
  await openSheet('mcp', 'global');
  assert.equal(await ui('[...document.querySelectorAll(".server .switch")].every(s=>s.disabled)'), true, 'switches enabled while running');
  await closeSheet();
  await openSheet('history');
  assert.equal(await ui('[...document.querySelectorAll(".chat-open")].every(s=>s.disabled)'), true, 'history open enabled while running');
  await closeSheet();
  await screenshot('11-running');
  await click(panel, '#stop');
  await until(idle, 'Stop did not end the turn', 15000);
  await until(async () => /Stopped\./.test(await textOf('#log')), 'no Stopped notice');
  await until(() => spawned().every(isHost), () => 'processes survived Stop: ' + spawned().filter(p => !isHost(p)).map(p => p.command).join(' | '), 10000);
  assert.deepEqual(turnConfigs(), [], 'per-turn config left after Stop');
  assert.deepEqual(servers(await ask('after stop')), ['ewer-browser', 'fixture']);
  pass('Stop ends the CLI, its MCP servers and children, removes the config; the next turn works');

  // -------------------------------------------------------------- workspace
  await click(panel, '#workspace-toggle');
  await click(panel, '[data-workspace-id="e2e-ws"]');
  await until(() => ui('document.querySelector("#workspace-confirm").open'), async () => 'no confirmation: ' + await textOf('#workspace-notice'));
  await screenshot('12-workspace-confirm');
  await click(panel, '#workspace-accept');
  await until(() => ui('chat.workspaceId==="e2e-ws" && !panelState.workspacePending && !document.querySelector("#input").disabled'),
    async () => 'workspace chat did not open: ' + await textOf('#workspace'));
  assert.match(await textOf('#workspace'), /work space\s+Full CLI access · No approval prompts/);
  await openSheet('mcp', 'workspace');
  await until(async () => (await rows('#sheet-list .server')).length === 2, async () => 'workspace servers: ' + await textOf('#sheet-list'));
  assert.deepEqual((await rows('#sheet-list .server')).sort(), ['workspace:local-only', 'workspace:ws-tools']);
  assert.match(await textOf('#sheet-source'), /\.mcp\.json/);
  assert.equal(await status('workspace:ws-tools'), 'off', 'a workspace server was on without consent');
  await toggle('workspace:ws-tools');
  await reaches('workspace:ws-tools', 'connected');
  assert.equal(mcpRuns('ws-tools').at(-1).cwd.toLowerCase(), workspace.toLowerCase());
  await screenshot('13-workspace-mcp');
  await secretsAbsent('workspace MCP sheet');
  await closeSheet();
  await openSheet('skills', 'workspace');
  assert.deepEqual(await ui('[...document.querySelectorAll(".skill-item code")].map(n=>n.textContent)'), ['/e2e-both', '/e2e-ws']);
  await screenshot('14-workspace-skills');
  await click(panel, '[data-focus="insert:workspace:e2e-ws"]');
  assert.equal(await ui('document.querySelector("#input").value'), '/e2e-ws ');
  await cdp('Input.insertText', {text: 'e2e:write the file'}, panel);
  const beforeWs = new Set(turnFiles()), wsEnds = await ends();
  await press(panel, 'Enter');
  const wsFile = await until(() => turnFiles().find(f => !beforeWs.has(f) && readRecord(f).done),
    async () => 'workspace turn did not run: ' + (await textOf('#log')) + (await textOf('#workspace')), 60000);
  await until(async () => await idle() && await ends() > wsEnds, 'workspace turn did not finish');
  const coding = readRecord(wsFile);
  assert.equal(coding.cwd.toLowerCase(), workspace.toLowerCase());
  assert.equal(flag(coding, '--permission-mode'), 'bypassPermissions');
  assert.deepEqual(servers(coding), ['ewer-browser', 'fixture', 'ws-tools']);
  assert.match(coding.prompt, /\[Skill: e2e-ws\][\s\S]*BODY-OF-e2e-ws[\s\S]*\[User\]\ne2e:write the file$/);
  assert.equal(coding.session, null, 'the workspace chat resumed a browser session');
  assert.equal(await readFile(join(workspace, 'e2e-output.txt'), 'utf8'), 'written by the fake agent');
  await click(panel, '.steps-head');
  assert.match(await textOf('#log'), /Edit file[\s\S]*e2e-output\.txt[\s\S]*Wrote e2e-output\.txt/);
  await screenshot('15-workspace-turn');
  assert.match((await ask('/e2e-both here')).prompt, /Workspace copy/);
  wsConfig.mcpServers['ws-tools'].args.push('--pulled');
  await put(join(workspace, '.mcp.json'), wsConfig);
  const runsBefore = mcpRuns('ws-tools').length;
  const pulled = await ask('after git pull');
  assert.deepEqual(servers(pulled), ['ewer-browser', 'fixture'], 'a pulled workspace definition ran');
  assert.equal(mcpRuns('ws-tools').length, runsBefore);
  assert.match(await textOf('#log'), /"ws-tools" changed since you turned it on/);
  await openSheet('mcp', 'workspace');
  await click(panel, '#sheet-refresh');
  await reaches('workspace:ws-tools', 'changed');
  await closeSheet();
  await secretsAbsent('workspace turns');
  pass('workspace: validated and confirmed through the UI, workspace MCP and skills tabs, coding turn in the folder, pulled change blocked');

  // -------------------------------------------------------------- disconnect with work running
  await openSheet('mcp', 'global');
  await toggle('global:hanger');
  await reaches('global:hanger', 'checking');
  await until(() => mcpRuns('hanger').length === 1, 'the hanging probe did not start');
  await closeSheet();
  const beforeLast = new Set(turnFiles());
  await type('e2e:hang again');
  await press(panel, 'Enter');
  // The enabled hanging server also stalls the fake CLI's own start, so wait for its processes.
  await until(() => mcpRuns('hanger').length === 2, 'the turn did not start the hanging server', 30000);
  assert(turnConfigs().length === 1);
  popup = await openPopup();
  await click(popup.session, '#toggle');
  await until(() => evaluate(popup.session, 'document.querySelector("#status").textContent==="Not connected"'), 'popup did not disconnect');
  await until(() => spawned().length === 0, () => 'processes survived Disconnect: ' + spawned().map(p => p.name + ' ' + p.command).join(' | '), 15000);
  assert.deepEqual(turnConfigs(), [], 'per-turn config left after Disconnect');
  await cdp('Target.closeTarget', {targetId: popup.targetId});
  await until(() => ui('!document.body.classList.contains("online") && !document.querySelector("#offline").hidden'), 'panel did not go offline');
  assert.match(await textOf('#log'), /The turn stopped because Ewer Browser disconnected\./);
  await screenshot('16-offline');
  pass('Disconnect during a hanging probe and turn leaves no host, probe, CLI or MCP process and no config');

  await click(panel, '#connect');
  await until(() => ui('document.body.classList.contains("online") && !panelState.workspacePending && !document.querySelector("#input").disabled'),
    async () => 'panel Connect did not reconnect: ' + await textOf('#stage'));
  assert.equal(await ui('chat.workspaceId'), 'e2e-ws');
  await openSheet('mcp', 'global');
  await reaches('global:fixture', 'connected');
  await toggle('global:hanger');
  await reaches('global:hanger', 'off');
  await closeSheet();
  assert.deepEqual(servers(await ask('after reconnecting')), ['ewer-browser', 'fixture']);
  pass('panel Connect reconnects; enabled servers and the workspace chat survive');

  // -------------------------------------------------------------- an agent repeating a secret
  // Last, because a leak would leave the secret in the panel and its storage.
  await secretsAbsent('before the echo turns');
  await ask('e2e:echo whole');
  assert.match(await textOf('#log'), /The token is \[redacted\]\./);
  await secretsAbsent('a secret repeated in one block');
  await ask('e2e:echo split');
  await wait(800);
  const leaked = await ui('(async()=>document.querySelector("#log").innerText.includes("e2esecret-environment-value") || ' +
    'JSON.stringify(await chrome.storage.local.get(null)).includes("e2esecret-environment-value"))()');
  expect(!leaked, 'A secret an agent streams in two text deltas is shown in the panel and saved in chrome.storage ' +
    '(src/chat.rs:411-413 scrubs each event on its own; Claude streams replies as small deltas)');
  await ask('e2e:echo long');
  const clipped = await ui('[...document.querySelectorAll("#log details.step pre")].at(-1)?.textContent ?? ""');
  const fragment = /\.{385}(e2esecret[\w-]*)/.exec(clipped)?.[1];
  expect(!fragment, 'Part of a secret ("' + fragment + '" of the fixture token) survives in a tool result: the host clips to 400 bytes ' +
    'before it scrubs (src/agents.rs:180 clips, src/chat.rs:411-413 scrubs afterwards; Codex path src/agents.rs:461,487 and inputs :595)');

  popup = await openPopup();
  await click(popup.session, '#toggle');
  await until(() => spawned().length === 0, 'processes survived the final Disconnect', 15000);

  // The error watch must see an error before its silence means anything.
  const worker = await attach(await findTarget(base + 'background/worker.js', 'Extension worker missing'));
  for (const session of [worker, panel, popup.session]) await evaluate(session, 'console.error("e2e-canary"); 1');
  await until(() => consoleProblems.filter(p => p.includes('e2e-canary')).length === 3, 'the console watch missed a canary', 5000);
  const errors = [...new Set(consoleProblems.filter(p => !p.includes('e2e-canary')))];
  expect(!errors.length, 'console or service worker errors:\n       ' + errors.join('\n       '));
  if (!errors.length) pass('no console or service worker errors or warnings in the worker, popup or panel (' +
    [...new Set(logs.map(l => l.label).filter(l => /\.(js|html)$/.test(l)))].join(', ') + ')');
} catch (error) {
  findings.push('run stopped: ' + (error.stack || error.message));
  console.log('FAIL ' + (error.stack || error.message));
  if (panel) await screenshot('failure').catch(() => {});
  if (consoleProblems.length) console.log('console:\n  ' + [...new Set(consoleProblems)].join('\n  '));
} finally {
  await cleanup();
}
console.log('\n' + passed.length + ' checks passed, ' + findings.length + ' problems');
for (const finding of findings) console.log('- ' + finding);
process.exitCode = findings.length ? 1 : 0;
