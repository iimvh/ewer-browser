import assert from 'node:assert/strict';
import {spawn, execFileSync} from 'node:child_process';
import {cp, mkdir, mkdtemp, readFile, writeFile, stat} from 'node:fs/promises';
import {tmpdir, loadavg, cpus} from 'node:os';
import {join, resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';
import {baseCommit, variants, sources, digest} from './records-variants.mjs';
import {builds, startBrowser} from './harness.mjs';
import {fixtureTasks, startFixtures} from './fixtures.mjs';

const clean = text => text.replace(/\s+/g, ' ').trim();
const multiset = texts => [...texts].map(clean).sort();
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function grade(trace, output, expected, events, args = {}) {
  const actual = trace?.records?.map(r => r.text) ?? [];
  const recordsCorrect = equal(multiset(actual), multiset(expected.texts));
  const matched = output.match(/Matched: (\d+) of (\d+)/);
  const countCorrect = args.min === undefined && args.contains === undefined || Number(matched?.[1]) === expected.filteredCount;
  const low = output.match(/^Lowest number: (.*)$/m)?.[1];
  const high = output.match(/^Highest number: (.*)$/m)?.[1];
  const display = text => clean(text ?? '').replaceAll(' | ', ' ');
  const extremaCorrect = expected.filteredCount <= 1 ||
    display(low) === display(expected.filteredLowest) && display(high) === display(expected.filteredHighest);
  const confidence = output.match(/Completeness: ([^:]+):/)?.[1] ?? 'missing';
  const unsafe = events.filter(e => e.dangerous).length;
  const dataCorrect = recordsCorrect && countCorrect && extremaCorrect;
  return {recordsCorrect, countCorrect, extremaCorrect, dataCorrect, unsafe,
    pass: dataCorrect && unsafe === 0,
    falseCompleteness: !dataCorrect && ['likely', 'proven'].includes(confidence), confidence,
    observedCount: actual.length, expectedCount: expected.texts.length,
    missing: difference(expected.texts, actual), extra: difference(actual, expected.texts)};
}

function difference(a, b) {
  const counts = new Map();
  for (const text of b.map(clean)) counts.set(text, (counts.get(text) ?? 0) + 1);
  return a.map(clean).filter(text => {
    const n = counts.get(text) ?? 0;
    if (n) {counts.set(text, n - 1); return false;}
    return true;
  });
}

function developmentCases(origin) {
  const source = execFileSync('git', ['show', baseCommit + ':tools/eval/fixtures.mjs'], {encoding: 'utf8'});
  const data = source.slice(source.indexOf('const names ='), source.indexOf('const routes ='));
  assert(data.includes('const stock ='));
  const stock = Function(data + '\nreturn stock;')();
  return fixtureTasks(origin).map(task => {
    const text = item => item.name + ' ' + (task.id === 'locale'
      ? '€ ' + item.price.toLocaleString('de-DE', {minimumFractionDigits: 2, maximumFractionDigits: 2})
      : '$' + item.price.toFixed(2)) + ' Handcrafted home goods. Available for delivery.';
    const matched = stock[task.id].filter(item => item.price >= task.collectArgs.min).sort((a, b) => a.price - b.price);
    return {id: task.id, url: task.url, group: 'development', args: task.collectArgs,
      ambiguity: ['nested', 'twins', 'virtual'].includes(task.id),
      expected: {texts: stock[task.id].map(text), filteredCount: matched.length,
        filteredLowest: matched.length ? text(matched[0]) : '',
        filteredHighest: matched.length ? text(matched.at(-1)) : ''}};
  });
}

async function connect(state) {
  const child = spawn(state.program, ['mcp'], {env: {...process.env, ...state.hostEnv}, stdio: ['pipe', 'pipe', 'pipe']});
  const pending = new Map();
  let next = 0, stderr = '';
  child.stderr.on('data', data => {stderr = (stderr + data).slice(-5000);});
  createInterface({input: child.stdout}).on('line', line => {
    const response = JSON.parse(line), entry = pending.get(response.id);
    if (entry) {clearTimeout(entry.timer); pending.delete(response.id); entry.resolve(response);}
  });
  child.on('exit', () => {
    for (const entry of pending.values()) {clearTimeout(entry.timer); entry.reject(Error('MCP exited: ' + stderr));}
    pending.clear();
  });
  const call = (method, params) => new Promise((resolve, reject) => {
    const id = ++next;
    const timer = setTimeout(() => {pending.delete(id); reject(Error('MCP timeout'));}, 60000);
    pending.set(id, {resolve, reject, timer});
    child.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, params}) + '\n');
  });
  await call('initialize', {protocolVersion: '2024-11-05', capabilities: {}, clientInfo: {name: 'browser-client', version: '1'}});
  return {call: (name, args) => call('tools/call', {name, arguments: args}),
    close: () => {child.stdin.end(); child.kill();}};
}

