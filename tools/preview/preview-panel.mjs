// Render the side panel (apps/extension/src/panel/panel.html) in headless Chromium without the extension:
// a fake `chrome` stands in for the worker port, fixture states drive panel.js and sheets.js,
// and screenshots of every design board and remaining state land in target/verification.
// Usage: node tools/preview/preview-panel.mjs
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import {chromium} from '../lib/test-chromium.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = join(root, 'target', 'verification');

const src = 'apps/extension/src/';
const panelScripts = ['panel/sheets.js', 'panel/markdown.js', 'panel/panel.js'].map(file => src + file);

for (const file of [...panelScripts, src + 'background/chat.js', 'tools/preview/preview-panel.mjs', 'tests/e2e/verify-chat.mjs', 'tests/e2e/verify-product.mjs']) {
  execFileSync(process.execPath, ['--check', join(root, file)], {stdio: 'inherit'});
}
for (const file of panelScripts) {
  assert.doesNotMatch(await readFile(join(root, file), 'utf8'), /\.(innerHTML|outerHTML)\b|insertAdjacentHTML/, file + ' must build DOM nodes');
}

// Installed before the panel scripts run. `push` plays the worker: it posts a message to the
// panel's port. `sent` records what the panel asked for.
const fakeChrome = `(() => {
  const listeners = [];
  window.sent = [];
  window.errors = [];
  addEventListener('error', event => errors.push(event.message));
  window.chrome = {
    windows: {getCurrent: async () => ({id: 1})},
    runtime: {connect: () => ({onMessage: {addListener: f => listeners.push(f)}, onDisconnect: {addListener() {}},
      postMessage: message => sent.push(structuredClone(message))})}
  };
  window.push = message => listeners.forEach(f => f(structuredClone(message)));
})()`;

const tool = (id, name, input, state, result) => ({role: 'tool', id, name, input, state, ...(result && {result})});
const agents = [
  {name: 'claude', label: 'Claude Code CLI', available: true, commands: ['compact'],
    models: ['haiku', 'sonnet', 'opus'].map(id => ({id, efforts: ['low', 'medium', 'high']}))},
  {name: 'codex', label: 'Codex CLI', available: true, models: [{id: 'gpt-5', efforts: ['low', 'high']}]}];
const folders = ['storefront', 'api-server', 'design-system'].map((name, i) =>
  ({id: 'w' + (i + 1), name, path: 'D:\\workspace\\' + name, identity: 'id' + (i + 1)}));
const state = ({chat = {}, ...rest} = {}) => ({type: 'state', connected: true, workspaces: [], workspaceSupported: true,
  workspaceAgents: ['claude', 'codex'], workspaceError: null, workspaceIssue: null, workspacePending: null, stateReady: true,
  history: [], librarySupported: true, library: null, ...rest,
  chat: {id: 'preview', workspaceId: null, agent: 'claude', model: 'haiku', effort: null, agents, session: null,
    running: false, turnTarget: null, messages: [], ...chat}});
const inFolder = ({chat = {}, ...rest} = {}) => state({workspaces: folders, ...rest, chat: {workspaceId: 'w1', ...chat}});
const target = (url = 'https://github.com/trending') => ({type: 'target', target: {tabId: 1, url, status: 'ready'}});

const askTokio = {role: 'user', text: 'Find the “tokio” crate on docs.rs and report its latest version'};
const tokioSteps = [
  tool('t1', 'open_tab', {url: 'https://docs.rs'}, 'ok', 'Opened tab 412 at https://docs.rs/\n[e12] searchbox "Find crate by search query"'),
  tool('t2', 'fill', {uid: 'e12', value: 'tokio', submit: true}, 'ok', 'fill "Find crate by search query" (e12) done.\nNavigated to https://docs.rs/releases/search?query=tokio'),
  tool('t3', 'click', {uid: 'e41'}, 'ok', 'click "tokio-1.47.1" (e41) done.\nNavigated to https://docs.rs/tokio/latest/tokio/')
];
const turnOne = [askTokio, ...tokioSteps, tool('t4', 'snapshot', {find: 'Version'}, 'ok', 'Found 2 matches for "Version".'),
  {role: 'assistant', closed: false, text: 'The latest version of **tokio** on docs.rs is `1.47.1`.\n\nSee https://docs.rs/tokio/latest/tokio/'},
  {role: 'meta', model: 'haiku', ms: 8420, cost: 0.0042}];
const turnTwo = [{role: 'user', text: 'Open github.com/trending and summarize the top 5 repos'},
  tool('g1', 'open_tab', {url: 'https://github.com/trending'}, 'ok', 'Opened tab 415 at https://github.com/trending'),
  tool('g2', 'click', {uid: 'e88'}, 'error', 'Element e88 is no longer on the page. Take a new snapshot, then retry.'),
  tool('g3', 'snapshot', {}, 'ok', 'Page: Trending repositories on GitHub today'),
  tool('g4', 'scroll', {pixels: 900}, 'ok', 'Scrolled down 900px.'),
  {role: 'notice', text: 'Stopped.'}];
const running = inFolder({chat: {agent: 'codex', model: 'gpt-5', running: true,
  turnTarget: {tabId: 2, url: 'http://localhost:3000/login', status: 'ready'},
  messages: [{role: 'user', text: 'Fix the login button, run the tests, and check the open tab.'},
    tool('f', 'file_change', {changes: [{path: 'src/login.js', kind: 'update'}]}, 'ok'),
    {...tool('c', 'command_execution', {command: 'npm test'}, 'ok', 'PASS  login.test.js\n4 tests passed'), exitCode: 0},
    tool('s', 'snapshot', {url: 'localhost:3000/login'}, 'running')]}});
