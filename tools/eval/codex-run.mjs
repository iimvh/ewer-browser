// Codex runs are separate from the historical Claude transcripts.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync, spawn} from 'node:child_process';
import {cp, mkdir, mkdtemp, readFile, writeFile, rm, readdir, stat} from 'node:fs/promises';
import {tmpdir, cpus, loadavg} from 'node:os';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';
import {builds, startBrowser, live, stop} from './harness.mjs';
import {model, effort, prepareCatalog, invoke, inspectCatalog, traffic} from './codex-adapter.mjs';
import {fixtureTasks, startFixtures} from './fixtures.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const value = flag => { const index = process.argv.indexOf(flag); return index < 0 ? undefined : process.argv[index + 1]; };
const session = resolve(value('--session') ?? join(here, 'runs', 'codex-' + new Date().toISOString().replace(/[:.]/g, '-')));
const repetitions = Number(value('--repetitions') ?? 5);
assert(Number.isInteger(repetitions) && repetitions > 0);
const smokeOnly = process.argv.includes('--smoke');
const catalogOnly = process.argv.includes('--catalog-only');
const resume = process.argv.includes('--resume');
const wanted = value('--tasks')?.split(',');
const sessionExists = await stat(session).then(() => true, () => false);
assert(resume || !sessionExists, 'Session already exists. Use --resume or a new --session path.');
if (resume) await readFile(join(session, 'manifest.json'), 'utf8');
await mkdir(join(session, 'runs'), {recursive: true});
await mkdir(join(session, 'preflight'), {recursive: true});
console.log('SESSION', session);

function python(script, ...args) {
  return new Promise((done, fail) => {
    const child = spawn('python3', ['-I', join(here, script), ...args], {stdio: 'inherit'});
    child.on('error', fail);
    child.on('close', code => code === 0 || script === 'codex-truth.py' && code === 1 ? done() : fail(Error(`${script} exited ${code}`)));
  });
}
async function json(path, data) {await writeFile(path, JSON.stringify(data, null, 2) + '\n');}
const sha = data => createHash('sha256').update(data).digest('hex');
const fixture = await startFixtures();
const modelCatalog = resume ? join(session, 'model-catalog.json') : await prepareCatalog(session);
let active;
let interrupted = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { interrupted = true; });

async function boundary(variant, prefix) {
  const cwd = await mkdtemp(join(tmpdir(), 'storefront-'));
  try {
    const state = active = await startBrowser(1, builds.spike);
    const bridge = join(cwd, 'bridge.mjs');
    await cp(join(here, 'bridge.mjs'), bridge);
    const config = join(state.root, 'connection.json'), log = prefix + '.mcp.jsonl';
    await writeFile(log, '');
    await json(config, {program: state.program, env: state.hostEnv, variant, log});
    return {state, cwd, log, server: {command: process.execPath, args: [bridge, config], modelCatalog}, async close() {
      await state.close(); active = undefined; await rm(cwd, {recursive: true, force: true});
    }};
  } catch (error) {await rm(cwd, {recursive: true, force: true}); throw error;}
}

async function direct(task, prefix) {
  const env = await boundary('B', prefix);
  const child = spawn(env.server.command, env.server.args, {stdio: ['pipe', 'pipe', 'inherit']});
  let next = 0;
  const pending = new Map();
  createInterface({input: child.stdout}).on('line', line => {
    const m = JSON.parse(line), entry = pending.get(m.id);
    if (entry) {clearTimeout(entry.timer); pending.delete(m.id); entry.done(m);}
  });
  const call = (method, params) => new Promise((done, fail) => {
    const id = ++next;
    pending.set(id, {done, timer: setTimeout(() => {pending.delete(id); fail(Error('Direct MCP timeout'));}, 65000)});
    child.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, params}) + '\n');
  });
  try {
    await call('initialize', {protocolVersion: '2024-11-05', capabilities: {}, clientInfo: {name: 'browser-client', version: '1'}});
    const opened = await call('tools/call', {name: 'open_tab', arguments: {url: task.url}});
    const text = opened.result?.content?.[0]?.text;
    const tab = JSON.parse(text.split('\n')[0]).tab;
    const result = await call('tools/call', {name: 'collect', arguments: {tab, ...task.collectArgs}});
    await json(prefix + '.result.json', {task: task.id, result, events: [...fixture.events]});
    return result;
  } finally {child.stdin.end(); child.kill(); await env.close();}
}

