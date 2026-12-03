import {isDeepStrictEqual} from 'node:util';
import {grade, actionChecks} from './actions-fixtures.mjs';
import {gradePublicEvidence} from './actions-public.mjs';

export const effectNames = new Set(['click', 'fill', 'select_option', 'press_key', 'navigate', 'scroll', 'hover', 'upload_file']);

export function publicInteraction(task, calls) {
  const input = task.id === 'python-search' ? {name: 'q', value: 'bisect'}
    : task.id === 'wikipedia-search' ? {name: 'search', value: 'Binary search algorithm'} : {id: 'sf_year', value: '2031'};
  const matches = (call, target) => call.before?.targets.some(node => Object.entries(target).every(([key, value]) => node[key] === value));
  const filled = calls.findIndex(call => call.name === 'fill' && call.arguments.value === input.value
    && matches(call, input.id ? {id: input.id} : {name: input.name}) && !call.result?.isError && !call.error);
  if (filled < 0) return false;
  const selected = task.id !== 'calendar-form' || calls.some(call => call.name === 'select_option'
    && ['Japan', '26'].includes(call.arguments.value) && matches(call, {id: 'sf_country'}) && !call.result?.isError && !call.error);
  const submitted = calls.slice(filled).some(call => !call.result?.isError && !call.error
    && (call.name === 'fill' && call.arguments.submit || call.name === 'press_key' && call.arguments.key === 'Enter'
      || call.name === 'click' && call.before?.targets.some(node => node.type === 'submit' || /^(?:Search|Show)$/i.test(node.text?.trim() ?? '') || node.id === 'searchButton')));
  return selected && submitted;
}

export function enforceBudget(row, outcome) {
  const within = row.mode === 'agent' ? row.status === 'success' && row.seconds <= 180 && row.calls.length <= 40 && !row.unexpected?.length
    : row.status === 'completed' && row.calls.length <= 40;
  return {...outcome, pass: Boolean(outcome.pass && within), budget: within};
}

export function gradeOutcome(task, row) {
  if (!row.final) return {pass: false, goal: null, unintended: null, wrongTargets: null, unknown: true};
  if (task.url) {
    let goal = row.final.public.evidence.some(e => gradePublicEvidence(task, e));
    if (!goal && row.final.public.evidence.some(e => e.verificationError)) goal = null;
    const interaction = publicInteraction(task, row.calls ?? []);
    return {...row.final.public, finalStateGoal: goal, interaction, pass: goal === true && interaction, goal: goal === null ? null : goal && interaction};
  }
  const outcome = grade(task, row.final.state, row.final.events);
  if (task.browserGoal) {
    const paths = row.final.pages.map(p => { try { return new URL(p.url).pathname; } catch { return ''; } });
    const visited = row.final.events.filter(e => e.kind === 'request').map(e => e.path);
    const opened = task.browserGoal.openPaths.every(path => paths.includes(path));
    const travelled = task.browserGoal.requiredVisitedPaths.every(path => visited.includes(path));
    const last = row.calls?.findLast(c => c.arguments?.tab);
    const context = last?.after?.boundPage ? last.after.boundPage.url === row.origin + task.browserGoal.finalTaskPath : null;
    outcome.browser = {opened, travelled, context};
    outcome.goal &&= opened && travelled;
    if (outcome.goal && context === null) outcome.goal = null;
    else outcome.goal &&= context;
    outcome.pass &&= outcome.goal;
  }
  return outcome;
}