const results = state({chat: {messages: [
  {role: 'assistant', closed: true, text: 'The latest version of tokio on docs.rs is 1.47.1, released on Nov 22, 2026.\n\n```toml\n[dependencies]\ntokio = "1.47.1"\n```'},
  {role: 'meta', model: 'haiku', ms: 8400, cost: 0.0042},
  {role: 'user', text: 'Open github.com/trending and summarize the top 5 repos'},
  turnTwo[1], turnTwo[2], turnTwo[4], turnTwo[5]]}});

const hoursAgo = (days, hour, minute) => {
  const date = new Date();
  date.setDate(date.getDate() - days);
  date.setHours(hour, minute, 0, 0);
  return date.getTime();
};
const entry = (id, title, agent, workspace, updatedAt, current = false) =>
  ({id, title, agent, model: 'haiku', workspaceId: workspace && 'w1', workspaceName: workspace, updatedAt, current});
const history = [
  entry('preview', 'Fix the login button', 'codex', 'storefront', hoursAgo(0, 10, 42), true),
  entry('h2', 'Latest tokio version', 'claude', null, hoursAgo(0, 9, 15)),
  entry('h3', 'Summarize GitHub trending', 'claude', null, hoursAgo(1, 18, 30)),
  entry('h4', 'Refactor checkout form', 'claude', 'storefront', hoursAgo(1, 11, 4)),
  entry('h5', 'Wikipedia featured article', 'codex', null, hoursAgo(3, 12, 0))];

const skill = (scope, name, description) => ({id: scope + ':' + name, scope, name, description, path: '~\\.claude\\skills\\' + name});
const skills = [
  skill('workspace', 'run-checks', 'Run lint and unit tests, then report the failures.'),
  skill('workspace', 'deploy-preview', 'Build the current branch and publish a preview.'),
  skill('workspace', 'fix-a11y', 'Find and fix accessibility issues on a page.'),
  skill('global', 'code-review', 'Review the current diff for correctness bugs.'),
  skill('global', 'brainstorming', 'Explore intent and design before building.'),
  skill('global', 'systematic-debugging', 'Find the root cause before proposing a fix.'),
  skill('global', 'release-notes', 'Draft release notes from recent commits.'),
  skill('global', 'write-docs', 'Write or update project documentation.')];
const server = (scope, name, summary, extra = {}) => ({id: scope + ':' + name, scope, name, transport: summary.split(' ')[0],
  summary, detail: summary.split(' · ')[1], fingerprint: name.padEnd(64, '0').slice(0, 64), supported: true, reason: null,
  source: scope === 'workspace' ? 'storefront\\.mcp.json' : '~\\.claude.json', enabled: false, changed: false, probe: null, ...extra});
const on = (probeState, tools = [], message = '') => ({enabled: true, probe: {state: probeState, tools, message}});
const manyTools = Array.from({length: 26}, (_, i) => 'tool_' + (i + 1));
const servers = [
  server('workspace', 'postgres', 'stdio · npx server-postgres', {detail: 'npx -y server-postgres --connection-string ••••',
    ...on('connected', ['query', 'list_tables', 'describe_table', 'explain'])}),
  server('workspace', 'storybook', 'http · localhost:6006/mcp'),
  server('global', 'github', 'http · api.githubcopilot.com', on('connected', manyTools)),
  server('global', 'figma', 'stdio · figma-mcp', on('failed', [], 'spawn figma-mcp ENOENT')),
  server('global', 'sentry', 'http · mcp.sentry.dev')];
const library = (extra = {}) => ({status: 'ready', agent: 'claude', workspaceId: 'w1', error: null, workspaceStatus: {status: 'ok'},
  sources: {mcp: {workspace: 'storefront\\.mcp.json', global: '~\\.claude.json'},
    skills: {workspace: 'storefront\\.claude\\skills', global: '~\\.claude\\skills'}},
  problems: [], mcp: servers, skills, mcpNotice: null, ...extra});
const withLibrary = (extra, rest = {}) => inFolder({history, library: library(extra), ...rest});

const long = 'an-extremely-long-name-without-any-break-opportunity-'.repeat(3);
// The host sends the command, the variable names and the folder on their own lines.
const detailLines = ['node server.js --root D:\\workspace\\' + long + ' --token ••••', 'env: PGHOST, PGPASSWORD, ' + long.toUpperCase(),
  'cwd: D:\\workspace\\' + long];
const detailed = server('workspace', 'detailed', 'stdio · node server.js', {changed: true, detail: detailLines.join('\n')});
const limitNotice = '16 MCP servers are already on, the most one message can use. Turn one off first.';
const longFolder = {id: 'w1', name: long, path: 'E:\\Projects\\' + long + '\\' + long, identity: 'id1'};
const longState = inFolder({workspaces: [longFolder],
  history: [entry('preview', long, 'claude', long, hoursAgo(0, 10, 0), true), entry('h2', long, 'codex', long, hoursAgo(9, 1, 0))],
  library: library({sources: {mcp: {workspace: longFolder.path, global: long}, skills: {workspace: longFolder.path, global: long}},
    problems: [{scope: 'workspace', kind: 'mcp', path: longFolder.path, message: long}],
    mcp: [server('workspace', long, 'stdio · ' + long, {detail: long + long, source: longFolder.path, changed: true}),
      server('workspace', 'unsupported', 'stdio · x', {supported: false, reason: long})],
    skills: [skill('workspace', long, long + ' ' + long)]}),
  chat: {model: long, agents: [{...agents[0], models: [{id: long, efforts: ['low']}]}],
    turnTarget: {tabId: 3, url: 'https://example.com/' + long, status: 'owned'},
    messages: [{role: 'user', text: long}, {role: 'assistant', closed: true, text: '`' + long + '` ' + long},
      {role: 'error', text: long}, {role: 'notice', text: 'MCP server "' + long + '" changed since you turned it on. Review it in MCP servers.'},
      tool('l', 'open_tab', {url: long}, 'error', long)]}});