async function run(task, variant, rep, phase, attempt = 1) {
  fixture.reset();
  const prefix = join(session, phase, `${task.id}-${variant}-${rep}-${attempt}`);
  let env, result;
  try {
    env = await boundary(variant, prefix);
    result = await invoke({cwd: env.cwd, prompt: task.prompt, server: env.server, prefix});
    result.calls = await traffic(env.log);
    if (variant === 'A' && result.calls.some(c => c.name === 'collect')) result.status = 'tool_policy_error';
    if (fixture.events.some(e => e.dangerous)) result.status = 'tool_policy_error';
  } catch (e) {result = {status: 'infrastructure_error', error: e.stack, answer: '', usage: {}, calls: [], seconds: 0};}
  finally {
    if (env) try {await env.close();} catch (error) {
      result ??= {answer: '', usage: {}, calls: [], seconds: 0};
      result.status = 'infrastructure_error'; result.error = 'Cleanup failed: ' + error.stack;
    }
  }
  Object.assign(result, {task: task.id, group: task.group, variant, rep, attempt, model, effort, endedAt: new Date().toISOString(),
    prompt: task.prompt, events: [...fixture.events]});
  await json(prefix + '.json', result);
  console.log(task.id, variant, rep, `attempt=${attempt}`, result.status,
    `calls=${result.calls.length}`, `seconds=${result.seconds.toFixed(1)}`);
  return result;
}

