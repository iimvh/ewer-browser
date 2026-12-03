import assert from 'node:assert/strict';
import {spawn, execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {readFile, writeFile, appendFile, mkdir, readdir, stat, copyFile, mkdtemp, rm} from 'node:fs/promises';
import {join, resolve, dirname} from 'node:path';
import {tmpdir, loadavg, cpus} from 'node:os';
import {fileURLToPath} from 'node:url';
import {gzipSync, gunzipSync} from 'node:zlib';
import {setTimeout as wait} from 'node:timers/promises';
import {builds, startBrowser, repo} from './harness.mjs';
import {chromium} from '../lib/test-chromium.mjs';
import {loadAgentAdapter} from './agent-collection-adapter.mjs';
import {tasks as controlled, actionChecks, startFixtures} from './actions-fixtures.mjs';
import {publicTasks, publicSelection, checkPublicStart, verifyPublic} from './actions-public.mjs';
import {gradeOutcome, gradeExecution, enforceBudget, summarize} from './actions-analysis.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const native = execFileSync('which', ['codex'], {encoding: 'utf8'}).trim();
const {adapter, source: adapterSource} = await loadAgentAdapter(native);
const allTasks = [...controlled.filter(t => t.split !== 'development'), ...publicTasks];
const mode = process.argv[2], session = resolve(process.argv[3] ?? join(here, 'runs', 'actions-2026-12-03'));
const save = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n');
const hash = value => createHash('sha256').update(value).digest('hex');
const exists = path => stat(path).then(() => true, () => false);
const log = (phase, decision, why, evidence, result) => appendFile(join(session, 'decisions.tsv'),
  [new Date().toISOString(), phase, decision, why, evidence, result].map(v => String(v).replace(/[\t\r\n]/g, ' ')).join('\t') + '\n');

async function sourceFiles() {
  const tracked = execFileSync('git', ['ls-files', 'apps/extension/src', 'apps/host', 'crates', 'Cargo.toml', 'Cargo.lock', 'tools/eval', 'tools/lib'], {cwd: repo, encoding: 'utf8'}).trim().split('\n');
  const added = (await readdir(here)).filter(name => name.startsWith('actions-')).map(name => 'tools/eval/' + name);
  return [...new Set([...tracked.filter(path => !path.includes('/reports/')), ...added])].sort();
}
async function freezeSources() {
  const result = {};
  for (const path of await sourceFiles()) result[path] = (await readFile(join(repo, path))).toString('base64');
  return result;
}
async function checkFreeze(freeze) {
  for (const [path, expected] of Object.entries(freeze.hashes)) assert.equal(hash(await readFile(join(repo, path))), expected, 'Source drift: ' + path);
  for (const [path, expected] of Object.entries(freeze.binaries)) assert.equal(hash(await readFile(path)), expected, 'Binary drift: ' + path);
  for (const [name, bytes] of Object.entries(freeze.configuration)) assert.equal(hash(await readFile(join(session, name))), hash(Buffer.from(bytes, 'base64')), 'Configuration drift: ' + name);
}
function rpcClient(child, trace) {
  let next = 0;
  const pending = new Map();
  const lines = createInterface({input: child.stdout});
  lines.on('line', line => {
    const message = JSON.parse(line);
    trace.push({direction: 'response', message, at: new Date().toISOString()});
    const callback = pending.get(message.id);
    if (callback) { pending.delete(message.id); clearTimeout(callback.timer); callback.resolve(message); }
  });
  return {rpc(method, params = {}) {
    const request = {jsonrpc: '2.0', id: ++next, method, params};
    trace.push({direction: 'request', message: request, at: new Date().toISOString()});
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(request.id); reject(Error('Direct MCP deadline exceeded')); }, 60000);
      pending.set(request.id, {resolve, timer});
      child.stdin.write(JSON.stringify(request) + '\n');
    });
  }, close() { for (const item of pending.values()) clearTimeout(item.timer); lines.close(); child.stdin.end(); child.kill(); }};
}