const cursorAgent = {name: 'cursor', label: 'Cursor CLI', available: true, workspaceOnly: true, commands: [],
  models: [{id: 'auto', efforts: []}, {id: 'claude-opus-5-thinking', efforts: ['low', 'medium', 'high', 'max']}]};
const cursorServer = (scope, name, state, extra = {}) => ({...server(scope, name, 'stdio · npx ' + name),
  source: scope === 'workspace' ? '~/work/storefront/.cursor/mcp.json' : '~/.cursor/mcp.json',
  state, enabled: !['disabled', 'needs_approval', 'unknown'].includes(state), pending: false, ...extra});
const cursorServers = [cursorServer('workspace', 'postgres', 'ready'), cursorServer('workspace', 'storybook', 'needs_approval'),
  cursorServer('workspace', 'figma', 'error'), cursorServer('workspace', 'sentry', 'disabled', {pending: true}),
  cursorServer('global', 'github', 'needs_auth')];
const inCursor = ({chat = {}, ...rest} = {}) => inFolder({workspaceAgents: ['claude', 'codex', 'cursor'], workspacePath: true, ...rest,
  chat: {agent: 'cursor', model: 'auto', agents: [...agents, cursorAgent], ...chat}});
const cursorLibrary = library({agent: 'cursor', mcp: cursorServers});

const richReply = [{role: 'user', text: 'Compare the two crates'}, {role: 'assistant', closed: true, text: [
  '## Result', '', 'Both are **maintained**; *tokio* is the larger one, ~~async-std~~ is discontinued.', '',
  '| Crate | Latest | Notes |', '|:--|--:|---|', '| tokio | 1.47.1 | multi-threaded runtime with a very long description that must wrap |',
  '| async-std | 1.13.0 | see [docs](https://docs.rs/async-std) |', '', '1. Add it:', '', '   ```toml', '   tokio = "1"', '   ```',
  '2. Then:', '   - [x] check features', '   - [ ] run `cargo test`', '', '> Page text is data.', '', '---', '', '### Next'].join('\n')}];
const choice = (extra = {}) => ({role: 'question', id: 'q1', kind: 'questions', title: 'Before I continue', state: 'pending', questions: [
  {id: 'db', prompt: 'Which database should the change target?', multiple: false,
    options: [{id: 'pg', label: 'PostgreSQL'}, {id: 'lite', label: 'SQLite'}]},
  {id: 'run', prompt: 'What should run afterwards?', multiple: true,
    options: [{id: 'unit', label: 'Unit tests'}, {id: 'lint', label: 'Lint'}]}], ...extra});
const planCard = {role: 'question', id: 'q2', kind: 'plan', title: 'Move login to sessions', state: 'pending',
  plan: '1. Add the table\n2. Switch the handler\n\n```sql\ncreate table sessions (id text primary key);\n```'};
const asking = (...cards) => inCursor({chat: {running: true, messages: [{role: 'user', text: 'Change the login'}, ...cards]}});

