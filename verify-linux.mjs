// End-to-end check of the Linux install with a stand-in Cursor CLI: install.sh into a
// temporary home, a disposable headless Chromium with the installed extension and native
// host, a workspace chat from the side panel whose agent uses the real browser MCP server,
// the MCP switches and Stop.
//
// Usage: cargo build && node verify-linux.mjs      Linux only. No network, no real agent CLI.
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import {chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from './test-chromium.mjs';

const repo = fileURLToPath(new URL('.', import.meta.url));
const root = await mkdtemp(join(tmpdir(), 'ewer-linux-'));
const home = join(root, 'home'), bin = join(root, 'bin'), release = join(root, 'release');
const project = join(home, 'work', 'storefront'), profile = join(home, '.config', 'chromium');
const app = join(home, '.local', 'share', 'ewer-browser', 'app');
for (const folder of [bin, release, join(project, '.cursor'), profile]) await mkdir(folder, {recursive: true});

// Stands in for Cursor CLI. Like Cursor, it starts the plugin's MCP server with only a few
// variables of its own plus those the plugin names.
await writeFile(join(bin, 'cursor-agent'), `#!/usr/bin/env node
const fs = require('fs'), path = require('path'), {spawn} = require('child_process');
const args = process.argv.slice(2);
const say = message => process.stdout.write(JSON.stringify(message) + '\\n');
if (args[0] === 'models') { console.log('auto - Auto\\ngpt-9-low - Low\\ngpt-9-high - High'); process.exit(0); }
if (args[0] === 'mcp') {
  const file = path.join(process.cwd(), 'mcp-state');
  if (args[1] === 'list') console.log('search: ' + (fs.existsSync(file) ? 'ready' : 'disabled'));
  else if (args[1] === 'enable') fs.writeFileSync(file, '');
  else fs.rmSync(file, {force: true});
  process.exit(0);
}
const prompt = fs.readFileSync(0, 'utf8');
const done = () => say({type: 'result', subtype: 'success', is_error: false, duration_ms: 5, session_id: 's1'});
say({type: 'system', subtype: 'init', session_id: 's1', model: 'Auto'});
if (prompt.includes('hang')) {
  const child = spawn('sleep', ['600']);
  fs.writeFileSync('child.pid', String(child.pid));
  setInterval(() => {}, 1000);
} else {
  const plugin = args[args.indexOf('--plugin-dir') + 1];
  const server = JSON.parse(fs.readFileSync(path.join(plugin, 'mcp.json'))).mcpServers['ewer-browser'];
  const env = {HOME: process.env.HOME, PATH: process.env.PATH};
  for (const [name, value] of Object.entries(server.env)) env[name] = value.replace(/\\$\\{env:(\\w+)\\}/g, (_, n) => process.env[n]);
  const mcp = spawn(server.command, server.args, {env, stdio: ['pipe', 'pipe', 'inherit']});
  const url = /http:\\S+/.exec(prompt.split('[User]').pop())[0];
  let text = '';
  mcp.stdout.on('data', data => {
    text += data;
    let end;
    while ((end = text.indexOf('\\n')) >= 0) {
      const reply = JSON.parse(text.slice(0, end)); text = text.slice(end + 1);
      if (reply.id !== 2) continue;
      const call = {mcpToolCall: {args: {providerIdentifier: 'plugin-ewer-ewer-browser', toolName: 'open_tab', args: {url}}}};
      say({type: 'tool_call', subtype: 'started', call_id: 'c1', tool_call: call});
      call.mcpToolCall.result = {success: {isError: !!reply.result?.isError, content: [{text: {text: reply.result?.content?.[0]?.text ?? JSON.stringify(reply)}}]}};
      say({type: 'tool_call', subtype: 'completed', call_id: 'c1', tool_call: call});
      say({type: 'assistant', timestamp_ms: 1, message: {content: [{type: 'text', text: 'Opened the page.'}]}});
      mcp.stdin.end();
      done();
    }
  });
  const send = message => mcp.stdin.write(JSON.stringify(message) + '\\n');
  send({jsonrpc: '2.0', id: 1, method: 'initialize', params: {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'fake', version: '1'}}});
  send({jsonrpc: '2.0', id: 2, method: 'tools/call', params: {name: 'open_tab', arguments: {url}}});
}
`);
await chmod(join(bin, 'cursor-agent'), 0o755);
await writeFile(join(project, '.cursor', 'mcp.json'), JSON.stringify({mcpServers: {search: {command: 'node', args: ['search.js']}}}));

// Only what a desktop session would pass; the stand-ins are on PATH only while installing.
const base = {HOME: home, LANG: 'C.UTF-8'};
await cp(join(repo, 'target', 'debug', 'ewer-browser'), join(release, 'ewer-browser'));
for (const file of ['README.md', 'deployment.sh', 'install.sh', 'uninstall.sh']) await cp(join(repo, file), join(release, file));
await cp(join(repo, 'extension'), join(release, 'extension'), {recursive: true});
execFileSync('bash', [join(release, 'install.sh')], {env: {...base, PATH: bin + ':' + process.env.PATH}, stdio: 'inherit'});

const site = createServer((request, response) => response.end('<!doctype html><title>Shop</title><button>Greet</button>')).listen(0, '127.0.0.1');
await new Promise(resolve => site.once('listening', resolve));
const origin = 'http://127.0.0.1:' + site.address().port;
const port = String(20000 + process.pid % 20000);
const browser = spawn(chromium, ['--headless=new', '--window-size=1280,800', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=0', '--user-data-dir=' + profile, '--load-extension=' + join(app, 'extension'), 'about:blank'],
  {stdio: 'ignore', env: {...base, PATH: '/usr/bin:/bin', EWER_BROWSER_PORT: port}});
const pass = text => console.log('PASS', text);
let socket;
try {
  const until = async (check, what, timeout = 30000) => {
    const deadline = Date.now() + timeout;
    let last;
    do {
      try { const value = await check(); if (value) return value; } catch (error) { last = error.message; }
      await wait(100);
    } while (Date.now() < deadline);
    throw Error('Timed out: ' + what + (last ? ': ' + last : ''));
  };
  const active = await until(() => readFile(join(profile, 'DevToolsActivePort'), 'utf8'), 'Chromium did not start');
  const [debugPort, path] = active.trim().split(/\r?\n/);
  socket = new WebSocket('ws://127.0.0.1:' + debugPort + path);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const pending = new Map();
  let next = 0;
  socket.onmessage = event => { const message = JSON.parse(event.data); pending.get(message.id)?.(message); pending.delete(message.id); };
  const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++next;
    pending.set(id, m => m.error ? reject(Error(method + ': ' + m.error.message)) : resolve(m.result));
    socket.send(JSON.stringify({id, method, params, sessionId}));
  });
  const evaluate = async (session, expression) => {
    const {result, exceptionDetails} = await cdp('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true, userGesture: true}, session);
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const {key} = JSON.parse(await readFile(join(app, 'extension', 'manifest.json'), 'utf8'));
  const id = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32)
    .replace(/[0-9a-f]/g, c => String.fromCharCode(97 + parseInt(c, 16)));
  const open = async page => {
    const {targetId} = await cdp('Target.createTarget', {url: 'chrome-extension://' + id + '/' + page});
    const {sessionId} = await cdp('Target.attachToTarget', {targetId, flatten: true});
    await until(() => evaluate(sessionId, 'document.readyState === "complete"'), page);
    return sessionId;
  };
  await until(async () => (await cdp('Target.getTargets')).targetInfos.some(t => t.url.startsWith('chrome-extension://' + id)), 'extension');

  const popup = await open('popup.html');
  await until(() => evaluate(popup, 'document.querySelector("#toggle").disabled === false'), 'popup');
  await evaluate(popup, 'document.querySelector("#toggle").click()');
  await until(() => evaluate(popup, 'document.querySelector("#status").textContent === "Connected"'), 'the popup did not connect');
  pass('Chromium finds the installed native host and connects');

  const panel = await open('panel.html');
  const ui = expression => evaluate(panel, expression);
  const type = (selector, value) => ui(`(() => { const node = document.querySelector(${JSON.stringify(selector)});
    node.value = ${JSON.stringify(value)}; node.dispatchEvent(new Event('input')); })()`);
  await until(() => ui('connected && !document.querySelector("#workspace-path-form").hidden'), 'panel did not connect');
  await ui('document.querySelector("#workspace-toggle").click()');
  await type('#workspace-path', '~/work/storefront');
  await until(() => ui('!document.querySelector("#workspace-path").disabled'), 'path entry');
  await ui('document.querySelector("#workspace-path-form").requestSubmit()');
  await until(() => ui('document.querySelector("#workspace-name").textContent === "storefront"'), 'folder not added');
  pass('a typed ~ path becomes the workspace');

  await until(() => ui('[...document.querySelector("#agent").options].some(o => o.value === "cursor")'), 'Cursor not offered');
  await ui('(s => { s.value = "cursor"; s.dispatchEvent(new Event("change")); })(document.querySelector("#agent"))');
  await until(() => ui('[...document.querySelector("#model").options].map(o => o.value).join() === "auto,gpt-9"'), 'Cursor models');
  const send = async text => {
    await until(() => ui('!document.querySelector("#input").disabled'), 'composer');
    await type('#input', text);
    await ui('document.querySelector("#composer").requestSubmit()');
  };
  await send('open ' + origin + '/shop');
  await until(() => ui('document.querySelector("#log").textContent.includes("Opened the page.") && !chat.running'), 'no reply');
  const messages = await ui('chat.messages');
  const step = messages.find(m => m.role === 'tool');
  assert.deepEqual([step.name, step.state], ['open_tab', 'ok'], JSON.stringify(messages));
  assert((await cdp('Target.getTargets')).targetInfos.some(t => t.url === origin + '/shop'), 'the tab did not open');
  assert.equal(await ui('chat.session'), 's1');
  pass('a workspace turn: CLI -> plugin -> ewer-browser MCP -> host -> extension -> new tab');

  await send('/mcp');
  await until(() => ui('document.querySelectorAll(".server .switch").length === 1'), 'MCP sheet');
  for (const [checked, file] of [['true', true], ['false', false]]) {
    await until(() => ui('!document.querySelector(".server .switch").disabled'), 'switch');
    await ui('document.querySelector(".server .switch").click()');
    await until(() => ui('document.querySelector(".server .switch").getAttribute("aria-checked") === "' + checked + '"'), 'switch ' + checked);
    assert.equal(existsSync(join(project, 'mcp-state')), file);
  }
  await ui('document.querySelector("#sheet-close").click()');
  pass('the MCP switch changes the state Cursor reports');

  await send('hang');
  const child = await until(() => Number(readFileSync(join(project, 'child.pid'), 'utf8')), 'no child process');
  const running = () => {
    try { return !/\) [ZX] /.test(readFileSync('/proc/' + child + '/stat', 'utf8')); } catch { return false; }
  };
  assert(running());
  await ui('document.querySelector("#stop").click()');
  await until(() => ui('!chat.running'), 'Stop did not end the turn');
  await until(() => !running(), 'the child process outlived Stop');
  pass('Stop ends the turn and what it started');
} finally {
  socket?.close();
  browser.kill();
  await new Promise(resolve => browser.exitCode === null ? browser.once('exit', resolve) : resolve());
  site.close();
  site.closeAllConnections();
  await rm(root, {recursive: true, force: true, maxRetries: 10, retryDelay: 200}).catch(() => {});
}
