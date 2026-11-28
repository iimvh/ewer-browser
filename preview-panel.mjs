// Render the side panel (extension/panel.html) in headless Chromium without the extension:
// a fake `chrome` stands in for the worker port, fixture states drive panel.js, and 2x
// screenshots land in target/verification. Usage: node preview-panel.mjs
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';

const root = fileURLToPath(new URL('.', import.meta.url));
const out = join(root, 'target', 'verification');
const chromium = process.env.BROWSER_KERNEL_TEST_CHROMIUM || join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1248', 'chrome-win64', 'chrome.exe');

for (const file of ['extension/panel.js', 'extension/chat.js', 'preview-panel.mjs']) execFileSync(process.execPath, ['--check', join(root, file)], {stdio: 'inherit'});

// Installed before panel.js runs. `push` plays the worker: it posts a message to the panel's port.
const fakeChrome = `(() => {
  const listeners = [];
  window.chrome = {
    windows: {getCurrent: async () => ({id: 1})},
    runtime: {connect: () => ({onMessage: {addListener: f => listeners.push(f)}, onDisconnect: {addListener() {}}, postMessage() {}})}
  };
  window.push = message => listeners.forEach(f => f(structuredClone(message)));
})()`;

const tool = (id, name, input, state, result) => ({role: 'tool', id, name, input, state, ...(result && {result})});
const agents = [{name: 'claude', label: 'Claude Code CLI', available: true,
  models: ['haiku', 'sonnet', 'opus'].map(id => ({id, efforts: ['low', 'medium', 'high']}))},
  {name: 'codex', label: 'Codex CLI', models: [{id: 'gpt-5', efforts: []}], available: false}];
const state = (messages, running) => ({type: 'state', connected: true,
  chat: {id: 'preview', agent: 'claude', model: 'haiku', agents, session: null, running, messages}});

const askTokio = {role: 'user', text: 'Tìm crate “tokio” trên docs.rs và cho biết phiên bản mới nhất'};
const tokioSteps = [
  tool('t1', 'open_tab', {url: 'https://docs.rs'}, 'ok', 'Opened tab 412 at https://docs.rs/\n[e12] searchbox "Find crate by search query"'),
  tool('t2', 'fill', {uid: 'e12', value: 'tokio', submit: true}, 'ok', 'fill "Find crate by search query" (e12) done.\nNavigated to https://docs.rs/releases/search?query=tokio'),
  tool('t3', 'click', {uid: 'e41'}, 'ok', 'click "tokio-1.47.1" (e41) done.\nNavigated to https://docs.rs/tokio/latest/tokio/')
];
const turnOne = [askTokio, ...tokioSteps, tool('t4', 'snapshot', {find: 'Version'}, 'ok', 'Found 2 matches for "Version".'),
  {role: 'assistant', closed: false, text: 'Phiên bản mới nhất của **tokio** trên docs.rs là `1.47.1`, phát hành ngày 22/11/2026.\n\n' +
    'Ba crate liên quan đứng đầu kết quả:\n1. **tokio-util**: codec và tiện ích I/O\n2. **tokio-stream**: `Stream` cho tokio\n3. **tokio-macros**: macro `#[tokio::main]`\n\n' +
    'Xem tài liệu tại https://docs.rs/tokio/latest/tokio/'},
  {role: 'meta', model: 'haiku', ms: 8420, cost: 0.0042}];
const turnTwo = [{role: 'user', text: 'Mở github.com/trending và tóm tắt 5 repo đứng đầu'},
  tool('g1', 'open_tab', {url: 'https://github.com/trending'}, 'ok', 'Opened tab 415 at https://github.com/trending'),
  tool('g2', 'click', {uid: 'e88'}, 'error', 'Element e88 is no longer on the page. Take a new snapshot, then retry with a current uid.'),
  tool('g3', 'snapshot', {}, 'ok', 'Page: Trending repositories on GitHub today\n[e3] link "Trending"\n[e104] heading "microsoft / markitdown"'),
  tool('g4', 'scroll', {pixels: 900}, 'ok', 'Scrolled down 900px.'),
  {role: 'notice', text: 'Đã dừng.'}];

const fixtures = {
  running: state([askTokio, ...tokioSteps, tool('t4', 'snapshot', {find: 'Version'}, 'running')], true),
  done: state([...turnOne, ...turnTwo], false),
  thinking: state([askTokio, {role: 'error', text: 'The agent exited with exit code: 1. Could not reach the model provider.'},
    {role: 'user', text: 'Thử lại giúp tôi'}], true),
  streaming: state([...turnOne, ...turnTwo, {role: 'user', text: 'Mở repo đầu tiên'},
    tool('s1', 'click', {uid: 'e104'}, 'ok', 'click "microsoft / markitdown" (e104) done.'),
    {role: 'assistant', text: 'Repo đầu tiên là **markitdown**'}], true)
};

const profile = await mkdtemp(join(tmpdir(), 'kernel-panel-'));
const browser = spawn(chromium, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
  '--user-data-dir=' + profile, '--lang=vi', 'about:blank'], {stdio: 'ignore'});