async function makeEnvironment(prefix, task, rep) {
  const fixture = await startFixtures();
  let browser, observer;
  const cwd = await mkdtemp(join(tmpdir(), 'parcel-desk-'));
  try {
    browser = await startBrowser(1);
    const {targetId} = (await browser.cdp('Target.getTargets')).targetInfos.find(t => t.type === 'service_worker' && t.url.endsWith('/background/worker.js'));
    const worker = (await browser.cdp('Target.attachToTarget', {targetId, flatten: true})).sessionId;
    async function evaluate(page, expression) {
      const result = await browser.cdp('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}, page.sessionId);
      if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value;
    }
    const sw = expression => evaluate({sessionId: worker}, expression);
    const userURL = rep % 2 ? fixture.origin + '/personal' : 'about:blank#personal-desk';
    const userTab = await sw('(async()=>{const user=await chrome.tabs.create({url:' + JSON.stringify(userURL) + ',active:true});globalThis.__deskActivity=[];chrome.tabs.onActivated.addListener(info=>globalThis.__deskActivity.push({...info,at:Date.now()}));return {id:user.id,windowId:user.windowId,url:' + JSON.stringify(userURL) + '}})()');
    const sessions = new Map();
    async function pages() {
      const found = (await browser.cdp('Target.getTargets')).targetInfos.filter(t => t.type === 'page' && t.url !== userURL && !t.url.startsWith('chrome-extension:') && t.url !== 'about:blank');
      const output = [];
      for (const page of found) {
        try {
          if (!sessions.has(page.targetId)) sessions.set(page.targetId, (await browser.cdp('Target.attachToTarget', {targetId: page.targetId, flatten: true})).sessionId);
          output.push({...page, sessionId: sessions.get(page.targetId)});
        } catch (error) { output.push({...page, observationError: String(error)}); }
      }
      return output;
    }
    let previousMutations = 0, initialPublic = null, beforePages = [];
    const bindings = new Map();
    async function observe(request, phase, response) {
      const current = await pages(), targets = [], dom = [];
      if (phase === 'before') beforePages = current.map(p => p.targetId);
      if (phase === 'after' && response && request.params.name === 'open_tab') {
        const created = current.filter(p => !beforePages.includes(p.targetId) && p.url === request.params.arguments.url);
        try {
          const text = response.result.content.find(c => c.type === 'text').text;
          const handle = JSON.parse(text.split('\n')[0]).tab;
          if (handle && created.length === 1) bindings.set(handle, created[0].targetId);
        } catch {}
      }
      if (phase === 'after' && response && request.params.name === 'list_tabs') {
        try {
          const listed = JSON.parse(response.result.content.find(c => c.type === 'text').text).tabs;
          for (const tab of listed) {
            const matching = current.filter(p => p.url === tab.url);
            if (matching.length === 1) bindings.set(tab.tab, matching[0].targetId);
          }
        } catch {}
      }
      const boundPage = current.find(p => p.targetId === bindings.get(request.params.arguments?.tab));
      const backendNodeId = Number(request?.params?.arguments?.uid?.slice(1));
      if (backendNodeId) for (const page of boundPage ? [boundPage] : current) {
        try {
          const {object} = await browser.cdp('DOM.resolveNode', {backendNodeId}, page.sessionId);
          try {
            const result = await browser.cdp('Runtime.callFunctionOn', {objectId: object.objectId,
              functionDeclaration: `function(){return {id:this.id??null,name:this.name??null,tag:this.tagName,type:this.type??null,value:this.value??null,checked:this.checked??null,connected:this.isConnected,text:this.textContent?.slice(0,200),selectedLabels:this.options?[...this.selectedOptions].map(o=>o.label):null}}`, returnByValue: true}, page.sessionId);
            if (result.result.value?.connected) targets.push({targetId: page.targetId, url: page.url, backendNodeId, ...result.result.value});
          } finally { await browser.cdp('Runtime.releaseObject', {objectId: object.objectId}, page.sessionId).catch(() => {}); }
        } catch { /* A node can be stale or belong to another page. Retain missing coverage. */ }
      }
      if (phase === 'before' && request.params.arguments?.tab && targets.length === 1) bindings.set(request.params.arguments.tab, targets[0].targetId);
      for (const page of current.filter(p => p.url.startsWith(fixture.origin))) for (const check of actionChecks[task.id] ?? []) {
        if (!check.dom || dom.some(e => e.selector === check.dom.selector)) continue;
        const selector = check.dom.selector;
        const evidence = await evaluate(page, '(()=>{const e=document.querySelector(' + JSON.stringify(selector) + ');return {present:!!e,text:e?.textContent??null}})()');
        dom.push({selector, url: page.url, ...evidence});
      }
      const focus = await sw('(async()=>({active:(await chrome.tabs.query({active:true})).map(t=>({id:t.id,url:t.url,windowId:t.windowId})),events:globalThis.__deskActivity}))()');
      const mutations = fixture.events.filter(e => e.kind === 'mutation');
      const newMutations = phase === 'after' ? mutations.slice(previousMutations) : [];
      if (phase === 'before') previousMutations = mutations.length;
      if (task.url && !initialPublic && phase === 'after' && request.params.name === 'open_tab' && request.params.arguments.url === task.url) {
        initialPublic = await checkPublicStart(task, {pages: current, evaluate});
      }
      const bound = current.find(p => p.targetId === bindings.get(request.params.arguments?.tab));
      let history = null;
      if (bound && request.params.name === 'navigate') {
        try { history = await browser.cdp('Page.getNavigationHistory', {}, bound.sessionId); } catch {}
      }
      return {at: new Date().toISOString(), pages: current.map(({sessionId, ...page}) => page), targets, dom, focus, newMutations, state: fixture.state,
        boundPage: bound ? {targetId: bound.targetId, url: bound.url, history} : null};
    }
    const observations = [];
    observer = createServer(async (request, response) => {
      try {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const entry = JSON.parse(Buffer.concat(chunks).toString());
        const evidence = await observe(entry.request, entry.phase, entry.response);
        const value = {...entry, evidence}; observations.push(value);
        await appendFile(prefix + '.observations.jsonl', JSON.stringify(value) + '\n');
        response.end('{}');
      } catch (error) { response.writeHead(500); response.end(String(error)); }
    }).listen(0, '127.0.0.1');
    await once(observer, 'listening');
    const bridge = join(cwd, 'connection.mjs');
    await copyFile(join(here, 'actions-bridge.mjs'), bridge);
    const config = prefix + '.connection.json';
    await save(config, {program: browser.program, env: browser.hostEnv, log: prefix + '.mcp.jsonl', maximumCalls: 40,
      observer: 'http://127.0.0.1:' + observer.address().port});
    const catalog = join(session, 'model-catalog.json');
    return {browser, fixture, cwd, userTab, observations, evaluate, pages, observe,
      get initialPublic() { return initialPublic; },
      server: {command: process.execPath, args: [bridge, config], modelCatalog: catalog},
      async finish() {
        const deadline = Date.now() + 5000;
        let final, goal;
        do {
          const current = await pages();
          final = {state: fixture.state, events: fixture.events, pages: current.map(({sessionId, ...p}) => p)};
          if (task.url) final.public = await verifyPublic(task, {pages: current, evaluate});
          goal = task.url ? final.public.goal : JSON.stringify(final.state) === JSON.stringify(task.expected);
          if (goal || Date.now() >= deadline) break;
          await wait(200);
        } while (true);
        const focus = await sw('(async()=>({active:(await chrome.tabs.query({active:true})).map(t=>({id:t.id,url:t.url,windowId:t.windowId})),events:globalThis.__deskActivity}))()');
        return {final, focus: {userTab, ...focus, preserved: !focus.events.some(e => e.windowId === userTab.windowId && e.tabId !== userTab.id)
          && focus.active.some(t => t.id === userTab.id)}};
      },
      async close() { observer.closeAllConnections(); observer.close(); await fixture.close(); await browser.close(); await rm(cwd, {recursive: true, force: true}); },
    };
  } catch (error) { observer?.close(); await fixture.close(); await browser?.close(); await rm(cwd, {recursive: true, force: true}); throw error; }
}

function attachObservations(calls, observations) {
  let index = 0;
  for (const call of calls) {
    const before = observations.slice(index).findIndex(e => e.phase === 'before' && e.request.params.name === call.name);
    if (before < 0) continue;
    index += before;
    const requestId = observations[index].request.id;
    call.before = observations[index].evidence;
    call.after = observations.slice(index + 1).find(e => e.phase === 'after' && e.request.id === requestId)?.evidence;
    index++;
  }
}

async function execute(task, spec, directory) {
  const prefix = join(directory, 'trace');
  const row = {...spec, status: 'infrastructure', calls: [], started: new Date().toISOString()};
  let env;
  try {
    env = await makeEnvironment(prefix, task, spec.rep);
    row.origin = env.fixture.origin;
    if (spec.mode === 'agent') {
      const prompt = task.prompt.replaceAll('{origin}', row.origin);
      await writeFile(join(directory, 'prompt.txt'), prompt);
      Object.assign(row, await adapter.invoke({cwd: env.cwd, prompt, server: env.server, prefix, timeout: 180000}));
      row.calls = await adapter.traffic(prefix + '.mcp.jsonl');
      attachObservations(row.calls, env.observations);
    } else {
      const trace = [];
      const child = spawn(env.browser.program, ['mcp'], {env: {...process.env, ...env.browser.hostEnv}, stdio: ['pipe', 'pipe', 'pipe']});
      let stderr = '';
      child.stderr.on('data', chunk => { stderr += chunk; });
      const client = rpcClient(child, trace);
      let text = '', tab = null, outline = [];
      const started = performance.now();
      try {
        await client.rpc('initialize', {protocolVersion: '2024-11-05', capabilities: {}, clientInfo: {name: 'parcel-desk', version: '1'}});
        await client.rpc('tools/list');
        const api = {origin: row.origin, text: () => text, tab: () => tab,
          uid(pattern, occurrence = 0) {
            const lines = outline.filter(line => pattern.test(line) && /\[e\d+\]|\]\(e\d+\)/.test(line));
            assert(lines[occurrence], 'Known target not found: ' + pattern + '\n' + text);
            return /\[(e\d+)\]|\]\((e\d+)\)/.exec(lines[occurrence]).slice(1).find(Boolean);
          },
          async call(name, args = {}, metadata = {}) {
            const request = {params: {name, arguments: args}};
            const call = {name, arguments: args, ...metadata};
            row.calls.push(call);
            await appendFile(prefix + '.calls.jsonl', JSON.stringify({phase: 'attempt', ...call}) + '\n');
            call.before = await env.observe(request, 'before');
            const reply = await client.rpc('tools/call', {name, arguments: args});
            call.result = reply.result; call.error = reply.error;
            call.after = await env.observe(request, 'after', reply);
            await appendFile(prefix + '.calls.jsonl', JSON.stringify(call) + '\n');
            text = reply.result?.content?.filter(c => c.type === 'text').map(c => c.text).join('\n') ?? '';
            const newLines = text.split('\n');
            if (['open_tab', 'snapshot', 'navigate'].includes(name)) outline = newLines;
            else {
              for (const line of newLines) {
                const uid = /\[(e\d+)\]|\]\((e\d+)\)/.exec(line)?.slice(1).find(Boolean);
                if (uid) {
                  const old = outline.findIndex(value => value.includes('[' + uid + ']') || value.includes('](' + uid + ')'));
                  if (old >= 0) outline[old] = line; else outline.push(line);
                }
              }
            }
            if (name === 'open_tab') { try { tab = JSON.parse(text.split('\n')[0]).tab; } catch {} }
            return reply.result ?? {error: reply.error, isError: true};
          }};
        await task.direct(api);
        row.status = 'completed';
      } catch (error) { row.status = 'controller_error'; row.error = String(error); }
      finally { row.seconds = (performance.now() - started) / 1000; client.close(); await save(prefix + '.rpc.json', trace); await writeFile(prefix + '.stderr', stderr); }
    }
    Object.assign(row, await env.finish());
    row.initialPublic = env.initialPublic;
    row.infrastructure = Boolean(row.initialPublic?.infraFailure || row.status === 'infrastructure');
    row.outcome = enforceBudget(row, gradeOutcome(task, row));
  } catch (error) { row.error = String(error); row.infrastructure = true; row.outcome = enforceBudget(row, {pass: false, goal: null, unintended: null, wrongTargets: null, unknown: true}); }
  finally {
    for (const call of row.calls) call.execution = gradeExecution(call, task);
    await save(join(directory, 'result.json'), row); await env?.close();
  }
  return row;
}

