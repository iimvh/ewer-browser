// End-to-end check of the Linux install with a stand-in Cursor CLI: install.sh into a
// temporary home, a disposable headless Chromium with the installed extension and native
// host, a workspace chat from the side panel whose agent uses the real browser MCP server,
// the MCP switches and Stop.
//
// Usage: cargo build && node tests/e2e/verify-linux.mjs      Linux only. No network, no real agent CLI.
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import {cp, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from '../../tools/lib/test-chromium.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const root = await mkdtemp(join(tmpdir(), 'ewer-linux-'));
const home = join(root, 'home'), bin = join(root, 'bin'), release = join(root, 'release');
const project = join(home, 'work', 'storefront'), profile = join(home, '.config', 'chromium');
const app = join(home, '.local', 'share', 'ewer-browser', 'app');
for (const folder of [bin, release, join(project, '.cursor'), profile]) await mkdir(folder, {recursive: true});

// Stands in for Cursor CLI's Agent Client Protocol server, and uses the browser tools through the
// session's MCP server.
await cp(join(repo, 'tests', 'e2e', 'fixtures', 'fake-cursor-agent.js'), join(bin, 'cursor-agent'));
await writeFile(join(project, '.cursor', 'mcp.json'), JSON.stringify({mcpServers: {search: {command: 'node', args: ['search.js']}}}));

// Only what a desktop session would pass; the stand-ins are on PATH only while installing.
const base = {HOME: home, LANG: 'C.UTF-8'};
await cp(join(repo, 'target', 'debug', 'ewer-browser'), join(release, 'ewer-browser'));
await cp(join(repo, 'README.md'), join(release, 'README.md'));
for (const file of ['deployment.sh', 'install.sh', 'uninstall.sh']) await cp(join(repo, 'packaging', 'linux', file), join(release, file));
await cp(join(repo, 'apps', 'extension', 'src'), join(release, 'extension'), {recursive: true});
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

  const popup = await open('popup/popup.html');
  await until(() => evaluate(popup, 'document.querySelector("#toggle").disabled === false'), 'popup');
  await evaluate(popup, 'document.querySelector("#toggle").click()');
  await until(() => evaluate(popup, 'document.querySelector("#status").textContent === "Connected"'), 'the popup did not connect');
  pass('Chromium finds the installed native host and connects');

  const panel = await open('panel/panel.html');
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
  for (const [turn, page] of [[1, '/shop'], [2, '/cart']]) {
    await send('open ' + origin + page);
    await until(() => ui('!chat.running && chat.messages.filter(m => m.role === "meta").length === ' + turn), 'no reply');
    const step = (await ui('chat.messages')).findLast(m => m.role === 'tool');
    assert.deepEqual([step.name, step.state], ['open_tab', 'ok'], JSON.stringify(step));
    // The host adds what the browser returned, which Cursor does not report.
    assert.match(step.result, /"tab"/);
    assert((await cdp('Target.getTargets')).targetInfos.some(t => t.url === origin + page), 'the tab did not open');
  }
  assert.equal(await ui('chat.session'), 's1');
  assert.equal(readFileSync(join(project, 'starts'), 'utf8'), 'x', 'Cursor started more than once');
  assert.equal(await ui('document.querySelectorAll("#log .assistant table td").length'), 4);
  assert.equal(await ui('document.querySelector("#log .assistant h4").textContent'), 'Opened');
  pass('two workspace turns on one agent: ACP -> ewer-browser MCP -> host -> extension -> new tabs, replies as Markdown');

  await send('ask me');
  await until(() => ui('document.querySelectorAll(".question.pending .question-option").length === 2'), 'no question card');
  assert.equal(await ui('document.querySelector("#status-text").textContent'), 'Waiting for your answer');
  await ui('document.querySelectorAll(".question-option")[1].click()');
  await ui('document.querySelector(".question-actions .primary").click()');
  await until(() => ui('!chat.running && document.querySelector("#log").textContent.includes("You chose blue.")'), 'no answer reached the agent');
  assert.equal(await ui('document.querySelector(".question-state").textContent'), 'Answered');
  pass('a question card takes the answer to the waiting agent');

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