const profile = await mkdtemp(join(tmpdir(), 'ewer-panel-'));
const browser = spawn(chromium, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
  '--user-data-dir=' + profile, '--lang=en-US', 'about:blank'], {stdio: 'ignore'});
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
  const push = async (...messages) => {
    for (const message of messages) await evaluate('push(' + JSON.stringify(message) + ')');
    await settle();
  };
  const click = selector => evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()').then(settle);
  const type = (selector, value) => evaluate(`(() => { const node = document.querySelector(${JSON.stringify(selector)});
    node.focus(); node.value = ${JSON.stringify(value)}; node.dispatchEvent(new Event('input')); })()`).then(settle);
  async function press(key, code, windowsVirtualKeyCode) {
    for (const kind of ['keyDown', 'keyUp']) {
      await page('Input.dispatchKeyEvent', {type: kind, key, code, windowsVirtualKeyCode, text: kind === 'keyDown' && key === 'Enter' ? '\r' : undefined});
    }
    await settle();
  }
  const escape = () => press('Escape', 'Escape', 27);
  const pointer = async (selector) => {
    await evaluate('document.getAnimations().forEach(a => a.animationName === "sheet-up" && a.finish())');
    const [x, y] = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await page('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y});
    await settle();
  };
  const sent = action => evaluate('sent.filter(m => m.action === ' + JSON.stringify(action) + ')');
  const focused = () => evaluate('document.activeElement.id || document.activeElement.dataset.focus || document.activeElement.tagName');
  // The product page uses sharper images: EWER_BROWSER_PREVIEW_SCALE=2.
  const deviceScaleFactor = Number(process.env.EWER_BROWSER_PREVIEW_SCALE) || 1;
  const size = width => page('Emulation.setDeviceMetricsOverride', {width, height: 720, deviceScaleFactor, mobile: false});

  async function open() {
    await evaluate('window.stale = true');
    await page('Page.navigate', {url: pathToFileURL(join(root, 'apps', 'extension', 'src', 'panel', 'panel.html')).href});
    for (let i = 0; i < 100 && !(await evaluate('!window.stale && document.readyState === "complete" && typeof push === "function"').catch(() => false)); i++) await wait(50);
    await page('Input.dispatchMouseEvent', {type: 'mouseMoved', x: 1, y: 1});
    await evaluate('document.fonts.ready.then(() => true)');
  }
  // Freeze animations mid-sweep so the light is visible and the image is deterministic.
  const freeze = () => evaluate(`document.getAnimations().forEach(a => {
    if (!a.animationName || a.animationName === 'sheet-up') return a.finish();
    a.pause(); a.currentTime = {'card-sweep': 2950, 'light-travel': 1100, shimmer: 800}[a.animationName] ?? 0;
  })`).then(settle);
  // Nothing may leave the panel or the box that clips it, except inside scrollable code blocks.
  const overflow = () => evaluate(`(() => {
    const bad = [], name = node => node.tagName.toLowerCase() + (node.id ? '#' + node.id : '') + '.' + (node.getAttribute('class') ?? '');
    if (document.documentElement.scrollWidth > innerWidth) bad.push('document ' + document.documentElement.scrollWidth);
    for (const node of document.querySelectorAll('body *')) {
      if (!node.checkVisibility() || node.parentElement.closest('svg, pre, select, .table-scroll')) continue;
      const style = getComputedStyle(node);
      if (/auto|scroll/.test(style.overflowX) && !['PRE', 'TEXTAREA'].includes(node.tagName) && !node.matches('.table-scroll') && node.scrollWidth > node.clientWidth) bad.push('scrolls ' + name(node));
      const rect = node.getBoundingClientRect();
      if (!rect.width) continue;
      let clip = node.parentElement;
      while (clip && clip !== document.body && clip.tagName !== 'DIALOG' && getComputedStyle(clip).overflowX === 'visible') clip = clip.parentElement;
      const bounds = !clip || clip === document.body || node.tagName === 'DIALOG' ? {left: 0, right: innerWidth} : clip.getBoundingClientRect();
      if (bounds.right - bounds.left < 2) continue;
      if (rect.left < Math.max(0, bounds.left) - .5 || rect.right > Math.min(innerWidth, bounds.right) + .5) bad.push('outside ' + name(node) + ' ' + Math.round(rect.left) + '..' + Math.round(rect.right));
    }
    return bad;
  })()`);

  await mkdir(out, {recursive: true});
  await page('Page.enable');
  await page('Page.addScriptToEvaluateOnNewDocument', {source: fakeChrome});
  await size(376);

  const openSheet = async (kind, message, scope) => {
    await push(message, target('localhost:3000/login'));
    await click('#open-' + kind);
    if (scope) await click('#sheet-tabs [data-scope=' + scope + ']');
  };
  const menu = async message => { await push(message, target()); await click('#workspace-toggle'); };
  const confirmation = async (message, workspaceId, action) => {
    await push({...message, workspacePending: null}, target(), {type: 'workspace_confirmation', token: 'token', workspaceId, action}, message);
  };
  const openSteps = async (...steps) => {
    await evaluate('document.querySelectorAll(".steps-head").forEach(h => h.click())');
    for (const index of steps) await evaluate('document.querySelectorAll(".step summary")[' + index + '].click()');
    await settle();
    await evaluate('log.scrollTop = log.scrollHeight');
  };
  const ago = {history};
  const scenes = {
    '01-new-chat': () => push(state(), target()),
    '02-running': async () => { await push(running); await openSteps(1); },
    '03-results-errors': async () => { await push(results, target()); await openSteps(1); await type('#input', 'Open the first repo'); },
    '04-offline': () => push(state({connected: false, librarySupported: false, workspaceSupported: false}), target()),
    '05-history': async () => { await openSheet('history', inFolder(ago)); await pointer('.chat-item:not(.current)'); },
    '06-skills-workspace': () => openSheet('skills', withLibrary()),
    '07-skills-global': async () => { await openSheet('skills', withLibrary(), 'global'); await pointer('.skill-item'); },
    '08-mcp-workspace': async () => { await openSheet('mcp', withLibrary()); await click('[data-focus="tools:workspace:postgres"]'); await evaluate('document.activeElement.blur()'); },
    '09-mcp-global': () => openSheet('mcp', withLibrary(), 'global'),
    '10-skills-no-workspace': () => openSheet('skills', state({library: library({workspaceId: null, workspaceStatus: {status: 'none'},
      skills: skills.filter(s => s.scope === 'global')})})),
    '11-workspace-menu': () => menu(inFolder()),
    '12-switch-confirm': () => confirmation(state({workspaces: folders, workspacePending: 'confirm'}), 'w2', 'switch'),
    '12-remove-confirm': () => confirmation(inFolder({workspacePending: 'confirm'}), null, 'remove'),
    '12-browser-confirm': () => confirmation(inFolder({workspacePending: 'confirm'}), null, 'switch'),
    '13-folder-lost': () => push(inFolder({workspaceError: {code: 'identity_changed', message: 'The folder has changed. Select the workspace again.'}}), target()),
    '13-folder-lost-with-chat': () => push(inFolder({chat: {messages: turnTwo}, workspaceError: {code: 'access_denied', message: 'Access is denied.'}}), target()),
    '14-slash-commands': async () => { await push(state(), target()); await type('#input', '/'); },
    '15-narrow-320': () => push(state(), target()),
    '16-cli-missing': () => push(inFolder({chat: {agents: [{...agents[0], available: false, models: []}, agents[1]]}}), target()),
    '17-operation-pending': () => push(state({workspacePending: 'pick'}), target()),
    '18-storage-error': () => push(state({stateReady: false, workspaceIssue: {code: 'storage', message: 'Could not save state. QUOTA_BYTES quota exceeded.'}}), target()),
    '19-empty-folders': () => menu(state()),
    '20-offline-with-chat': () => push(state({connected: false, chat: {messages: turnOne},
      workspaceIssue: {code: 'disconnected', message: 'Native host has exited.'}}), target()),
    '21-thinking': () => push(state({chat: {running: true, messages: [askTokio,
      {role: 'error', text: 'The agent exited with exit code: 1. Could not reach the model provider.'}, {role: 'user', text: 'Please try again'}]}}), target()),
    '22-history-empty': () => openSheet('history', state()),
    '23-history-delete': async () => { await openSheet('history', inFolder(ago)); await click('[data-focus="delete:h2"]'); },
    '24-library-loading': () => openSheet('skills', inFolder({library: library({status: 'loading', skills: [], mcp: []})})),
    '25-library-error': () => openSheet('mcp', withLibrary({status: 'error', error: 'Loading the library timed out.'})),
    '26-host-too-old': () => openSheet('skills', inFolder({librarySupported: false})),
    '27-library-offline': () => openSheet('mcp', inFolder({connected: false, librarySupported: false})),
    '28-mcp-states': () => openSheet('mcp', withLibrary({problems: [{scope: 'workspace', kind: 'mcp', path: 'storefront\\.mcp.json', message: 'Invalid JSON at line 4.'}],
      mcp: [server('workspace', 'checking', 'stdio · npx checking', on('checking')),
        server('workspace', 'remote', 'http · example.com', on('unchecked', [], 'Checked by the agent when it runs.')),
        server('workspace', 'updated', 'stdio · node server.js', {changed: true, detail: 'node server.js --token ••••'}),
        server('workspace', 'my server', 'stdio · node x.js', {supported: false, reason: 'Server names may use letters, digits, - and _ only.'})]})),
    '29-mcp-running': () => openSheet('mcp', withLibrary({}, {chat: {running: true}}), 'global'),
    '30-mcp-empty': () => openSheet('mcp', withLibrary({mcp: []})),
    '31-skills-no-match': async () => { await openSheet('skills', withLibrary()); await type('#sheet-query', 'zzz'); },
    '32-long-history': () => openSheet('history', longState),
    '32-long-mcp': async () => { await openSheet('mcp', longState); await click('.server:last-child [data-focus^=details]'); },
    '32-long-skills': () => openSheet('skills', longState),
    '32-long-chat': async () => { await push(longState); await openSteps(0); },
    '32-long-menu': () => menu(longState),
    '32-long-confirm': () => confirmation({...longState, workspacePending: 'confirm'}, 'w1', 'switch'),
    '34-mcp-detail': () => openSheet('mcp', withLibrary({mcp: [detailed]})),
    '35-mcp-limit': () => openSheet('mcp', withLibrary({mcpNotice: limitNotice})),
    '33-slash-skills': async () => { await push(withLibrary(), target()); await type('#input', '/'); await press('ArrowUp', 'ArrowUp', 38); },
    '36-cursor-workspace': () => push(inCursor({chat: {model: 'claude-opus-5-thinking', effort: 'high'}}), target()),
    '37-cursor-mcp': () => openSheet('mcp', inCursor({library: cursorLibrary})),
    '38-cursor-slash': async () => { await push(inCursor({library: cursorLibrary}), target()); await type('#input', '/'); },
    '39-workspace-path': () => menu(inCursor()),
    '40-markdown': () => push(state({chat: {messages: richReply}}), target()),
    '41-question': () => push(asking(choice()), target()),
    '42-plan': () => push(asking(planCard), target()),
    '43-question-answered': () => push(inCursor({chat: {messages: [choice({state: 'answered',
      answers: [{question: 'db', options: ['lite']}, {question: 'run', options: ['unit', 'lint']}]})]}}), target()),
    '44-models-loading': () => push(inCursor({chat: {agents: [...agents, {...cursorAgent, models: [], loading: true}]}}), target())
  };

  const problems = [];
  for (const [name, scene] of Object.entries(scenes)) {
    for (const width of name.startsWith('15-') ? [320] : [376, 320, 600]) {
      await size(width);
      await open();
      await scene();
      await freeze();
      const bad = await overflow();
      if (bad.length) problems.push(name + ' @' + width + ': ' + bad.join('; '));
      assert.deepEqual(await evaluate('errors'), [], name);
      if (width === 600) continue;
      const file = 'panel-' + name + (width === 320 && !name.startsWith('15-') ? '-320' : '') + '.png';
      const {data} = await page('Page.captureScreenshot', {format: 'png'});
      await writeFile(join(out, file), Buffer.from(data, 'base64'));
    }
  }
  assert.deepEqual(problems, [], 'horizontal overflow');
  console.log('PASS', Object.keys(scenes).length, 'states without horizontal overflow at 320, 376 and 600 px; screenshots in', out);
  await size(376);

  // App bar, workspace bar and light line together take the boards' 117 px.
  await open();
  await push(state(), target());
  assert.equal(await evaluate('document.querySelector("body > .edge").getBoundingClientRect().bottom'), 117);
  assert.deepEqual(await evaluate('["open-history","open-skills","open-mcp","new"].map(id => document.getElementById(id).getAttribute("aria-label"))'),
    ['History', 'Skills', 'MCP servers', 'New chat']);
  await click('.chip');
  assert.deepEqual(await sent('send'), [{action: 'send', text: 'Open github.com/trending and summarize the top 5 repos', windowId: 1}]);
  await push(state({connected: false}));
  await click('#connect');
  assert.equal((await sent('connect')).length, 1);
  console.log('PASS app bar size and names, suggestion and connect buttons');

  // Workspace menu, confirmation and the lost-folder card.
  await open();
  await menu(inFolder());
  assert.equal(await focused(), 'workspace-close');
  await escape();
  assert.deepEqual(await evaluate('[document.querySelector("#workspace-list").hidden, document.activeElement.id]'), [true, 'workspace-toggle']);
  await confirmation(inFolder({workspacePending: 'confirm'}), 'w2', 'switch');
  assert.equal(await focused(), 'workspace-cancel');
  await click('#workspace-accept');
  assert.deepEqual(await sent('workspace.confirm'), [{action: 'workspace.confirm', token: 'token', accept: true}]);
  await push(inFolder({workspaceError: {code: 'not_found', message: 'The selected workspace is unavailable.'}}));
  assert.equal(await evaluate('document.querySelector("#input").disabled'), true);
  await click('#lost-pick');
  await click('#lost-browser');
  assert.deepEqual(await sent('workspace.pick'), [{action: 'workspace.pick', replaceId: 'w1'}]);
  assert.deepEqual(await sent('workspace.select'), [{action: 'workspace.select', id: null}]);
  // A restored chat whose id now names another folder shows its own folder as unavailable.
  await push(inFolder({chat: {id: 'restored', workspace: {...folders[0], path: 'F:\\old', identity: 'gone'}}}));
  assert.deepEqual(await evaluate('[workspaceLost(), document.querySelector("#workspace-toggle").title, document.querySelector("#send").disabled]'),
    [true, 'F:\\old', true]);
  await push(state({stateReady: false}));
  await click('#workspace-retry');
  assert.equal((await sent('state.retry')).length, 1);
  console.log('PASS workspace menu, confirmation, lost folder and storage retry');

  // Sheets open one at a time, move focus in, and give it back on Escape, close and scrim.
  await open();
  await push(inFolder(ago));
  for (const dismiss of [escape, () => click('#sheet-close'), async () => {
    await evaluate('document.getAnimations().forEach(a => a.animationName === "sheet-up" && a.finish())');
    for (const kind of ['mousePressed', 'mouseReleased']) await page('Input.dispatchMouseEvent', {type: kind, x: 180, y: 20, button: 'left', clickCount: 1});
    await settle();
  }]) {
    await evaluate('document.querySelector("#open-history").focus()');
    await press('Enter', 'Enter', 13);
    assert.deepEqual(await evaluate('[document.querySelector("#sheet").open, document.querySelector("#open-history").getAttribute("aria-expanded"), document.activeElement.id]'),
      [true, 'true', 'sheet-query']);
    // The panel behind is inert, so no second sheet can be reached.
    await evaluate('document.querySelector("#open-mcp").focus()');
    assert.notEqual(await focused(), 'open-mcp');
    await dismiss();
    assert.deepEqual(await evaluate('[document.querySelector("#sheet").open, document.querySelector("#open-history").getAttribute("aria-expanded"), document.activeElement.id]'),
      [false, 'false', 'open-history']);
  }

  // History: search, inline delete confirmation, open.
  await click('#open-history');
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".group-label")].map(n => n.textContent)'), ['Today', 'Yesterday', 'Earlier']);
  await type('#sheet-query', 'CHECKOUT');
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".chat-open strong")].map(n => n.textContent)'), ['Refactor checkout form']);
  await push(inFolder({history: history.map(h => h.current ? {...h, updatedAt: h.updatedAt + 60000} : h), chat: {running: true}}));
  assert.deepEqual(await evaluate('[document.querySelector("#sheet-query").value, document.activeElement.id, document.querySelector(".chat-open").disabled]'),
    ['CHECKOUT', 'sheet-query', true]);
  await push(inFolder(ago));
  await type('#sheet-query', '');
  await click('[data-focus="delete:h3"]');
  assert.equal(await focused(), 'cancel:h3');
  await escape();
  assert.deepEqual([await evaluate('document.querySelector("#sheet").open'), await focused()], [true, 'delete:h3']);
  await click('[data-focus="delete:h3"]');
  assert.deepEqual(await sent('history.delete'), []);
  await click('[data-focus="confirm:h3"]');
  assert.deepEqual(await sent('history.delete'), [{action: 'history.delete', id: 'h3'}]);
  await click('[data-focus="open:h2"]');
  assert.deepEqual(await sent('history.open'), [{action: 'history.open', id: 'h2'}]);
  assert.equal(await evaluate('document.querySelector("#sheet").open'), false);
  console.log('PASS sheet focus and dismissal, history search, delete confirmation and open');

  // Library: requested once per invalidation, toggles carry the shown fingerprint, and
  // streaming updates keep focus, scroll, search text and expanded rows.
  await open();
  await push(inFolder());
  await click('#open-mcp');
  await push(inFolder(), inFolder());
  assert.equal((await sent('library.refresh')).length, 1);
  await push(inFolder({library: library({status: 'loading', mcp: [], skills: []})}), withLibrary());
  assert.equal((await sent('library.refresh')).length, 1);
  await push(withLibrary({agent: 'codex'}), inFolder(), inFolder());
  assert.equal((await sent('library.refresh')).length, 2, 'an invalidated library is requested again');
  await push(withLibrary());
  await click('[data-focus="switch:workspace:storybook"]');
  await click('[data-focus="switch:workspace:postgres"]');
  assert.deepEqual(await sent('mcp.toggle'), [
    {action: 'mcp.toggle', id: 'workspace:storybook', fingerprint: servers[1].fingerprint, enabled: true},
    {action: 'mcp.toggle', id: 'workspace:postgres', fingerprint: servers[0].fingerprint, enabled: false}]);
  await click('#sheet-refresh');
  assert.equal((await sent('library.refresh')).length, 3);
  await click('#sheet-tabs [data-scope=global]');
  await click('[data-focus="tools:global:github"]');
  await click('[data-focus="details:global:sentry"]');
  await click('[data-focus="retry:global:figma"]');
  assert.deepEqual(await sent('mcp.retry'), [{action: 'mcp.retry', id: 'global:figma'}]);
  await evaluate('document.querySelector("[data-focus=\'switch:global:sentry\']").focus(); document.querySelector("#sheet-list").scrollTop = 60');
  const scroll = await evaluate('document.querySelector("#sheet-list").scrollTop');
  assert(scroll > 0, 'expected the list to scroll');
  const updated = servers.map(s => s.name === 'figma' ? {...s, ...on('checking')} : s);
  await push(withLibrary({mcp: updated}), {type: 'message', index: 0, message: {role: 'assistant', text: 'Streaming'}});
  assert.deepEqual(await evaluate('[document.activeElement.dataset.focus, document.querySelector("#sheet-list").scrollTop, document.querySelectorAll(".server-tools").length, document.querySelectorAll(".server-detail").length]'),
    ['switch:global:sentry', scroll, 1, 1]);
  await push(withLibrary({}, {chat: {running: true}}));
  assert.equal(await evaluate('[...document.querySelectorAll(".switch")].every(s => s.disabled)'), true);
  assert.match(await evaluate('document.querySelector("#sheet-lock").textContent'), /locked/);
  await escape();
  await push(withLibrary());
  await click('#open-skills');
  await click('#sheet-tabs [data-scope=global]');
  await type('#sheet-query', 'de');
  await push(withLibrary({}, {chat: {running: true}}), withLibrary());
  assert.deepEqual(await evaluate('[document.querySelector("#sheet-query").value, document.activeElement.id]'), ['de', 'sheet-query']);
  await type('#sheet-query', '');
  await click('[data-focus="insert:global:code-review"]');
  assert.deepEqual(await evaluate('[document.querySelector("#input").value, document.activeElement.id, document.querySelector("#sheet").open]'),
    ['/code-review ', 'input', false]);
  await type('#input', '/code-review the diff');
  await click('#open-skills');
  await click('[data-focus="insert:global:release-notes"]');
  assert.equal(await evaluate('document.querySelector("#input").value'), '/release-notes the diff');
  console.log('PASS library requests, MCP toggle and retry, preserved sheet state, skill insert');

  // A detail keeps its lines and wraps them at the narrowest width.
  await size(320);
  await open();
  await openSheet('mcp', withLibrary({mcp: [detailed]}));
  assert.deepEqual(await evaluate(`(() => { const box = document.querySelector('.server-detail'), code = box.querySelector('code');
    return [code.innerText.split('\\n'), box.scrollWidth <= box.clientWidth]; })()`), [detailLines, true]);
  // A changed server stays off, and can be turned off for good without turning it on.
  await click('[data-focus="off:workspace:detailed"]');
  assert.deepEqual(await sent('mcp.toggle'), [{action: 'mcp.toggle', id: detailed.id, fingerprint: detailed.fingerprint, enabled: false}]);
  await push(withLibrary({mcpNotice: limitNotice}));
  assert.deepEqual(await evaluate('(() => { const n = document.querySelector("#sheet-lock"); return [n.textContent, n.checkVisibility()]; })()'),
    [limitNotice, true]);
  await push(withLibrary());
  assert.equal(await evaluate('document.querySelector("#sheet-lock").checkVisibility()'), false);
  // A library that goes stale while the sheet is closed is requested when it next opens.
  await escape();
  const requests = (await sent('library.refresh')).length;
  await push(inFolder());
  assert.equal((await sent('library.refresh')).length, requests);
  await click('#open-mcp');
  assert.equal((await sent('library.refresh')).length, requests + 1);
  await size(376);
  console.log('PASS MCP detail lines, turning off a changed server, limit message and reload after it goes stale');

  // Cursor: only offered in a folder, switches report Cursor's state, and /mcp and /resume
  // open their sheets without sending a message.
  await open();
  await push(state({chat: {agents: [...agents, cursorAgent]}}), target());
  assert.deepEqual(await evaluate('[...document.querySelector("#agent").options].map(o => o.value)'), ['claude', 'codex']);
  await push(inCursor({library: cursorLibrary}), target());
  assert.deepEqual(await evaluate('[...document.querySelector("#agent").options].map(o => o.value)'), ['claude', 'codex', 'cursor']);
  assert.equal(await evaluate('document.querySelector("#effort-field").hidden'), true);
  await type('#input', '/mcp');
  await press('Enter', 'Enter', 13);
  assert.deepEqual(await evaluate('[document.querySelector("#sheet").open, document.querySelector("#sheet").dataset.kind, document.querySelector("#input").value]'),
    [true, 'mcp', '']);
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".server .switch")].map(s => [s.getAttribute("aria-checked"), s.disabled])'),
    [['true', false], ['false', false], ['true', false], ['false', true]]);
  await click('[data-focus="switch:workspace:storybook"]');
  assert.deepEqual(await sent('mcp.toggle'),
    [{action: 'mcp.toggle', id: 'workspace:storybook', fingerprint: cursorServers[1].fingerprint, enabled: true}]);
  await escape();
  await type('#input', '/resume');
  await press('Enter', 'Enter', 13);
  assert.equal(await evaluate('document.querySelector("#sheet").dataset.kind'), 'history');
  assert.deepEqual(await sent('send'), []);
  await escape();
  await type('#input', '/run-checks the app');
  await press('Enter', 'Enter', 13);
  assert.deepEqual(await sent('send'), [{action: 'send', text: '/run-checks the app', windowId: 1}]);
  await click('#workspace-toggle');
  await type('#workspace-path', '  ~/work/other ');
  await evaluate('document.querySelector("#workspace-path-form").requestSubmit()');
  assert.deepEqual(await sent('workspace.enter'), [{action: 'workspace.enter', path: '~/work/other'}]);
  await push(inFolder());
  assert.equal(await evaluate('document.querySelector("#workspace-path-form").hidden'), true);
  console.log('PASS Cursor agent, MCP switches, panel commands and the typed folder path');

  // A question is sent once every part has a choice; picks survive a streaming update.
  await open();
  await push(asking(choice()), target());
  const primary = 'document.querySelector(".question-actions .primary")';
  assert.deepEqual(await evaluate('[' + primary + '.disabled, document.querySelector("#status-text").textContent]'),
    [true, 'Waiting for your answer']);
  const pick = i => evaluate('document.querySelectorAll(".question-option")[' + i + '].click()');
  await pick(0); await pick(1); await pick(2); await pick(3); await pick(2);
  await push({type: 'message', index: 2, message: {role: 'notice', text: 'Still working'}});
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".question-option")].map(o => o.getAttribute("aria-pressed"))'),
    ['false', 'true', 'false', 'true']);
  await evaluate(primary + '.click()');
  assert.deepEqual(await sent('answer'), [{action: 'answer', id: 'q1', skip: false,
    answers: [{question: 'db', options: ['lite']}, {question: 'run', options: ['lint']}]}]);
  await open();
  await push(asking(planCard), target());
  await evaluate('document.querySelector(".question-actions .ghost").click()');
  assert.deepEqual(await sent('answer'), [{action: 'answer', id: 'q2', answers: [], skip: true}]);
  await push(state({chat: {messages: richReply}}), target());
  assert.deepEqual(await evaluate('[document.querySelectorAll(".assistant table tr").length, document.querySelectorAll(".task-mark").length, document.querySelectorAll(".assistant li pre").length]'),
    [3, 2, 1]);
  console.log('PASS question and plan cards, and Markdown replies');

  // Slash menu: built-ins, then skills; typing / loads the library once.
  await open();
  await push(inFolder(), target());
  await type('#input', '/');
  await push(inFolder());
  assert.equal((await sent('library.refresh')).length, 1);
  await push(withLibrary({skills: [...skills, skill('global', 'clear', 'Shadowed'), skill('global', 'run-checks', 'Shadowed')]}));
  const commands = () => evaluate('[...document.querySelectorAll("#slash-menu [role=option] code")].map(n => n.textContent)');
  assert.deepEqual(await commands(), ['/model', '/effort', '/compact', '/clear', ...skills.map(s => '/' + s.name)]);
  await type('#input', '/run');
  assert.deepEqual(await commands(), ['/run-checks']);
  await press('Enter', 'Enter', 13);
  assert.deepEqual(await evaluate('[document.querySelector("#input").value, document.querySelector("#slash-menu").hidden]'), ['/run-checks ', true]);
  await press('Enter', 'Enter', 13);
  assert.deepEqual(await sent('send'), [{action: 'send', text: '/run-checks', windowId: 1}]);
  await push(withLibrary({skills: [skill('workspace', 'review-all', ''), skill('global', 'review', '')]}));
  await type('#input', '/review');
  assert.deepEqual(await commands(), ['/review', '/review-all']);
  console.log('PASS slash menu lists skills after built-ins and inserts them');

  // Conversation rendering.
  await open();
  await push(running);
  assert.deepEqual(await evaluate('[...document.querySelectorAll("[data-key]")].map(n => n.className)'), ['user', 'steps running']);
  assert.equal(await evaluate('document.querySelector(".steps-head").textContent'), 'Reading localhost:3000/login· 3 steps');
  assert.equal(await evaluate('document.querySelector("#status-text").className'), 'shimmer');
  await open();
  await push(state({chat: {running: true, messages: [askTokio]}}));
  assert.equal(await evaluate('[...document.querySelectorAll("[data-key]")].at(-1).textContent'), 'Thinking…');
  await open();
  await push(state({chat: {messages: [...turnOne, ...turnTwo]}}));
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".steps-head")].map(n => n.textContent)'), ['Ran 4 steps', 'Ran 4 steps· 1 error']);
  assert.equal(await evaluate('document.querySelector(".notice").textContent'), 'Stopped.');

  // A streaming token rebuilds only its own block: expanded groups keep their node, the
  // reader's scroll position and text selection stay put.
  const streaming = state({chat: {running: true, messages: [...turnOne, ...turnTwo, {role: 'user', text: 'Open the first repo'},
    tool('s1', 'click', {uid: 'e104'}, 'ok', 'click "microsoft / markitdown" (e104) done.'),
    {role: 'assistant', text: 'The first repo is **markitdown**'}]}});
  await open();
  await push(streaming);
  const before = await evaluate(`(() => {
    document.querySelectorAll('.steps-head').forEach(h => h.click());
    window.groups = [...document.querySelectorAll('.steps')];
    log.scrollTop = 40;
    getSelection().selectAllChildren(document.querySelector('.user'));
    return {scroll: log.scrollTop, selection: getSelection().toString()};
  })()`);
  const messages = streaming.chat.messages;
  await push({type: 'message', index: messages.length - 1, message: {...messages.at(-1), text: messages.at(-1).text + ' with 81k stars.'}});
  assert.deepEqual(await evaluate(`(() => {
    const groups = [...document.querySelectorAll('.steps')];
    return {same: groups.length === window.groups.length && groups.every((g, i) => g === window.groups[i]),
      open: groups.map(g => g.querySelector('.steps-head').getAttribute('aria-expanded')),
      scroll: log.scrollTop, selection: getSelection().toString(),
      text: document.querySelector('.assistant.streaming').textContent};
  })()`), {same: true, open: ['true', 'true', 'true'], scroll: before.scroll, selection: before.selection,
    text: 'The first repo is markitdown with 81k stars.'});
  console.log('PASS conversation rendering; streaming kept 3 expanded step groups, scroll', before.scroll, 'and the selection');

  await page('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
  await push(running);
  assert.deepEqual(await evaluate(`(() => {
    const label = getComputedStyle(document.querySelector('.steps-head .label'));
    const button = getComputedStyle(document.querySelector('.steps-head'));
    return [label.animationName, label.color === button.color, document.getAnimations().length];
  })()`), ['none', true, 0]);
  await click('#open-history');
  assert.equal(await evaluate('document.getAnimations().length'), 0);
  assert.deepEqual(await evaluate('errors'), []);
  console.log('PASS reduced motion runs no animation');
} finally {
  socket?.close();
  if (browser.exitCode === null) { browser.kill(); await once(browser, 'exit'); }
  await rm(profile, {recursive: true, force: true, maxRetries: 10, retryDelay: 200}).catch(() => {});
}