let socket;
try {
  let active;
  for (let i = 0; !active && i < 100; i++) active = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => wait(100));
  const [port, path] = active.trim().split(/\r?\n/);
  socket = new WebSocket('ws://127.0.0.1:' + port + path);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const pending = new Map();
  let next = 0;
  socket.onmessage = event => { const m = JSON.parse(event.data); pending.get(m.id)?.(m); pending.delete(m.id); };
  const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++next;
    pending.set(id, m => m.error ? reject(Error(method + ': ' + m.error.message)) : resolve(m.result));
    socket.send(JSON.stringify({id, method, params, sessionId}));
  });
  const {targetId} = await cdp('Target.createTarget', {url: 'about:blank'});
  const {sessionId} = await cdp('Target.attachToTarget', {targetId, flatten: true});
  const page = (method, params) => cdp(method, params, sessionId);
  const evaluate = async expression => {
    const {result, exceptionDetails} = await page('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const settle = () => evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  const push = message => evaluate('push(' + JSON.stringify(message) + ')').then(settle);
  async function shoot(name) {
    // Freeze animations mid-sweep so the shimmer is visible and the image is deterministic.
    await evaluate('document.getAnimations().forEach(a => { a.pause(); a.currentTime = 320; })');
    const {data} = await page('Page.captureScreenshot', {format: 'png'});
    await writeFile(join(out, name), Buffer.from(data, 'base64'));
    console.log('wrote', join(out, name));
  }
  async function open() {
    await evaluate('window.stale = true');
    await page('Page.navigate', {url: pathToFileURL(join(root, 'extension', 'panel.html')).href});
    for (let i = 0; i < 100 && !(await evaluate('!window.stale && document.readyState === "complete" && typeof push === "function"')); i++) await wait(50);
  }

  await mkdir(out, {recursive: true});
  await page('Page.enable');
  await page('Page.addScriptToEvaluateOnNewDocument', {source: fakeChrome});
  await page('Emulation.setDeviceMetricsOverride', {width: 420, height: 760, deviceScaleFactor: 2, mobile: false});

  await open();
  await push(fixtures.running);
  assert.deepEqual(await evaluate('[...document.querySelectorAll("[data-key]")].map(n => n.className)'), ['user', 'steps']);
  assert.equal(await evaluate('document.querySelector(".steps-head").textContent'), 'Đọc trang tìm “Version”· 4 bước');
  assert.equal(await evaluate('document.querySelector("#status-text").className'), 'shimmer');
  await shoot('panel-running.png');

  await open();
  await push(fixtures.thinking);
  assert.equal(await evaluate('document.querySelector("[data-key]:last-child").textContent'), 'Đang suy nghĩ…');
  await shoot('panel-thinking.png');

  await open();
  await push(fixtures.done);
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".steps-head")].map(n => n.textContent)'),
    ['Đã thực hiện 4 bước', 'Đã thực hiện 4 bước· 1 lỗi']);
  assert.equal(await evaluate('document.querySelector(".notice").textContent'), 'Đã dừng.');
  await shoot('panel-done.png');

  await evaluate('document.querySelectorAll(".steps-head")[1].click(); document.querySelector(".step.error summary").click()');
  await evaluate('document.querySelectorAll(".steps")[1].scrollIntoView({block: "center"})');
  await settle();
  await shoot('panel-expanded.png');

  // A streaming token rebuilds only its own block: expanded groups keep their node, the
  // reader's scroll position and text selection stay put.
  await open();
  await push(fixtures.streaming);
  const before = await evaluate(`(() => {
    document.querySelectorAll('.steps-head').forEach(h => h.click());
    window.groups = [...document.querySelectorAll('.steps')];
    log.scrollTop = 40;
    getSelection().selectAllChildren(document.querySelector('.user'));
    return {scroll: log.scrollTop, selection: getSelection().toString()};
  })()`);
  const streaming = fixtures.streaming.chat.messages;
  await push({type: 'message', index: streaming.length - 1, message: {...streaming.at(-1), text: streaming.at(-1).text + ' với 81k sao.'}});
  assert.deepEqual(await evaluate(`(() => {
    const groups = [...document.querySelectorAll('.steps')];
    return {same: groups.length === window.groups.length && groups.every((g, i) => g === window.groups[i]),
      open: groups.map(g => g.querySelector('.steps-head').getAttribute('aria-expanded')),
      scroll: log.scrollTop, selection: getSelection().toString(),
      text: document.querySelector('.assistant.streaming').textContent};
  })()`), {same: true, open: ['true', 'true', 'true'], scroll: before.scroll, selection: before.selection,
    text: 'Repo đầu tiên là markitdown với 81k sao.'});
  console.log('streaming kept', 3, 'expanded step groups, scroll', before.scroll, 'and the selection');

  await page('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
  await push(fixtures.running);
  assert.deepEqual(await evaluate(`(() => {
    const label = getComputedStyle(document.querySelector('.steps-head .label'));
    const button = getComputedStyle(document.querySelector('.steps-head'));
    return [label.animationName, label.color === button.color];
  })()`), ['none', true]);
} finally {
  socket?.close();
  if (browser.exitCode === null) { browser.kill(); await once(browser, 'exit'); }
  await rm(profile, {recursive: true, force: true, maxRetries: 10, retryDelay: 200}).catch(() => {});
}
