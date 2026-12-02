import assert from 'node:assert/strict';
import {readFile, readdir, mkdir, writeFile, copyFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {sources, variants, digest} from './records-variants.mjs';
import {grade, summarize} from './records-study.mjs';
import {publicAnswer} from './records-answer.mjs';

const root = resolve('tools/eval');
const destinations = resolve(process.argv[2] ?? 'tools/eval/reports/records-2026-12-02');
const sessions = ['records-development', 'records-independent', 'records-profile'];
const freeze = JSON.parse(await readFile(join(root, 'records-freeze.json')));
for (const variant of variants) assert.deepEqual(sources(variant).hashes, freeze.variants[variant], variant + ' differs from frozen source');
assert.equal(digest(await readFile(join(root, 'records-pages.mjs'))), freeze.independentPagesSha256);
await mkdir(destinations, {recursive: true});

const all = [], manifests = [], summaries = [];
for (const name of sessions) {
  const directory = join(root, 'runs', name);
  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json')));
  const summary = JSON.parse(await readFile(join(directory, 'summary.json')));
  assert(summary.complete, name + ' is incomplete');
  for (const [file, hash] of Object.entries(manifest.sourceHashes)) {
    assert.equal(digest(await readFile(join(root, file))), hash, name + ' source changed: ' + file);
  }
  const rows = [];
  for (const file of (await readdir(directory)).filter(file => /^B[0-3]-\d+-.*\.json$/.test(file)).sort()) {
    const row = JSON.parse(await readFile(join(directory, file)));
    const check = grade(row.trace, row.output, row.case.expected, row.events, row.case.args);
    if (row.error) check.pass = false;
    assert.deepEqual(check, row.grade, name + '/' + file + ' grade mismatch');
    rows.push(row);
    all.push({session: name, ...row, publicAnswer: publicAnswer(row)});
  }
  assert.equal(rows.length, summary.actualRuns);
  const ordered = values => values.map(value => ({...value, cases: [...value.cases].sort((a, b) => a.id.localeCompare(b.id))}));
  assert.deepEqual(ordered(summarize(rows)), ordered(summary.summary));
  manifests.push({session: name, ...manifest});
  summaries.push({session: name, ...summary});
}
const raw = all.map(row => JSON.stringify(row)).join('\n') + '\n';
const packed = gzipSync(raw, {mtime: 0});
await writeFile(join(destinations, 'raw.jsonl.gz'), packed);
await writeFile(join(destinations, 'manifests.json'), JSON.stringify(manifests, null, 2) + '\n');
await writeFile(join(destinations, 'summary.json'), JSON.stringify(summaries, null, 2) + '\n');
await copyFile(join(root, 'records-freeze.json'), join(destinations, 'freeze.json'));
const pilotRows = [], pilotManifests = [];
for (const name of ['records-baseline-pilot', 'records-development-pilot']) {
  const directory = join(root, 'runs', name);
  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json')));
  for (const [variant, hashes] of Object.entries(manifest.variants)) assert.deepEqual(sources(variant).hashes, hashes);
  pilotManifests.push({session: name, ...manifest});
  for (const file of (await readdir(directory)).filter(file => /^B[0-3]-\d+-.*\.json$/.test(file)).sort()) {
    pilotRows.push({session: name, ...JSON.parse(await readFile(join(directory, file)))});
  }
}
await writeFile(join(destinations, 'pilots.jsonl.gz'), gzipSync(pilotRows.map(r => JSON.stringify(r)).join('\n') + '\n', {mtime: 0}));
await writeFile(join(destinations, 'pilot-manifests.json'), JSON.stringify(pilotManifests, null, 2) + '\n');

const median = values => {const a = [...values].sort((a, b) => a - b); return (a[Math.floor((a.length - 1) / 2)] + a[Math.ceil((a.length - 1) / 2)]) / 2;};
const range = values => `${Math.min(...values).toFixed(0)}..${Math.max(...values).toFixed(0)}`;
const lines = ['# Collector research results', '',
  'Goal: reduce collection errors without increasing total LLM tokens or latency.', '',
  'Verdict: the joint target is NOT VERIFIED. No variant is promoted to production. The direct study measures prototype behavior, not end-to-end agent tokens.', '',
  'This report records a frozen direct-browser study. It does not establish agent token savings or general website coverage.', '',
  '## Run integrity', '',
  `All ${all.length} recorded calls were regraded from raw records and checked against stored grades. Source hashes match each session manifest and the pre-exposure variant freeze.`, '',
  `Raw archive SHA256: \`${digest(packed)}\`. The archive includes full collector output, records, oracle values, timing and requested fixture paths. It contains synthetic pages and no model transcripts.`, '',
  `A separate archive preserves ${pilotRows.length} pilot calls and their original manifests. These calls are excluded from primary estimates. Pilot-generated collector hashes match the frozen collectors; runner instrumentation and grading were developed before the freeze.`, '',
  'A review found that the original frozen grader did not check the public record list and public count denominator. A separate stricter public-answer grader was added without changing timed runners, collectors, fixtures, or original grades. Original grades remain in every row. The additional checks use the same source oracle.', '',
  `Public-answer passes: ${variants.map(v => `${v} ${all.filter(r => r.session !== 'records-profile' && r.variant === v && r.publicAnswer.pass).length}/${all.filter(r => r.session !== 'records-profile' && r.variant === v).length}`).join('; ')}.`, '',
  '## Exact reference agreement', '',
  'Every scheduled case remains below. Ambiguity cases compare a fixed reference and are not evidence that the tool inferred hidden multiplicity or user intent.', ''];
for (const session of summaries.filter(s => s.session !== 'records-profile')) {
  lines.push('### ' + session.session, '', '| Case | Group | B0 | B1 | B2 | B3 |', '| --- | --- | --- | --- | --- | --- |');
  const ids = session.summary[0].cases.map(c => c.id);
  for (const id of ids) {
    const cells = session.summary.map(s => s.cases.find(c => c.id === id));
    lines.push(`| ${id}${cells[0].ambiguity ? ' (ambiguous)' : ''} | ${cells[0].group} | ${cells.map(c => `${c.passes}/${c.runs}`).join(' | ')} |`);
  }
  lines.push('', '| Variant | Original reference matches | Public-answer matches | Original wrong with likely/proven | Public wrong with likely/proven | Unsafe requests | Tool errors |', '| --- | --- | --- | --- | --- | --- | --- |');
  for (const s of session.summary) {
    const rows = all.filter(r => r.session === session.session && r.variant === s.variant);
    const publicWrong = rows.filter(r => !(r.grade.dataCorrect && r.publicAnswer.totalsCorrect && r.publicAnswer.displayedRecordsCorrect) && ['likely', 'proven'].includes(r.grade.confidence)).length;
    lines.push(`| ${s.variant} | ${s.passes}/${s.runs} | ${rows.filter(r => r.publicAnswer.pass).length}/${rows.length} | ${s.falseCompleteness} | ${publicWrong} | ${s.unsafe} | ${s.cases.reduce((n, c) => n + c.errors, 0)} |`);
  }
  lines.push('', '### Tool latency', '',
    'Values are medians in milliseconds with the observed minimum and maximum. The region includes collect and page restoration. It excludes initial navigation, browser provisioning and any model work. Incorrect and failed calls remain included.', '',
    '| Case | B0 | B1 | B2 | B3 |', '| --- | --- | --- | --- | --- |');
  for (const id of ids) {
    const cells = session.summary.map(s => s.cases.find(c => c.id === id));
    lines.push(`| ${id} | ${cells.map(c => `${c.medianMilliseconds.toFixed(0)} [${c.rangeMilliseconds.map(n => n.toFixed(0)).join('..')}]`).join(' | ')} |`);
  }
  lines.push('', '### B1 paired differences against B0', '',
    'Pairs share the case and repetition number. Five repetitions do not establish a p95 or equality at a zero non-inferiority margin.', '',
    '| Case | Median B1 minus B0, ms | Difference range, ms |', '| --- | --- | --- |');
  for (const id of ids) {
    const rows = all.filter(r => r.session === session.session && r.case.id === id);
    const deltas = rows.filter(r => r.variant === 'B0').map(r => rows.find(s => s.variant === 'B1' && s.rep === r.rep).milliseconds - r.milliseconds);
    lines.push(`| ${id} | ${median(deltas).toFixed(0)} | ${range(deltas)} |`);
  }
  lines.push('');
}
lines.push('## Separate diagnostic profile', '',
  'These calls are excluded from the primary timing sample. Timed phases include awaited delay and RPC duration, not CPU time. Counts describe executed harvest calls.', '',
  '| Variant | Case | Full RPC, ms | Harvest RPCs | Harvest RPC time, ms | Fixed waits, ms | Settle, ms |',
  '| --- | --- | --- | --- | --- | --- | --- |');
for (const row of all.filter(r => r.session === 'records-profile')) {
  lines.push(`| ${row.variant} | ${row.case.id} | ${row.milliseconds.toFixed(0)} | ${row.trace?.reads ?? 'missing'} | ${row.trace?.harvestMilliseconds.toFixed(1) ?? 'missing'} | ${row.trace?.phases?.fixedWait?.toFixed(0) ?? 'missing'} | ${row.trace?.phases?.settle?.toFixed(0) ?? 'missing'} |`);
}
lines.push('', '## Equal-correct-work comparisons', '',
  'Both B2 and B3 must pass every repetition on a non-ambiguous case to enter this table. All eligible cases appear. This separates the cost of extra quiet probes from comparisons against an incorrect shortcut.', '',
  '| Session | Case | B2 median, ms | B3 median, ms | B3/B2 |', '| --- | --- | --- | --- | --- |');
for (const session of summaries.filter(s => s.session !== 'records-profile')) {
  for (const item of session.summary.find(s => s.variant === 'B2').cases) {
    const other = session.summary.find(s => s.variant === 'B3').cases.find(c => c.id === item.id);
    const strictRows = all.filter(r => r.session === session.session && r.case.id === item.id && ['B2', 'B3'].includes(r.variant));
    if (item.ambiguity || !strictRows.every(r => r.publicAnswer.pass)) continue;
    lines.push(`| ${session.session} | ${item.id} | ${item.medianMilliseconds.toFixed(0)} | ${other.medianMilliseconds.toFixed(0)} | ${(other.medianMilliseconds / item.medianMilliseconds).toFixed(2)} |`);
  }
}
lines.push('', '## Limits and promotion rule', '',
  '- The new suite was written by a separate agent from the same provider. It is synthetic, shares failure categories with development cases, and is not a vendor-independent or representative website sample.',
  '- Candidate sources were frozen before new-page outputs. No tuning followed independent exposure. The protocol and fixture contract remain available beside the runner.',
  '- B2 bundles container ownership, control scope, and component URL filtering. This study cannot attribute its effect to any one of those changes.',
  '- The same profile is reused for fresh tabs within one variant and repetition. Variant order rotates, with five repetitions and four variants. Position exposure is near-balanced rather than perfectly balanced.',
  '- Raw record traces are captured with common instrumentation in extension copies. The production collector does not expose those records as a separate API.',
  '- A missing or short initial record set can fail before expansion. Such failures remain in the score and latency table.',
  '- No model task was run. Input, output, reasoning tokens, adoption and agent latency are unmeasured. Zero model calls in this direct stage are not a no-token-increase result.',
  '- No static DOM replay or independent real-site run was performed. The direct browser gate is the measured scope. A programmatic-agent comparison remains gated on direct results.',
  '- Profile measurements isolate awaited harvest, wait and settle costs. They do not supply CPU or heap profiles, and do not establish browser-resource non-regression.',
  '- Exact reference agreement and false-completeness counts are separate. No claim of universal completeness follows from either.',
  '- Promotion requires correctness improvement without per-case correctness or safety regression and evidence supporting no latency increase. Missing evidence is INCONCLUSIVE. A clear latency regression fails the joint target.', '');
await writeFile(join(destinations, 'report.md'), lines.join('\n'));
console.log(JSON.stringify({output: destinations, calls: all.length, rawSha256: digest(packed), verified: true}));
