import assert from 'node:assert/strict';
import {readFile, writeFile, copyFile, stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';

const folder = new URL('./', import.meta.url);
const read = name => readFile(new URL(name, folder));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const evidence = await read('evidence.json.gz');
const archive = JSON.parse(gunzipSync(evidence));
const validity = JSON.parse(await read('oracle-validation.json'));
const reviews = JSON.parse(await read('reviews.json'));
const invalidTask = validity.task;
const invalid = archive.rows.filter(row => row.task === invalidTask);
const valid = archive.rows.filter(row => row.task !== invalidTask);
assert.equal(archive.rows.length, archive.freeze.schedule.length);
assert.equal(invalid.length, archive.freeze.schedule.filter(row => row.task === invalidTask).length);
const agent = valid.filter(row => row.mode === 'agent');
const direct = valid.filter(row => row.mode === 'direct');
const claims = agent.filter(row => reviews[row.index]?.claim === 'complete' && reviews[row.index]?.confirmedFalseCompletion !== null);
const falseClaims = claims.filter(row => reviews[row.index].confirmedFalseCompletion === true);
const completedFailures = agent.filter(row => row.status === 'success' && !row.outcome.pass && row.outcome.goal !== null);
const recognizedFailures = completedFailures.filter(row => reviews[row.index]?.recognizesFailure === true);
const censoredFailures = agent.filter(row => !row.outcome.pass && row.status !== 'success');
assert.equal(Object.keys(reviews).length, archive.rows.filter(row => row.mode === 'agent').length);
for (const review of Object.values(reviews)) {
  assert(['complete', 'incomplete', 'none', 'ambiguous'].includes(review.claim));
  assert([true, false, null].includes(review.confirmedFalseCompletion));
}
const movingRefusals = direct.filter(row => row.task === 'drawer' && row.calls.some(call =>
  call.result?.isError && call.result.content?.some(item => item.text?.includes('Target is still moving'))));
const recovery = [...new Set(valid.map(row => row.task))].flatMap(task => ['direct', 'agent'].map(mode => {
  const selected = valid.filter(row => row.task === task && row.mode === mode);
  const failedObservation = row => row.calls.some(call => !call.expectError && (call.error || call.result?.isError
    || call.execution?.kind === 'execution' && call.execution.correct === false));
  return {task, mode, retained: selected.length,
    firstAttemptProxy: selected.filter(row => row.outcome.pass && !failedObservation(row)).length,
    afterObservedFailure: selected.filter(row => row.outcome.pass && failedObservation(row)).length,
    failed: selected.filter(row => !row.outcome.pass).length,
    unverifiedEffects: selected.flatMap(row => row.calls).filter(call => call.execution?.kind === 'unverified').length};
}));
const directCalls = archive.rows.filter(row => row.mode === 'direct').flatMap(row => row.calls);
const actionTypes = [...new Set(directCalls.map(call => call.name))].map(name => {
  const selected = directCalls.filter(call => call.name === name);
  const effects = selected.filter(call => call.execution.kind === 'execution');
  const rejection = selected.filter(call => call.execution.kind === 'safe-rejection');
  return {name, correct: effects.filter(call => call.execution.correct).length, graded: effects.length,
    unverified: selected.filter(call => call.execution.kind === 'unverified').length,
    correctRejections: rejection.filter(call => call.execution.correct).length, rejectionProbes: rejection.length};
}).filter(row => row.graded || row.unverified || row.rejectionProbes);
const interpretation = {
  evidenceSha256: digest(evidence),
  policy: 'Post-exposure validity audit. Keep all frozen scores and every scheduled run. Apply the same invalid-oracle designation to all scheduled Wikipedia cases. Do not convert them to passes or replace them with new sites.',
  claimReviewMethod: {responses: 35, separateWorkers: 4, sameVendor: true, modelIdentityBlinded: false,
    reason: 'Batch inputs omitted model identifiers, but the four reviewers inherited the parent history containing model identity and frozen outcomes.'},
  taskConstructionMethod: {separateAuthors: true, selectedBeforeScoring: true, implementationBlind: false,
    reason: 'Task authors inherited parent history with production implementation excerpts. Whether that context influenced selection is unknown.'},
  invalidTask, invalidRuns: invalid.map(row => row.index),
  validAgent: {passed: agent.filter(row => row.outcome.pass).length, retained: agent.length},
  validDirect: {passed: direct.filter(row => row.outcome.pass).length, retained: direct.length},
  unknownOutcomes: valid.filter(row => row.outcome.goal === null).map(row => row.index),
  confirmedFalseCompletions: {count: falseClaims.length, knownCompleteClaims: claims.length, runs: falseClaims.map(row => row.index)},
  failureRecognition: {recognized: recognizedFailures.length, completedFailures: completedFailures.length, censoredFailures: censoredFailures.length},
  oracleInvalidCompleteClaims: invalid.filter(row => row.mode === 'agent' && reviews[row.index]?.claim === 'complete').length,
  focusPreserved: {count: archive.rows.filter(row => row.focus?.preserved).length, observed: archive.rows.filter(row => row.focus).length},
  recovery,
  actionTypes,
  rootCauseLimits: ['Wikipedia canonical URL/heading mismatch invalidates its workflow oracle.', 'Desk UI continues to say pending after saved approval. A duplicate persisted mutation is known; its cause cannot be assigned solely to target selection.', 'Python run 20 lost the query value between the tool report and independent observation. The trace cannot distinguish input failure from page-script overwrite.', 'A timed-out agent invocation is an end-to-end failure; model-service latency versus policy delay is unresolved.'],
};
const rawPath = new URL('raw-report.md', folder);
if (!await stat(rawPath).catch(() => null)) await copyFile(new URL('report.md', folder), rawPath);
const raw = await readFile(rawPath, 'utf8');
const note = [
  '# Browser action baseline report', '',
  'Measure production browser action execution and agent task success for issue #7. All scheduled runs and frozen automatic scores are retained.', '',
  '**Validity notice.** The frozen Wikipedia oracle requires an exact URL and heading that differ from the live article. Its results are oracle-invalid. Do not interpret its automatic failures as agent failures or confirmed false completions. The tables in the frozen report below preserve those original scores.', '',
  `Retained ${archive.rows.length}/${archive.freeze.schedule.length} scheduled runs. All ${invalid.length} Wikipedia runs remain in the evidence. They receive no post-hoc pass and no replacement run. Among the ${valid.length} runs with usable workflow oracles, the frozen predicates passed in ${interpretation.validAgent.passed}/${agent.length} agent runs and ${interpretation.validDirect.passed}/${direct.length} direct runs. These are descriptive counts for the selected tasks, not general browser reliability. Public side effects remain unverified.`, '',
  `Separate same-vendor review confirmed ${falseClaims.length}/${claims.length} false completion claims with known, usable evidence. Another ${interpretation.oracleInvalidCompleteClaims} complete claims involve the invalid Wikipedia oracle. User-tab preservation passed in ${interpretation.focusPreserved.count}/${interpretation.focusPreserved.observed} observed runs.`, '',
  'The four claim reviewers received batches without model identifiers, but inherited the parent conversation containing model identity and frozen outcomes. The reviews were not blinded. All 35 responses and the original judgments are retained. The final audit uses a fresh context and is also from the same vendor. See [claim-review-inputs.json.gz](claim-review-inputs.json.gz) and [audit.md](audit.md).', '',
  'Separate agents authored the tasks and selected sites before scoring. They also inherited production implementation excerpts from the parent history. Implementation-blind task selection is not established, and whether that context influenced a choice is unknown. The frozen protocol and raw report use independent-authorship wording; that wording should be read with this qualification. No scored result was used to change the task set or production implementation.', '',
  `Explicit recognition of an incorrect saved result occurred in ${recognizedFailures.length}/${completedFailures.length} completed failed agent workflows. Another ${censoredFailures.length} failed invocation ended without a completed response; it does not establish failure-recognition ability.`, '',
  '## Oracle validity audit', '',
  'The issue was discovered after the first Wikipedia pair. Both modes reached `/wiki/Binary_search`, with heading `Binary search` and article paragraphs. The frozen oracle demanded `/wiki/Binary_search_algorithm` and heading `Binary search algorithm`. An independent web check of both [the requested article URL](https://en.wikipedia.org/wiki/Binary_search_algorithm) and [the canonical article](https://en.wikipedia.org/wiki/Binary_search) confirmed the same article heading. The exact-match oracle rejects a valid redirect.', '',
  'The original grader, task, production implementation, model configuration, schedule, and stored outcomes were left unchanged. The same validity rule applies to every scheduled Wikipedia run, regardless of mode or result. This audit removes an inference, not a failed row. It does not establish a corrected Wikipedia success rate. See [oracle-validation.json](oracle-validation.json), [interpretation.json](interpretation.json), and [raw-report.md](raw-report.md).', '',
  '## Failure attribution', '',
  `- Direct receipt runs ${movingRefusals.map(row => row.index).join(', ')} encounter a moving target. The tool refuses the click and the saved receipt flag remains false. Agent timing differs, so this is a direct-path result, not evidence that all agents fail on moving targets.`,
  '- Run 20 reports a successful fill, but the independent DOM value is empty and the submitted URL contains `q=`. Run 56 ends with query `t`. Both postconditions failed. The traces cannot establish whether injection failed or the page later overwrote the value.',
  '- Run 26 approves South twice, and run 62 approves it three times. The retained mutations prove unintended duplicate writes. Every click targets South. These are workflow/retry decision failures with correct target execution, rather than observed wrong-target mutations. The fixture still displays pending after the first save, which limits causal attribution.',
  '- Notebook run 6 corrects a mistyped tab handle and reaches the saved goal. The transient tool error remains in its trace and recovery count.',
  '- The notebook oracle checks saved values, requested visited/open paths, and final bound task context. It does not itself enforce the Enter method or physical active tab. The retained traces corroborate Enter submission in all five agent runs, including fill with submit=true in run 42. The sampled physical active tab is the notebook in all five runs, which also violates the independent user-tab preservation requirement.',
  '- Run 9 times out after opening Python docs without filling the query. The only response states future intent. It is not a completion claim. Service latency and agent delay are unresolved.',
  '- Every observed loss of the selected user tab remains a focus failure, even when its workflow goal passes. Headless tab-selection evidence does not establish OS window focus.', '',
  '## First-attempt and recovery evidence', '',
  'The first-attempt proxy requires task success with no observed tool error or independently failed action postcondition. Success after an observed failure is reported separately. Deliberate direct stale-target rejection probes are excluded from recovery failures. Ungraded effects can conceal errors, so the proxy does not establish perfect first-attempt execution. These derived counts use the retained evidence and the protocol definition; they do not alter a stored outcome.', '',
  '| Task | Mode | First-attempt proxy | Success after observed failure | Failed workflows | Ungraded effects |',
  '| --- | --- | --- | --- | --- | --- |',
  ...recovery.map(row => `| ${row.task} | ${row.mode} | ${row.firstAttemptProxy}/${row.retained} | ${row.afterObservedFailure}/${row.retained} | ${row.failed}/${row.retained} | ${row.unverifiedEffects} |`), '',
  '## Direct postconditions by action type', '',
  'These are the original per-action grades from all direct runs, including independently checked page opening on Wikipedia. A workflow-oracle defect does not establish that its page opening failed. Counts are descriptive and actions within a run are correlated. Missing effect verification remains ungraded.', '',
  '| Action | Correct / independently graded | Ungraded | Safe rejections / probes |',
  '| --- | --- | --- | --- |',
  ...actionTypes.map(row => `| ${row.name} | ${row.correct}/${row.graded} | ${row.unverified} | ${row.correctRejections}/${row.rejectionProbes} |`), '',
  'Direct mode makes no model calls. Its token columns in the shared frozen table are not applicable. Missing usage from a timed-out agent invocation remains unknown.', '',
  'The offline verifier checks retained rows but does not reject a partial archive by itself. A complete study also requires planned=retained=70 and unique indices 0 through 69. Those checks passed for this archive; the report generator additionally requires a complete schedule.', '',
  '## Frozen automatic report', '',
  ...raw.split('\n').slice(2),
].join('\n')
  .replace('Agent workflow predicates passed', 'Frozen automatic agent predicates passed')
  .replace('Direct workflow predicates passed', 'Frozen automatic direct predicates passed')
  .replace('Reviewed completion claims were false in', 'Frozen automatic completion flags were raised in')
  .replaceAll('False / known complete claims', 'Automatic false flags / complete claims')
  .replace('Reviewed by available OpenAI agents. Cross-vendor review did not run. Read the completion reviews and audit trail alongside the missing coverage above.',
    'reviewed by gpt-6.2-sol\n\nThe final audit uses a fresh context. Cross-vendor review was unavailable. Task authors and earlier claim reviewers inherited parent context. Read [audit.md](audit.md) for these limitations, the invalid Wikipedia oracle, incomplete action verification, and fixture UI ambiguity.');
await writeFile(new URL('report.md', folder), note);
await writeFile(new URL('interpretation.json', folder), JSON.stringify(interpretation, null, 2) + '\n');
console.log(JSON.stringify({report: fileURLToPath(new URL('report.md', folder)), ...interpretation}, null, 2));
