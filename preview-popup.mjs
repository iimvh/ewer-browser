import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';

const root = fileURLToPath(new URL('.', import.meta.url));
const out = join(root, 'target', 'verification');
const chromium = process.env.EWER_BROWSER_TEST_CHROMIUM || join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1248', 'chrome-win64', 'chrome.exe');
const profile = await mkdtemp(join(tmpdir(), 'ewer-popup-'));
const browser = spawn(chromium, ['--headless=new', '--no-first-run', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], {stdio: 'ignore'});
let socket;
try {
  let active;
  for (let i = 0; !active && i < 100; i++) active = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => wait(100));
  if (!active) throw Error('Chromium did not start');
  const [port, path] = active.trim().split(/\r?\n/);
  socket = new WebSocket('ws://127.0.0.1:' + port + path);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const pending = new Map(); let next = 0;
  socket.onclose = () => { for (const reject of pending.values()) reject({error:{message:'Chromium DevTools connection closed'}}); pending.clear(); }; 
  socket.onmessage = event => { const m = JSON.parse(event.data); pending.get(m.id)?.(m); pending.delete(m.id); };
  const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++next;
    const timeout = setTimeout(() => { pending.delete(id); reject(Error(method + ': Chromium DevTools timed out')); }, 5000);
    pending.set(id, m => { clearTimeout(timeout); m.error ? reject(Error(m.error.message)) : resolve(m.result); });
    socket.send(JSON.stringify({id, method, params, sessionId}));
  });
  const {targetId} = await cdp('Target.createTarget', {url: 'about:blank'});
  const {sessionId} = await cdp('Target.attachToTarget', {targetId, flatten: true});
  const page = (method, params) => cdp(method, params, sessionId);
  const evaluate = async expression => { const {result, exceptionDetails} = await page('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}); if (exceptionDetails) throw Error(exceptionDetails.text); return result.value; };
  await mkdir(out, {recursive: true});
  await page('Page.enable');
  for (const [name, status, sessions, error] of [
    ['connected', 'Connected', [{label:'Claude Code CLI', count:2, activity:'Ready'}, {label:'Codex CLI', count:1, activity:'Reading page'}], false],
    ['disconnected', 'Offline', [], false], ['connecting', 'Connecting', [], false], ['chat-error', 'Connected', [], true]
  ]) {
    const fake = `window.chrome = {runtime:{sendMessage:async () => (${JSON.stringify({status, sessions})})}, windows:{getCurrent:async () => ({id:1})}, sidePanel:${error ? '{}' : '{open:async () => {}}'}}`;
    const {identifier} = await page('Page.addScriptToEvaluateOnNewDocument', {source: fake});
    await page('Emulation.setDeviceMetricsOverride', {width:360, height:700, deviceScaleFactor:2, mobile:false});
    await page('Page.navigate', {url:pathToFileURL(join(root, 'extension', 'popup.html')).href});
    for (let i = 0; i < 100 && !(await evaluate('document.readyState === "complete" && document.querySelector("#status")?.textContent === ' + JSON.stringify(status === 'Offline' ? 'Not connected' : status))); i++) await wait(50);
    assert.equal(await evaluate('document.querySelector("#status").textContent'), status === 'Offline' ? 'Not connected' : status);
    if (error) await evaluate('document.querySelector("#chat").click()');
    // The main action comes first, and every mark stays drawn after the buttons are relabelled.
    await wait(700);
    assert.equal(await evaluate('document.querySelector(".actions button").id'), status === 'Offline' ? 'toggle' : 'chat');
    assert.equal(await evaluate('document.querySelector("#toggle span").textContent'), status === 'Offline' ? 'Connect this profile' : 'Disconnect');
    assert.deepEqual(await evaluate('[".brandmark", "#chat", "#toggle", "#chat-error"].map(s => document.querySelector(s).querySelectorAll("svg").length)'), [1, 1, 1, 1]);
    assert.equal(await evaluate('[...document.querySelectorAll("svg")].every(s => s.getBoundingClientRect().width <= 20)'), true, name + ' has an unsized icon');
    assert.equal(await evaluate('document.documentElement.scrollWidth <= 360'), true, name + ' overflows');
    assert.equal(await evaluate('document.querySelector("#chat-error").hidden'), !error);
    const height = await evaluate('Math.ceil(document.body.getBoundingClientRect().height)');
    await page('Emulation.setDeviceMetricsOverride', {width:360, height, deviceScaleFactor:2, mobile:false});
    // Freeze each light where the boards show it.
    await evaluate('document.getAnimations().forEach(a => { a.pause(); a.currentTime = {"card-sweep": 2786, "light-travel": 800}[a.animationName] ?? 0; })');
    const {data} = await page('Page.captureScreenshot', {format:'png'});
    await writeFile(join(out, 'popup-' + name + '.png'), Buffer.from(data, 'base64'));
    console.log('wrote popup-' + name + '.png');
    await page('Page.removeScriptToEvaluateOnNewDocument', {identifier});
  }
} finally {
  socket?.close();
  if (browser.exitCode === null) { browser.kill(); await once(browser, 'exit'); }
  await rm(profile, {recursive:true, force:true, maxRetries:10, retryDelay:200}).catch(() => {});
}
