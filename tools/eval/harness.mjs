// Windows only. Starts the extension and host in a disposable headless Chromium profile under a
// temporary native host name in HKCU\Software\Chromium, and removes both afterwards.
import {execFileSync, spawn} from 'node:child_process';
import {createHash, randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {existsSync, readFileSync} from 'node:fs';
import {copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';

// The repository this file is in is the "spike" build. EWER_EVAL_BASE names a second checkout,
// without the collect tool, as the "base" build. Both need a release build of the host.
export const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const {chromium} = await import(pathToFileURL(join(repo, 'tools', 'lib', 'test-chromium.mjs')));
const build = root => ({extension: join(root, 'apps', 'extension', 'src'),
  exe: join(root, 'target', 'x86_64-pc-windows-gnu', 'release', 'ewer-browser.exe')});
export const builds = {spike: build(repo),
  ...(process.env.EWER_EVAL_BASE && {base: build(resolve(process.env.EWER_EVAL_BASE))})};
const registryParent = 'HKCU\\Software\\Chromium\\NativeMessagingHosts';
const hostName = slot => 'dev.hackid.ewer_browser_e2e_eval' + slot;
const reg = (...args) => { try { execFileSync('reg.exe', args, {stdio: 'ignore'}); return true; } catch { return false; } };

async function freePort() {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const {port} = listener.address();
  await new Promise(done => listener.close(done));
  return port;
}
async function until(probe, message, limit = 20000) {
  for (const end = Date.now() + limit; Date.now() < end; await wait(100)) {
    const value = await probe().catch(() => null);
    if (value) return value;
  }
  throw Error(message);
}
export const live = new Set();
export async function startBrowser(slot, build = builds.spike, passwordChecks = false) {
  const root = await mkdtemp(join(tmpdir(), 'ewer-e2e-eval-'));
  const state = {root, slot, browser: null, socket: null};
  live.add(state);
  const HOST = hostName(slot), extension = join(root, 'extension'), local = join(root, 'local');
  await cp(build.extension, extension, {recursive: true});
  const workerPath = join(extension, 'background', 'worker.js');
  const worker = await readFile(workerPath, 'utf8');
  await writeFile(workerPath, worker.replace("'dev.hackid.ewer_browser'", "'" + HOST + "'"));
  const {key} = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
  const id = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32)
    .replace(/[0-9a-f]/g, c => String.fromCharCode(97 + parseInt(c, 16)));
  const base = 'chrome-extension://' + id + '/';
  await mkdir(join(root, 'app'), {recursive: true});
  await mkdir(local, {recursive: true});
  const program = join(root, 'app', 'ewer-browser.exe');
  await copyFile(build.exe, program);
  const hostEnv = {LOCALAPPDATA: local, EWER_BROWSER_PORT: String(await freePort()), EWER_BROWSER_TOKEN: randomBytes(32).toString('hex')};
  await writeFile(join(root, 'host.cmd'), ['@echo off', ...Object.entries(hostEnv).map(([k, v]) => 'set "' + k + '=' + v + '"'),
    '"' + program + '" %*', ''].join('\r\n'));
  await writeFile(join(root, 'host.json'), JSON.stringify({name: HOST, description: 'Ewer Browser evaluation host',
    type: 'stdio', path: join(root, 'host.cmd'), allowed_origins: [base]}));
  if (!reg('add', registryParent + '\\' + HOST, '/ve', '/t', 'REG_SZ', '/d', join(root, 'host.json'), '/f')) throw Error('cannot register ' + HOST);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(EWER_|CLAUDE|ANTHROPIC)/i.test(k)));
  const profile = join(root, 'profile');
  // Chrome's leaked-password dialog swallows all input. Only the task that studies it keeps it.
  if (!passwordChecks) {
    await mkdir(join(profile, 'Default'), {recursive: true});
    await writeFile(join(profile, 'Default', 'Preferences'), JSON.stringify({credentials_enable_service: false,
      profile: {password_manager_enabled: false, password_manager_leak_detection: false}}));
  }
  state.browser = spawn(chromium, ['--headless=new', '--window-size=1280,900', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, '--load-extension=' + extension, '--lang=en-US',
    '--disable-component-update', '--disable-sync', '--no-pings', 'about:blank'], {env, stdio: 'ignore'});
  const active = await until(() => readFile(join(profile, 'DevToolsActivePort'), 'utf8'), 'Chromium did not start');
  const [port, path] = active.trim().split(/\r?\n/);
  const socket = state.socket = new WebSocket('ws://127.0.0.1:' + port + path);
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = fail; });
  const pending = new Map();
  let next = 0;
  socket.onmessage = event => { const m = JSON.parse(event.data); pending.get(m.id)?.(m); pending.delete(m.id); };
  const cdp = (method, params = {}, sessionId) => new Promise((done, fail) => {
    const call = ++next;
    setTimeout(() => fail(Error(method + ' timed out')), 8000).unref();
    pending.set(call, m => m.error ? fail(Error(m.error.message)) : done(m.result));
    socket.send(JSON.stringify({id: call, method, params, sessionId}));
  });
  await until(async () => (await cdp('Target.getTargets')).targetInfos.some(t => t.url === base + 'background/worker.js'), 'no worker');
  const {targetId} = await cdp('Target.createTarget', {url: base + 'popup/popup.html'});
  const {sessionId} = await cdp('Target.attachToTarget', {targetId, flatten: true});
  const evaluate = async expression => (await cdp('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}, sessionId)).result.value;
  await until(() => evaluate('!!chrome.runtime?.sendMessage && document.readyState === "complete"'), 'popup did not load');
  await evaluate('chrome.runtime.sendMessage({action: "connect"})');
  await until(async () => (await evaluate('chrome.runtime.sendMessage({action: "state"})')).status === 'Connected', 'host did not connect');
  await cdp('Target.closeTarget', {targetId});
  const mcp = join(root, 'mcp.json');
  await writeFile(mcp, JSON.stringify({mcpServers: {'ewer-browser': {command: program, args: ['mcp'], env: hostEnv}}}));
  state.mcp = mcp;
  Object.assign(state, {cdp, program, hostEnv});
  state.close = async () => {
    await Promise.race([cdp('Browser.close').catch(() => {}), wait(3000)]);
    await stop(state);
  };
  return state;
}
export async function stop(state) {
  state.socket?.close();
  if (state.browser && state.browser.exitCode === null) state.browser.kill();
  reg('delete', registryParent + '\\' + hostName(state.slot), '/f');
  await wait(500);
  await rm(state.root, {recursive: true, force: true, maxRetries: 10, retryDelay: 300}).catch(() => {});
  live.delete(state);
}
export {wait};
process.on('SIGINT', () => Promise.all([...live].map(stop)).finally(() => process.exit(130)));