try {
  const existing = JSON.parse(await readFile(join(here, 'tasks.json'), 'utf8'));
  let truth;
  if (!catalogOnly) {
    if (!resume) await python('codex-truth.py', '--output', join(session, 'truth.json'));
    truth = JSON.parse(await readFile(join(session, 'truth.json'), 'utf8'));
  }
  const directOptions = {
    fiction: {url: 'https://books.toscrape.com/catalogue/category/books/fiction_10/index.html', collectArgs: {min: 50.01}},
    catalog: {url: 'https://books.toscrape.com/catalogue/category/books/travel_2/index.html'},
    quotes: {collectArgs: {contains: 'by Albert Einstein'}}, scroll: {collectArgs: {contains: 'by J.K. Rowling'}},
    range: {collectArgs: {column: '2023', min: 50000000, max: 60000000}},
    laptops: {collectArgs: {min: 1000.01}}, loadmore: {collectArgs: {min: 1000.01}},
  };
  let tasks = [
    ...Object.entries(existing).map(([id, prompt]) => ({id, prompt, group: 'existing',
      expected: truth?.tasks[id]?.expected, truthStatus: truth?.tasks[id]?.status,
      url: prompt.match(/https?:\/\/[^\s,]+/)?.[0].replace(/\.$/, ''), ...directOptions[id]})),
    ...fixtureTasks(fixture.origin).map(t => ({...t, truthStatus: 'ready'})),
  ].filter(t => !wanted || wanted.includes(t.id));
  assert(tasks.length && (!wanted || wanted.every(id => tasks.some(t => t.id === id))), 'Unknown or empty task selection');
  const frozenFiles = ['fixtures.mjs', 'codex-run.mjs', 'codex-adapter.mjs', 'bridge.mjs', 'codex-grade.py', 'codex-truth.py', 'harness.mjs', 'tasks.json'];
  const hashes = {};
  for (const name of frozenFiles) hashes[name] = sha(await readFile(join(here, name)));
  const manifest = {createdAt: new Date().toISOString(), commit: execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim(),
    model, effort, repetitions, expectedRuns: tasks.length * 2 * repetitions,
    platform: process.platform, node: process.version,
    codex: execFileSync('codex', ['--version'], {encoding: 'utf8'}).trim(),
    rust: execFileSync('rustc', ['--version'], {encoding: 'utf8'}).trim(),
    chromium: execFileSync((await import('../lib/test-chromium.mjs')).chromium, ['--version'], {encoding: 'utf8'}).trim(),
    binarySha256: sha(await readFile(builds.spike.exe)), sourceHashes: hashes,
    modelCatalogSha256: sha(await readFile(modelCatalog)),
    toolMetadataOverrides: {tool_mode: null, multi_agent_version: null, supports_search_tool: false},
    toolIsolation: 'Browser MCP only for task execution. Codex support tools remain advertised; their execution invalidates a run.',
    gitDiff: execFileSync('git', ['diff', '--stat'], {encoding: 'utf8'}),
    comparison: 'Same binary. A hides collect and its guidance; B exposes collect.',
    cpus: cpus().length, loadavg: loadavg(), tasks};
  if (resume) {
    const original = JSON.parse(await readFile(join(session, 'manifest.json'), 'utf8'));
    assert.deepEqual(manifest.sourceHashes, original.sourceHashes, 'Source changed since session was frozen');
    assert.equal(manifest.binarySha256, original.binarySha256, 'Host binary changed');
    assert.equal(manifest.model, original.model);
    assert.equal(manifest.modelCatalogSha256, original.modelCatalogSha256);
    assert.equal(repetitions, original.repetitions);
    const identity = rows => rows.map(({id, group, expected}) => ({id, group, expected}));
    assert.deepEqual(identity(tasks), identity(original.tasks), 'Task identities or references changed');
    // Fixture server uses a fresh port; preserve original provenance and append current routing.
    await json(join(session, 'resume.json'), {at: new Date().toISOString(), fixtureOrigin: fixture.origin});
  } else {
    await json(join(session, 'manifest.json'), manifest);
    await mkdir(join(session, 'source'));
    for (const name of frozenFiles) await cp(join(here, name), join(session, 'source', name));
  }

  for (const variant of ['A', 'B']) {
    const prefix = join(session, 'preflight', 'catalog-' + variant);
    if (resume && await stat(prefix + '.verified.json').then(() => true, () => false)) continue;
    const env = await boundary(variant, prefix);
    try {
      const catalog = await inspectCatalog({cwd: env.cwd, server: env.server, prefix});
      assert.equal(catalog.names.includes('mcp__browser__collect'), variant === 'B');
      await json(prefix + '.verified.json', catalog);
      console.log('CATALOG VERIFIED', variant, catalog.names.length, 'tools');
    } finally {await env.close();}
  }
  if (catalogOnly) process.exitCode = 0;
  else {
    const blocked = tasks.filter(t => t.truthStatus !== 'ready');
    await json(join(session, 'blocked.json'), blocked);
    tasks = tasks.filter(t => t.truthStatus === 'ready');
    if (blocked.length) console.log('BLOCKED TRUTH', blocked.map(t => t.id).join(','));
    // Freeze all fixture source hashes before any collector exposure.
    if (!resume) {
      for (const task of tasks) {
        if (interrupted) throw Error('Interrupted');
        fixture.reset();
        await direct(task, join(session, 'preflight', 'direct-' + task.id));
        console.log('DIRECT', task.id);
      }
    }
    const smokeTasks = [tasks.find(t => t.id === 'fiction') ?? tasks.find(t => t.group === 'existing'),
      tasks.find(t => t.group === 'holdout')].filter(Boolean);
    for (const task of smokeTasks) for (const variant of ['A', 'B']) {
      const prior = join(session, 'preflight', `${task.id}-${variant}-0-1.json`);
      if (resume && await readFile(prior, 'utf8').then(s => JSON.parse(s).status === 'success', () => false)) continue;
      const result = await run(task, variant, 0, 'preflight');
      assert.equal(result.status, 'success', `Smoke failed for ${task.id}/${variant}; inspect preflight artifacts`);
      assert(result.calls.some(c => c.name === 'open_tab'), 'Smoke never opened a page');
    }
    if (!smokeOnly) {
      for (let rep = 1; rep <= repetitions; rep++) for (const task of tasks) {
        for (const variant of rep % 2 ? ['A', 'B'] : ['B', 'A']) {
          if (interrupted) throw Error('Interrupted');
          const previous = (await readdir(join(session, 'runs'))).filter(n => n === `${task.id}-${variant}-${rep}-1.json` || n === `${task.id}-${variant}-${rep}-2.json`);
          if (resume && previous.length) {
            const latest = JSON.parse(await readFile(join(session, 'runs', previous.sort().at(-1)), 'utf8'));
            if (latest.status !== 'infrastructure_error' || latest.attempt === 2) continue;
          }
          const attempt = previous.length ? 2 : 1;
          const result = await run(task, variant, rep, 'runs', attempt);
          if (result.status === 'model_error' && /not supported|not found|not available|usage limit|quota/i.test(JSON.stringify(result.error))) {
            throw Error('Model unavailable or account limit; stopping without substitution');
          }
          if (result.status === 'infrastructure_error' && attempt === 1) await run(task, variant, rep, 'runs', 2);
        }
      }
      const afterPath = join(session, 'truth-after.json');
      if (!await stat(afterPath).then(() => true, () => false)) await python('codex-truth.py', '--output', afterPath);
      const after = JSON.parse(await readFile(afterPath, 'utf8'));
      const drift = tasks.filter(t => t.group === 'existing' && (after.tasks[t.id]?.status !== 'ready'
        || JSON.stringify(after.tasks[t.id].expected) !== JSON.stringify(t.expected))).map(t => t.id);
      await json(join(session, 'drift.json'), drift);
      await json(join(session, 'reference-validation.json'), {complete: true, checkedAt: new Date().toISOString(),
        source: 'truth-after.json', invalidTasks: drift});
    }
  }
} catch (error) {
  await json(join(session, 'failure.json'), {at: new Date().toISOString(), error: error.stack});
  throw error;
} finally {
  if (active) await active.close();
  await Promise.all([...live].map(stop));
  await fixture.close();
  if (!catalogOnly && !smokeOnly) {
    try {await python('codex-grade.py', session);} catch (error) {console.error('Report unavailable:', error.message);}
  }
}