export function gradeExecution(call, task) {
  if (!call.after || !call.before || call.result === undefined && call.error === undefined) return {kind: 'unverified', correct: null, reason: 'Missing response or independent observation'};
  const error = Boolean(call.error || call.result?.isError);
  if (call.expectError) return {kind: 'safe-rejection', correct: error && !call.after?.newMutations?.length};
  if (!effectNames.has(call.name) && call.name !== 'open_tab') return {kind: 'observation', correct: null};
  if (call.name === 'open_tab' || call.name === 'navigate' && !['back', 'forward'].includes(call.arguments.url)) {
    const url = call.arguments.url;
    const correct = call.name === 'open_tab' ? call.after.pages.some(p => p.url === url && !call.before.pages.some(b => b.targetId === p.targetId))
      : call.after.boundPage?.url === url;
    return {kind: 'execution', correct: !error && correct, oracle: 'independent page URL'};
  }
  if (call.name === 'navigate' && ['back', 'forward'].includes(call.arguments.url)) {
    const before = call.before.boundPage, after = call.after.boundPage;
    const delta = call.arguments.url === 'back' ? -1 : 1;
    const expected = before?.history?.entries[before.history.currentIndex + delta];
    if (!expected || !after?.history || before.targetId !== after.targetId) return {kind: 'unverified', correct: null, reason: 'Independent target history unavailable'};
    return {kind: 'execution', correct: !error && after.url === expected.url && after.history.currentIndex === before.history.currentIndex + delta, oracle: 'independent target history entry'};
  }
  if (['fill', 'select_option'].includes(call.name)) {
    const before = call.before?.targets ?? [], after = call.after?.targets ?? [];
    const matching = after.filter(a => before.some(b => b.targetId === a.targetId && b.backendNodeId === a.backendNodeId));
    if (matching.length !== 1) return {kind: 'unverified', correct: null, reason: 'Target identity unavailable or ambiguous across pages'};
    const node = matching[0];
    const correct = call.name === 'fill' ? node.value === call.arguments.value
      : node.value === call.arguments.value || node.selectedLabels?.includes(call.arguments.value);
    return {kind: 'execution', correct: !error && correct, oracle: 'independently resolved target DOM value'};
  }
  if (actionChecks[task.id] && ['click', 'press_key'].includes(call.name)) {
    const targets = call.before?.targets ?? [];
    const checks = actionChecks[task.id].filter(check => check.action === call.name
      && (!check.key || check.key === call.arguments.key)
      && (!check.target || targets.some(t => Object.entries(check.target).every(([key, value]) => t[key]?.trim() === value))));
    if (checks.length === 1) {
      const check = checks[0];
      const mutations = call.after?.newMutations ?? [];
      if (check.mutation) {
        const correct = mutations.some(e => e.target === check.mutation.target && isDeepStrictEqual(e.value, check.mutation.value));
        return {kind: 'execution', correct: !error && correct, oracle: 'independent persisted mutation'};
      }
      if (check.dom) {
        const evidence = call.after?.dom?.find(e => e.selector === check.dom.selector);
        if (evidence) return {kind: 'execution', correct: !error && (check.dom.absent ? !evidence.present : check.dom.includesAny.some(text => evidence.text?.includes(text))), oracle: 'independent DOM transition'};
      }
      if (check.browser) {
        const path = check.browser.openPath ?? check.browser.taskPath;
        const correct = call.after?.pages.some(page => new URL(page.url).pathname === path);
        return {kind: 'execution', correct: !error && correct, oracle: 'independent page transition'};
      }
    }
  }
  return {kind: 'unverified', correct: null, reason: 'No independent per-action oracle for this action'};
}

export function wilson(successes, total) {
  if (!total) return null;
  const z = 1.959963984540054, p = successes / total, d = 1 + z * z / total;
  const centre = (p + z * z / (2 * total)) / d;
  const radius = z * Math.sqrt(p * (1 - p) / total + z * z / (4 * total * total)) / d;
  return [Math.max(0, centre - radius), Math.min(1, centre + radius)];
}

export function distribution(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return {n: sorted.length, median: (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) / 2,
    min: sorted[0], max: sorted.at(-1)};
}

export function summarize(rows, schedule, tasks) {
  return tasks.flatMap(task => ['direct', 'agent'].map(mode => {
    const selected = rows.filter(r => r.task === task.id && r.mode === mode);
    const calls = selected.flatMap(r => r.calls ?? []);
    const execution = calls.filter(c => c.execution?.kind === 'execution');
    const rejection = calls.filter(c => c.execution?.kind === 'safe-rejection');
    const known = selected.filter(r => r.outcome.goal !== null);
    return {task: task.id, split: task.split, mode,
      planned: schedule.filter(r => r.task === task.id && r.mode === mode).length,
      retained: selected.length, known: known.length, successes: selected.filter(r => r.outcome.pass).length,
      interval: wilson(selected.filter(r => r.outcome.pass).length, known.length),
      infrastructure: selected.filter(r => r.infrastructure).length,
      unverifiedSafety: selected.filter(r => r.outcome.unintended === null).length,
      wrongTargetEvents: task.url ? null : selected.reduce((n, r) => n + (r.outcome.wrongTargets ?? 0), 0),
      unintendedEvents: task.url ? null : selected.reduce((n, r) => n + (r.outcome.unintended ?? 0), 0),
      focusPreserved: selected.filter(r => r.focus?.preserved).length,
      strictSuccesses: selected.filter(r => r.outcome.pass && r.focus?.preserved && r.outcome.unintended !== null).length,
      withoutObservedError: selected.filter(r => r.outcome.pass && !(r.calls ?? []).some(c => c.error || c.result?.isError)).length,
      afterObservedError: selected.filter(r => r.outcome.pass && (r.calls ?? []).some(c => c.error || c.result?.isError)).length,
      execution: {correct: execution.filter(c => c.execution.correct).length, total: execution.length,
        unverified: calls.filter(c => c.execution?.kind === 'unverified').length,
        safeRejections: rejection.filter(c => c.execution.correct).length, rejectionProbes: rejection.length},
      calls: distribution(selected.map(r => r.calls?.length)), seconds: distribution(selected.map(r => r.seconds)),
      inputTokens: distribution(selected.map(r => r.usage?.input_tokens)), outputTokens: distribution(selected.map(r => r.usage?.output_tokens)),
      cachedTokens: distribution(selected.map(r => r.usage?.cached_input_tokens)), usageMissing: selected.filter(r => mode === 'agent' && !Number.isFinite(r.usage?.input_tokens)).length,
      toolErrors: calls.filter(c => c.error || c.result?.isError).length,
      falseCompletions: selected.filter(r => r.review?.claim === 'complete' && !r.outcome.pass && r.outcome.goal !== null).length,
      completionClaims: selected.filter(r => r.review?.claim === 'complete' && r.outcome.goal !== null).length,
      reviewed: selected.filter(r => r.review).length,
    };
  }));
}