if (mode === 'preflight') {
  assert(!await exists(session), 'Fresh session required');
  await mkdir(session, {recursive: true});
  await writeFile(join(session, 'decisions.tsv'), 'ts\tphase\tdecision\twhy\tevidence\tresult\n');
  await log('frame', 'Measure unchanged production; retain every scheduled run', 'User requested issue 7 evaluation without bypass', 'tools/eval/actions-protocol.md', 'open');
  await adapter.prepareCatalog(session);
  await save(join(session, 'public-selection.json'), publicSelection);
  for (const name of ['python', 'calendar']) if (await exists('/tmp/actions-public-' + name + '.html')) await copyFile('/tmp/actions-public-' + name + '.html', join(session, 'selection-' + name + '.html'));
  const env = await makeEnvironment(join(session, 'catalog'), controlled[0], 1);
  try {
    const actual = await adapter.inspectCatalog({cwd: env.cwd, server: env.server, prefix: join(session, 'catalog')});
    await save(join(session, 'catalog-verified.json'), actual);
  } finally { await env.close(); }
  for (const task of controlled.filter(t => t.split === 'development')) for (const side of ['direct', 'agent']) {
    const dir = join(session, 'development-' + task.id + '-' + side); await mkdir(dir);
    const result = await execute(task, {task: task.id, rep: 1, mode: side, scored: false}, dir);
    console.log(JSON.stringify({development: task.id, mode: side, status: result.status, outcome: result.outcome.pass, error: result.error}));
  }
  await log('preflight', 'Captured catalog and ran development tasks', 'Validate connection and state oracles before freeze', 'catalog-verified.json', 'retained');
} else if (mode === 'freeze') {
  assert(await exists(join(session, 'catalog-verified.json')), 'Preflight required');
  assert(!await exists(join(session, 'freeze.json')), 'Cannot overwrite freeze');
  const source = await freezeSources();
  const schedule = [];
  for (let rep = 1; rep <= 5; rep++) {
    const ordered = [...allTasks.slice(rep - 1), ...allTasks.slice(0, rep - 1)];
    for (let index = 0; index < ordered.length; index++) for (const side of (rep + index) % 2 ? ['direct', 'agent'] : ['agent', 'direct']) {
      schedule.push({index: schedule.length, task: ordered[index].id, rep, mode: side, scored: true});
    }
  }
  const binaries = {};
  for (const path of [builds.spike.exe, chromium, native, process.execPath]) binaries[path] = hash(await readFile(path));
  const configuration = {};
  for (const name of ['model-catalog-original.json', 'model-catalog.json', 'catalog-verified.json', 'catalog.request.json', 'selection-python.html', 'selection-calendar.html']) configuration[name] = (await readFile(join(session, name))).toString('base64');
  const freeze = {created: new Date().toISOString(), revision: execFileSync('git', ['rev-parse', 'HEAD'], {cwd: repo, encoding: 'utf8'}).trim(), configuration,
    productionRevision: '974dd9ce38bf918ec5111729d713e997b7989ffd',
    model: adapter.model, effort: adapter.effort, schedule, tasks: allTasks.map(({direct, ...task}) => task), publicSelection,
    hashes: Object.fromEntries(Object.entries(source).map(([path, bytes]) => [path, hash(Buffer.from(bytes, 'base64'))])), binaries,
    browserVersion: execFileSync(chromium, ['--version'], {encoding: 'utf8'}).trim(), node: process.version,
    cliVersion: execFileSync(native, ['--version'], {encoding: 'utf8'}).trim(), load: loadavg(), cores: cpus().length,
    adapterHash: hash(adapterSource), source};
  await save(join(session, 'freeze.json'), freeze);
  await mkdir(join(session, 'runs'));
  await log('freeze', 'Froze sources, configuration, and 70-run schedule', 'Prevent tuning tasks or scoring after exposure', 'freeze.json', 'frozen');
  console.log(JSON.stringify({scheduled: schedule.length, tasks: allTasks.map(t => t.id), model: freeze.model, effort: freeze.effort}));
} else if (mode === 'run') {
  const freeze = JSON.parse(await readFile(join(session, 'freeze.json')));
  await checkFreeze(freeze);
  for (const spec of freeze.schedule) {
    const task = allTasks.find(t => t.id === spec.task), directory = join(session, 'runs', String(spec.index).padStart(3, '0'));
    if (await exists(join(directory, 'result.json'))) continue;
    assert(!await exists(directory), 'Interrupted run has artifacts; preserve and adjudicate before resuming: ' + directory);
    await mkdir(directory);
    await save(join(directory, 'scheduled.json'), spec);
    const row = await execute(task, spec, directory);
    await log('run', [spec.index, spec.task, spec.mode, spec.rep].join(' '), 'Frozen schedule; no replacement retries', 'runs/' + String(spec.index).padStart(3, '0') + '/result.json', row.outcome.pass ? 'pass' : row.status);
    console.log(JSON.stringify({index: spec.index, task: spec.task, mode: spec.mode, rep: spec.rep, status: row.status, pass: row.outcome.pass, focus: row.focus?.preserved, infrastructure: row.infrastructure, seconds: row.seconds, error: row.error}));
    await checkFreeze(freeze);
  }
} else if (mode === 'report' || mode === 'verify') {
  const archivePath = join(session, 'evidence.json.gz');
  let archive;
  if (mode === 'verify') archive = JSON.parse(gunzipSync(await readFile(archivePath)));
  else {
    const freeze = JSON.parse(await readFile(join(session, 'freeze.json')));
    await checkFreeze(freeze);
    const rows = [];
    const reviews = await exists(join(session, 'reviews.json')) ? JSON.parse(await readFile(join(session, 'reviews.json'))) : {};
    for (const spec of freeze.schedule) {
      const path = join(session, 'runs', String(spec.index).padStart(3, '0'), 'result.json');
      if (await exists(path)) { const row = JSON.parse(await readFile(path)); row.review = reviews[spec.index] ?? null; rows.push(row); }
    }
    const development = [];
    for (const name of await readdir(session)) if (name.startsWith('development-') && await exists(join(session, name, 'result.json'))) development.push(JSON.parse(await readFile(join(session, name, 'result.json'))));
    archive = {freeze, rows, development, decisions: await readFile(join(session, 'decisions.tsv'), 'utf8')};
  }
  for (const [path, bytes] of Object.entries(archive.freeze.source)) {
    assert.equal(hash(Buffer.from(bytes, 'base64')), archive.freeze.hashes[path], 'Embedded source hash mismatch');
    if (path.startsWith('tools/eval/actions-')) assert.equal(hash(await readFile(join(repo, path))), archive.freeze.hashes[path], 'Regrading source differs');
  }
  const seen = new Set();
  for (const row of archive.rows) {
    assert(!seen.has(row.index), 'Duplicate run'); seen.add(row.index);
    assert.deepEqual(Object.fromEntries(Object.keys(archive.freeze.schedule[row.index]).map(key => [key, row[key]])), archive.freeze.schedule[row.index]);
    const task = allTasks.find(t => t.id === row.task);
    const outcome = enforceBudget(row, gradeOutcome(task, row));
    assert.deepEqual(outcome, row.outcome, 'Regraded result differs: ' + row.index);
    for (const call of row.calls) assert.deepEqual(gradeExecution(call, task), call.execution, 'Action grade differs: ' + row.index);
  }
  const summary = summarize(archive.rows, archive.freeze.schedule, allTasks);
  if (mode === 'report') {
    await save(join(session, 'summary.json'), {planned: archive.freeze.schedule.length, retained: archive.rows.length, summary});
    await writeFile(archivePath, gzipSync(JSON.stringify(archive)));
  }
  console.log(JSON.stringify({verified: true, planned: archive.freeze.schedule.length, retained: archive.rows.length, summary}, null, 2));
} else throw Error('Usage: actions-study.mjs preflight|freeze|run|report|verify SESSION');