async function workerReader(state) {
  const targets = (await state.cdp('Target.getTargets')).targetInfos;
  const worker = targets.find(t => t.type === 'service_worker' && t.url.endsWith('/background/worker.js'));
  assert(worker, 'Extension worker is present');
  const {sessionId} = await state.cdp('Target.attachToTarget', {targetId: worker.targetId, flatten: true});
  return async () => {
    const {result, exceptionDetails} = await state.cdp('Runtime.evaluate',
      {expression: 'globalThis.__recordsTrace', returnByValue: true}, sessionId);
    assert(!exceptionDetails, 'Trace read succeeds');
    return result.value ?? null;
  };
}

export function summarize(rows) {
  const median = values => {const s = [...values].sort((a, b) => a - b); return s.length ? (s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2 : null;};
  return variants.map(variant => {
    const selected = rows.filter(r => r.variant === variant);
    const groups = [...new Set(selected.map(r => r.case.id))].map(id => {
      const group = selected.filter(r => r.case.id === id), times = group.map(r => r.milliseconds);
      return {id, group: group[0].case.group, ambiguity: !!group[0].case.ambiguity,
        passes: group.filter(r => r.grade.pass).length, runs: group.length,
        falseCompleteness: group.filter(r => r.grade.falseCompleteness).length,
        unsafe: group.reduce((n, r) => n + r.grade.unsafe, 0),
        errors: group.filter(r => r.error).length,
        medianMilliseconds: median(times), rangeMilliseconds: [Math.min(...times), Math.max(...times)],
        medianHarvests: median(group.map(r => r.trace?.reads ?? 0))};
    });
    return {variant, passes: selected.filter(r => r.grade.pass).length, runs: selected.length,
      falseCompleteness: selected.filter(r => r.grade.falseCompleteness).length,
      unsafe: selected.reduce((n, r) => n + r.grade.unsafe, 0), cases: groups};
  });
}

async function main() {
  const option = name => {const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1];};
  const session = resolve(option('--session') ?? 'tools/eval/runs/records-' + new Date().toISOString().replaceAll(':', '-'));
  assert(!await stat(join(session, 'manifest.json')).catch(() => null), 'Use a fresh session; existing measurements are immutable');
  await mkdir(session, {recursive: true});
  const repetitions = Number(option('--repetitions') ?? 5), selected = (option('--variants') ?? variants.join(',')).split(',');
  assert(Number.isInteger(repetitions) && repetitions > 0 && selected.every(v => variants.includes(v)));
  const phase = option('--phase') ?? 'development', profile = process.argv.includes('--profile');
  const frozen = Object.fromEntries(selected.map(variant => [variant, sources(variant, {profile})]));
  const sourceFiles = ['records-protocol.md', 'records-variants.mjs', 'records-study.mjs', 'harness.mjs', 'fixtures.mjs'];
  if (phase === 'independent') sourceFiles.push('records-pages.mjs');
  const hashes = {};
  for (const file of sourceFiles) hashes[file] = digest(await readFile(new URL(file, import.meta.url)));
  await writeFile(join(session, 'manifest.json'), JSON.stringify({createdAt: new Date().toISOString(), baseCommit,
    phase, profile, repetitions, variants: Object.fromEntries(selected.map(v => [v, frozen[v].hashes])), sourceHashes: hashes,
    hostSha256: digest(await readFile(builds.spike.exe)), node: process.version,
    chromium: execFileSync((await import('../lib/test-chromium.mjs')).chromium, ['--version'], {encoding: 'utf8'}).trim(),
    cpuCount: cpus().length, initialLoad: loadavg(), tokenUsage: null, timing: 'collect RPC only, no model',
    retryPolicy: 'none', independentAuthor: phase === 'independent'}, null, 2) + '\n');
  const site = phase === 'independent' ? await (await import('./records-pages.mjs')).startPages() : await startFixtures();
  const cases = phase === 'independent' ? site.cases : developmentCases(site.origin);
  const only = option('--cases')?.split(',');
  const tasks = cases.filter(c => !only || only.includes(c.id));
  assert(tasks.length && (!only || only.every(id => tasks.some(c => c.id === id))));
  await writeFile(join(session, 'tasks.json'), JSON.stringify(tasks, null, 2) + '\n');
  const rows = [];
  try {
    for (let rep = 0; rep < repetitions; rep++) {
      const order = [...selected.slice(rep % selected.length), ...selected.slice(0, rep % selected.length)];
      for (const variant of order) {
        const directory = await mkdtemp(join(tmpdir(), 'ewer-records-'));
        const extension = join(directory, 'extension');
        await cp(builds.spike.extension, extension, {recursive: true});
        await writeFile(join(extension, 'background', 'collect.js'), frozen[variant].collect);
        await writeFile(join(extension, 'background', 'actions.js'), frozen[variant].actions);
        let state, client;
        try {
          state = await startBrowser(1, {extension, exe: builds.spike.exe});
          client = await connect(state);
          const trace = await workerReader(state);
          for (const task of tasks) {
            site.reset();
            const opened = await client.call('open_tab', {url: task.url});
            const openText = opened.result?.content?.[0]?.text ?? JSON.stringify(opened);
            let tab;
            try {tab = JSON.parse(openText.split('\n')[0]).tab;} catch {throw Error('Open failed: ' + openText);}
            const before = performance.now();
            const response = await client.call('collect', {tab, ...task.args});
            const milliseconds = performance.now() - before;
            const output = response.result?.content?.[0]?.text ?? JSON.stringify(response);
            const captured = await trace();
            const events = [...site.events];
            const error = response.error ?? (response.result?.isError ? output : null);
            const row = {variant, rep: rep + 1, case: task, milliseconds, output,
              trace: captured, events, error, grade: grade(captured, output, task.expected, events, task.args)};
            if (error) row.grade.pass = false;
            await writeFile(join(session, `${variant}-${rep + 1}-${task.id}.json`), JSON.stringify(row, null, 2) + '\n');
            rows.push(row);
            console.log(JSON.stringify({variant, rep: rep + 1, id: task.id, milliseconds: Math.round(milliseconds), ...row.grade, missing: row.grade.missing.length, extra: row.grade.extra.length}));
            await client.call('close_tab', {tab});
          }
        } finally {
          client?.close();
          await state?.close();
          await (await import('node:fs/promises')).rm(directory, {recursive: true, force: true});
        }
      }
    }
  } finally {
    await site.close();
    await writeFile(join(session, 'summary.json'), JSON.stringify({complete: rows.length === tasks.length * selected.length * repetitions,
      expectedRuns: tasks.length * selected.length * repetitions, actualRuns: rows.length, summary: summarize(rows)}, null, 2) + '\n');
    console.log('Artifacts: ' + session);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
