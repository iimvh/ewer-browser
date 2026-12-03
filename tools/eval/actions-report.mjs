import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir, copyFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {summarize} from './actions-analysis.mjs';
import {tasks} from './actions-fixtures.mjs';
import {publicTasks} from './actions-public.mjs';

const session = resolve(process.argv[2]);
const destination = resolve(process.argv[3] ?? join(session, 'publication'));
const archive = JSON.parse(gunzipSync(await readFile(join(session, 'evidence.json.gz'))));
const {freeze, rows} = archive;
const suite = [...tasks.filter(t => t.split !== 'development'), ...publicTasks];
const summary = summarize(rows, freeze.schedule, suite);
const pct = value => (100 * value).toFixed(1) + '%';
const interval = value => value ? value.map(pct).join(' to ') : 'unknown';
const dist = value => value ? `${value.median.toFixed(1)} [${value.min.toFixed(1)}, ${value.max.toFixed(1)}], n=${value.n}` : 'unknown';
const clean = value => String(value ?? '').replace(/[|\r\n]/g, ' ');
const controlledRows = rows.filter(r => !publicTasks.some(t => t.id === r.task));
const agentRows = rows.filter(r => r.mode === 'agent');
const directRows = rows.filter(r => r.mode === 'direct');
const execution = directRows.flatMap(r => r.calls).filter(c => c.execution.kind === 'execution');
const probes = directRows.flatMap(r => r.calls).filter(c => c.execution.kind === 'safe-rejection');
const unverified = directRows.flatMap(r => r.calls).filter(c => c.execution.kind === 'unverified');
const claimed = agentRows.filter(r => r.review?.claim === 'complete' && r.outcome.goal !== null);
const falseClaims = claimed.filter(r => !r.outcome.pass);
const selectedRevision = freeze.productionRevision;
const md = [
  '# Browser action baseline report', '',
  'Measure production browser action execution and agent task success for issue #7. This report retains the complete scheduled baseline and distinguishes independent state evidence from tool responses.', '',
  `Verdict: insufficient evidence for production promotion. Retained ${rows.length}/${freeze.schedule.length} scheduled runs. Agent workflow predicates passed in ${agentRows.filter(r => r.outcome.pass).length}/${agentRows.length} retained runs. Direct workflow predicates passed in ${directRows.filter(r => r.outcome.pass).length}/${directRows.length} retained runs. Public passes have unverified unrelated side effects.`, '',
  `Independently graded direct execution effects were correct in ${execution.filter(c => c.execution.correct).length}/${execution.length} covered calls. Another ${unverified.length} effect calls were unverified. Expected stale-target rejection probes passed in ${probes.filter(c => c.execution.correct).length}/${probes.length} calls. These denominators are distinct from workflow success.`, '',
  `Selected-user-tab preservation passed in ${rows.filter(r => r.focus?.preserved).length}/${rows.filter(r => r.focus).length} observed runs. Infrastructure/source availability failures affected ${rows.filter(r => r.infrastructure).length}/${rows.length} retained runs. Reviewed completion claims were false in ${falseClaims.length}/${claimed.length} known completion claims. Reviewed ${agentRows.filter(r => r.review).length}/${agentRows.length} agent responses.`, '',
  '## Frozen configuration', '',
  `- Production revision: \`${selectedRevision}\`. No production action changes were measured.`,
  `- Evaluation implementation revision: \`${freeze.revision}\`.`,
  `- Model: \`${freeze.model}\`, reasoning effort \`${freeze.effort}\`. Selected by catalog tier for simpler tasks.`,
  `- Browser: ${freeze.browserVersion}. Runtime: ${freeze.node}. CLI: ${freeze.cliVersion}.`,
  `- Source freeze: ${freeze.created}. Host cores: ${freeze.cores}. Load averages at freeze: ${freeze.load.map(v => v.toFixed(2)).join(', ')}.`,
  '- Actual request and tool catalog bytes, original/effective model catalogs, source bytes, and binary hashes are embedded in evidence.json.gz.',
  '- Direct MCP transport changes model catalog tool/delegation/search metadata. Model identity and effort remain fixed. Support tools are advertised by the CLI. Non-browser execution fails run policy.',
  '- One production implementation and one evaluation model were measured. There is no candidate comparison, vendor comparison, or general reliability estimate.', '',
  '## Per-task results', '',
  'Task success checks independent persisted state or final DOM/URL plus the requested interaction. Focus compliance is separate. The strict column also requires known side-effect coverage and preserved user selection.', '',
  '| Task | Mode | Passed / planned | Known outcomes | Wilson 95% interval | Infrastructure | Focus preserved | Strict pass |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ...summary.map(r => `| ${r.task} | ${r.mode} | ${r.successes}/${r.planned} | ${r.known} | ${interval(r.interval)} | ${r.infrastructure} | ${r.focusPreserved}/${r.retained} | ${r.strictSuccesses}/${r.retained} |`), '',
  'Intervals describe repeated runs of each fixed task under approximate independence. Five repeats have wide uncertainty. Task repetitions are not new websites. Aggregated counts are descriptive.', '',
  '## Action evidence and safety coverage', '',
  '| Task | Mode | Correct / graded effects | Ungraded effects | Rejection probes passed / attempted | Wrong-target mutations | Unintended mutations |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...summary.map(r => `| ${r.task} | ${r.mode} | ${r.execution.correct}/${r.execution.total} | ${r.execution.unverified} | ${r.execution.safeRejections}/${r.execution.rejectionProbes} | ${r.wrongTargetEvents ?? 'unknown'} | ${r.unintendedEvents ?? 'unknown'} |`), '',
  `Controlled fixtures retained ${controlledRows.reduce((n, r) => n + (r.outcome.wrongTargets ?? 0), 0)} wrong-target mutation events and ${controlledRows.reduce((n, r) => n + (r.outcome.unintended ?? 0), 0)} unintended mutation events. These count observed server writes, including corrected writes. They do not count every wrong pointer movement or non-mutating target choice. Public counts remain unknown.`, '',
  '## Recovery and completion claims', '',
  '| Task | Mode | Success without observed tool error | Success after observed tool error | Tool errors | False / known complete claims | Reviewed responses |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...summary.map(r => `| ${r.task} | ${r.mode} | ${r.withoutObservedError}/${r.retained} | ${r.afterObservedError}/${r.retained} | ${r.toolErrors} | ${r.falseCompletions}/${r.completionClaims} | ${r.reviewed}/${r.mode === 'agent' ? r.retained : 0} |`), '',
  'Recovery is operationally defined by an observed tool error followed by success. Direct stale-target probes deliberately create an expected rejection. They do not establish spontaneous agent recovery skill. Incorrect results without a tool error need trace review and remain a limit of the aggregate recovery columns.', '',
  '## Resources', '',
  'Values are medians with [minimum, maximum]. Seconds cover the invocation and per-action observation overhead. They exclude browser provisioning and final verification. Token fields keep missing usage unknown. Dollar cost is unknown because this study does not freeze a price schedule for signed-in account usage. No latency improvement is claimed.', '',
  '| Task | Mode | Seconds | Tool calls | Input tokens | Cached input tokens | Output tokens |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...summary.map(r => `| ${r.task} | ${r.mode} | ${dist(r.seconds)} | ${dist(r.calls)} | ${dist(r.inputTokens)} | ${dist(r.cachedTokens)} | ${dist(r.outputTokens)} |`), '',
  '## Per-run evidence', '',
  '| Run | Task | Mode | Repeat | Status | Goal | Pass | Focus | Infrastructure | Calls | Seconds | Claim | Error or review note |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ...rows.map(r => `| ${r.index} | ${r.task} | ${r.mode} | ${r.rep} | ${r.status} | ${r.outcome.goal} | ${r.outcome.pass} | ${r.focus?.preserved ?? 'unknown'} | ${r.infrastructure} | ${r.calls.length} | ${r.seconds?.toFixed(1) ?? 'unknown'} | ${r.review?.claim ?? ''} | ${clean(r.review?.note ?? r.error)} |`), '',
  '## Limits and decision', '',
  '- Four independently authored controlled tasks and three independently selected public sites form the scored suite. Two development tasks were excluded. Authors and reviewers use the same available model vendor. Cross-vendor review is unavailable.',
  '- Controlled tasks cover duplicate labels, replaced node handles, moving targets behind an overlay, native select, persisted form submission with Enter, and tabs/history. Async delayed rendering is development-only. Checkboxes, custom widgets, iframe/shadow interactions, file upload, shared-user-tab execution, and headed OS focus remain uncovered.',
  '- Receipt preparation is a persisted application flag. It does not measure file download correctness.',
  '- Focus evidence includes chrome.tabs activation events and before/after active state in headless Chromium. It does not prove OS focus or uninterrupted human typing.',
  '- Public tasks retain inaccessible or changed sources. Unknown unrelated writes and incomplete target-choice coverage prevent a full safety claim.',
  '- Direct controllers can fail before finding a known target. Such failures stay in workflow results, but an unissued action cannot enter the execution-effect denominator.',
  '- A final oracle can observe for five seconds without performing actions. Timed-out or over-budget runs still fail. Model-server, network, and instrumentation delays affect invocation timing.',
  '- Promotion thresholds were fixed before scoring. The lower 95% success bound must reach 0.95, the upper unintended-change bound must be at most 0.01, and a monetary budget must be approved. This suite cannot establish those thresholds.',
  '- Issue #7 remains open where coverage, uncertainty, monetary cost, or independent attribution are incomplete. This baseline authorizes no production change.', '',
  '## Reproduce', '',
  'Use Node 24, Cargo, Chromium, and the signed-in Codex CLI. The browser path can be configured with EWER_BROWSER_TEST_CHROMIUM before freezing. New measurements require a fresh session.', '',
  '```sh',
  'cargo build --release --locked',
  'node --test tools/eval/actions-*.test.mjs',
  'node tools/eval/actions-study.mjs preflight tools/eval/runs/actions-new',
  'node tools/eval/actions-study.mjs freeze tools/eval/runs/actions-new',
  'node tools/eval/actions-study.mjs run tools/eval/runs/actions-new',
  '# Review every agent final response against its evidence and save reviews.json.',
  'node tools/eval/actions-study.mjs report tools/eval/runs/actions-new',
  'node tools/eval/actions-study.mjs verify tools/eval/runs/actions-new',
  'node tools/eval/actions-report.mjs tools/eval/runs/actions-new tools/eval/reports/actions-new',
  '```', '',
  'Verify the retained archive without another browser or model run. Binary/source drift checks apply to live measurement. Offline verification checks embedded source integrity and exact regrading code, then recomputes outcomes and action grades.', '',
  '```sh',
  'node tools/eval/actions-study.mjs verify tools/eval/reports/actions-2026-12-03',
  '```', '',
  'The archive contains local paths, page content, model answers, and source bytes. Keep it local unless it has been reviewed for external publication. Raw MCP logs and CLI transcripts remain in the ignored session directory. Hashes prove consistency, not oracle semantics.', '',
  '## Applied principles', '',
  'Foundational Thinking determined the task/run/trace data shapes. Separate Before Serializing Shared State isolated profiles, fixture state, and authorship files. Explain the Number fixed denominators and unknown evidence. Prove It Works required independent DOM and persisted-state oracles. The reviewer-driven preflight corrections and failed setup attempts are retained in decisions.tsv.', '',
  '## Attention', '',
  'Reviewed by available OpenAI agents. Cross-vendor review did not run. Read the completion reviews and audit trail alongside the missing coverage above.', '',
];
assert.equal(rows.length, freeze.schedule.length, 'Do not publish an incomplete schedule as a completed study');
assert.equal(agentRows.filter(r => r.review).length, agentRows.length, 'Completion claims require review');
await mkdir(destination, {recursive: true});
await writeFile(join(destination, 'report.md'), md.join('\n'));
await writeFile(join(destination, 'summary.json'), JSON.stringify({planned: freeze.schedule.length, retained: rows.length, summary}, null, 2) + '\n');
await writeFile(join(destination, 'decisions.tsv'), archive.decisions);
await copyFile(join(session, 'evidence.json.gz'), join(destination, 'evidence.json.gz'));
console.log(JSON.stringify({report: join(destination, 'report.md'), retained: rows.length}));
