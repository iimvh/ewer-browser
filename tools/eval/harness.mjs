// Starts Chromium, the extension and a native host in a disposable session.
// Linux uses a temporary home; Windows uses a unique per-session registry entry.
import {execFileSync, spawn} from 'node:child_process';
import {createHash, randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';

export const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const {chromium} = await import(pathToFileURL(join(repo, 'tools', 'lib', 'test-chromium.mjs')));
const windows = process.platform === 'win32';
const build = root => ({extension: join(root, 'apps', 'extension', 'src'),
  exe: windows ? join(root, 'target', 'x86_64-pc-windows-gnu', 'release', 'ewer-browser.exe')
    : join(root, 'target', 'release', 'ewer-browser')});
export const builds = {spike: build(repo),
  ...(process.env.EWER_EVAL_BASE && {base: build(resolve(process.env.EWER_EVAL_BASE))})};
const registryParent = 'HKCU\\Software\\Chromium\\NativeMessagingHosts';
const reg = (...args) => { try { execFileSync('reg.exe', args, {stdio: 'ignore'}); return true; } catch { return false; } };
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";

async function freePort() {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const {port} = listener.address();
  await new Promise(done => listener.close(done));
  return port;
}
async function until(probe, message, limit = 20000) {
  let last;
  for (const end = Date.now() + limit; Date.now() < end; await wait(100)) {
    try { const value = await probe(); if (value) return value; } catch (error) { last = error; }
  }
  throw Error(message + (last ? ': ' + last.message : ''));
}
export const live = new Set();
export async function startBrowser(slot, build = builds.spike, passwordChecks = false) {
  if (!windows && process.platform !== 'linux') throw Error('The browser harness supports Linux and Windows.');
  const root = await mkdtemp(join(tmpdir(), 'ewer-session-'));
  const state = {root, slot, browser: null, socket: null,
    hostName: 'dev.hackid.ewer_browser_run_' + randomBytes(8).toString('hex')};
  live.add(state);
  state.close = async () => {
    if (state.cdp && state.socket?.readyState === WebSocket.OPEN) {
      await Promise.race([state.cdp('Browser.close').catch(() => {}), wait(3000)]);
    }
    await stop(state);
  };
  try {
    const extension = join(root, 'extension'), local = join(root, 'local'), home = join(root, 'home');
    const config = join(home, '.config');
    await cp(build.extension, extension, {recursive: true});
    const workerPath = join(extension, 'background', 'worker.js');
    const worker = await readFile(workerPath, 'utf8');
    if (!worker.includes("'dev.hackid.ewer_browser'")) throw Error('Cannot locate the extension native host name.');
    await writeFile(workerPath, worker.replace("'dev.hackid.ewer_browser'", "'" + state.hostName + "'"));
    const {key} = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
    const id = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32)
      .replace(/[0-9a-f]/g, c => String.fromCharCode(97 + parseInt(c, 16)));
    const base = 'chrome-extension://' + id + '/';
    await mkdir(join(root, 'app'), {recursive: true});
    await mkdir(local, {recursive: true});
    await mkdir(home, {recursive: true});
    const program = join(root, 'app', windows ? 'ewer-browser.exe' : 'ewer-browser');
    await copyFile(build.exe, program);
    const hostEnv = {...(windows ? {LOCALAPPDATA: local} : {XDG_DATA_HOME: local}),
      EWER_BROWSER_PORT: String(await freePort()), EWER_BROWSER_TOKEN: randomBytes(32).toString('hex')};
    const launcher = join(root, windows ? 'host.cmd' : 'host.sh');
    if (windows) {
      await writeFile(launcher, ['@echo off', ...Object.entries(hostEnv).map(([k, v]) => 'set "' + k + '=' + v + '"'),
        '"' + program + '" %*', ''].join('\r\n'));
    } else {
      await writeFile(launcher, ['#!/bin/sh', ...Object.entries(hostEnv).map(([k, v]) => 'export ' + k + '=' + quote(v)),
        'exec ' + quote(program) + ' "$@"', ''].join('\n'), {mode: 0o700});
    }
    const manifest = JSON.stringify({name: state.hostName, description: 'Browser native host',
      type: 'stdio', path: launcher, allowed_origins: [base]});
    if (windows) {
      const path = join(root, 'host.json');
      await writeFile(path, manifest);
      if (!reg('add', registryParent + '\\' + state.hostName, '/ve', '/t', 'REG_SZ', '/d', path, '/f')) {
        throw Error('cannot register ' + state.hostName);
      }
      state.registered = true;
    } else {
      for (const browser of ['chromium', 'google-chrome']) {
        const directory = join(config, browser, 'NativeMessagingHosts');
        await mkdir(directory, {recursive: true});
        await writeFile(join(directory, state.hostName + '.json'), manifest);
      }
    }
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(EWER_|CLAUDE|ANTHROPIC)/i.test(k)));
    if (!windows) Object.assign(env, {HOME: home, XDG_CONFIG_HOME: config, CHROME_CONFIG_HOME: config, XDG_DATA_HOME: local});
    const profile = windows ? join(root, 'profile') : join(config, 'chromium');
    if (!passwordChecks) {
      await mkdir(join(profile, 'Default'), {recursive: true});
      await writeFile(join(profile, 'Default', 'Preferences'), JSON.stringify({credentials_enable_service: false,
        profile: {password_manager_enabled: false, password_manager_leak_detection: false}}));
    }
    state.browser = spawn(chromium, ['--headless=new', '--window-size=1280,900', '--no-first-run', '--no-default-browser-check',
      '--remote-debugging-port=0', '--user-data-dir=' + profile, '--load-extension=' + extension, '--lang=en-US',
      '--disable-component-update', '--disable-sync', '--no-pings', 'about:blank'], {env, stdio: ['ignore', 'ignore', 'pipe'], detached: !windows});
    let browserError = '';
    state.browser.stderr.on('data', chunk => { browserError = (browserError + chunk).slice(-4000); });
    state.browser.on('error', error => { browserError = error.message; });
    const active = await until(async () => {
      if (state.browser.exitCode !== null || !state.browser.pid) throw Error(browserError || 'Chromium exited');
      return readFile(join(profile, 'DevToolsActivePort'), 'utf8');
    }, 'Chromium did not start');
    const [port, path] = active.trim().split(/\r?\n/);
    const socket = state.socket = new WebSocket('ws://127.0.0.1:' + port + path);
    await new Promise((done, fail) => { socket.onopen = done; socket.onerror = fail; });
    const pending = new Map();
    let next = 0;
    socket.onmessage = event => {
      const message = JSON.parse(event.data), call = pending.get(message.id);
      if (call) { clearTimeout(call.timer); pending.delete(message.id); call.done(message); }
    };
    socket.onclose = () => {
      for (const call of pending.values()) { clearTimeout(call.timer); call.fail(Error('Chromium disconnected')); }
      pending.clear();
    };
    const cdp = state.cdp = (method, params = {}, sessionId) => new Promise((done, fail) => {
      const id = ++next;
      const timer = setTimeout(() => { pending.delete(id); fail(Error(method + ' timed out')); }, 8000);
      timer.unref();
      pending.set(id, {timer, fail, done: message => message.error ? fail(Error(message.error.message)) : done(message.result)});
      socket.send(JSON.stringify({id, method, params, sessionId}));
    });
    await until(async () => (await cdp('Target.getTargets')).targetInfos.some(t => t.url === base + 'background/worker.js'), 'no worker');
    const {targetId} = await cdp('Target.createTarget', {url: base + 'popup/popup.html'});
    const {sessionId} = await cdp('Target.attachToTarget', {targetId, flatten: true});
    const evaluate = async expression => {
      const {result, exceptionDetails} = await cdp('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}, sessionId);
      if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
      return result.value;
    };
    await until(() => evaluate('!!chrome.runtime?.sendMessage && document.readyState === "complete"'), 'popup did not load');
    await evaluate('chrome.runtime.sendMessage({action: "connect"})');
    await until(async () => {
      const result = await evaluate('chrome.runtime.sendMessage({action: "state"})');
      if (result?.status === 'Connected') return true;
      throw Error(JSON.stringify(result));
    }, 'host did not connect');
    await cdp('Target.closeTarget', {targetId});
    const mcp = join(root, 'mcp.json');
    await writeFile(mcp, JSON.stringify({mcpServers: {'ewer-browser': {command: program, args: ['mcp'], env: hostEnv}}}));
    Object.assign(state, {mcp, program, hostEnv});
    return state;
  } catch (error) {
    await stop(state);
    throw error;
  }
}
export async function stop(state) {
  if (state.stopping) return state.stopping;
  state.stopping = (async () => {
    state.socket?.close();
    const child = state.browser;
    if (child?.pid) {
      if (windows) {
        if (child.exitCode === null) {
          try { execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], {stdio: 'ignore'}); } catch {}
        }
      } else {
        const signal = name => { try { process.kill(-child.pid, name); } catch (error) { if (error.code !== 'ESRCH') throw error; } };
        signal('SIGTERM');
        if (child.exitCode === null && child.signalCode === null) {
          await Promise.race([once(child, 'exit').catch(() => {}), wait(2000)]);
        }
        signal('SIGKILL');
      }
      if (child.exitCode === null && child.signalCode === null) await once(child, 'exit');
    }
    if (state.registered) reg('delete', registryParent + '\\' + state.hostName, '/f');
    await rm(state.root, {recursive: true, force: true, maxRetries: 10, retryDelay: 300});
    live.delete(state);
  })();
  return state.stopping;
}
export {wait};
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.on(signal, () => Promise.all([...live].map(stop)).finally(() => process.exit(code)));
}
