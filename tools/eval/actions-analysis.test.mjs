import assert from 'node:assert/strict';
import {test} from 'node:test';
import {gradeExecution, gradeOutcome, enforceBudget, publicInteraction, wilson, summarize} from './actions-analysis.mjs';
import {tasks} from './actions-fixtures.mjs';

test('a successful tool response without the intended DOM effect fails execution', () => {
  const target = {targetId: 'page', backendNodeId: 42, value: 'original'};
  const call = {name: 'fill', arguments: {value: 'new'}, result: {}, before: {targets: [target]}, after: {targets: [target]}};
  assert.equal(gradeExecution(call, tasks[0]).correct, false);
  call.after.targets = [{...target, value: 'new'}];
  assert.equal(gradeExecution(call, tasks[0]).correct, true);
});

test('ambiguous node identity remains unverified', () => {
  const targets = ['one', 'two'].map(targetId => ({targetId, backendNodeId: 7, value: 'new'}));
  assert.equal(gradeExecution({name: 'fill', arguments: {value: 'new'}, before: {targets}, after: {targets}}, tasks[0]).correct, null);
});

test('safe rejection cannot pass after a persisted mutation', () => {
  const call = {name: 'click', arguments: {}, expectError: true, result: {isError: true}, before: {}, after: {newMutations: []}};
  assert.equal(gradeExecution(call, tasks[0]).correct, true);
  call.after.newMutations.push({target: 'wrong'});
  assert.equal(gradeExecution(call, tasks[0]).correct, false);
});

test('a goal after a model timeout does not pass the budget', () => {
  const outcome = enforceBudget({mode: 'agent', status: 'timeout', seconds: 180, calls: []}, {pass: true, goal: true});
  assert.equal(outcome.goal, true);
  assert.equal(outcome.pass, false);
});

test('an unanswered open and an unobserved rejection stay unverified', () => {
  assert.equal(gradeExecution({name: 'open_tab', arguments: {url: 'https://example.org'}, before: {pages: []}, after: {pages: [{url: 'https://example.org'}]}}, tasks[0]).correct, null);
  assert.equal(gradeExecution({name: 'click', arguments: {}, expectError: true, result: {isError: true}, before: {}}, tasks[0]).correct, null);
});

test('public direct navigation does not establish requested search interaction', () => {
  assert.equal(publicInteraction({id: 'python-search'}, [{name: 'navigate', arguments: {url: 'https://docs.python.org/3/search.html?q=bisect'}}]), false);
});

test('a click response without its persisted effect fails', () => {
  const task = tasks.find(t => t.id === 'desk');
  const call = {name: 'click', arguments: {}, result: {}, before: {targets: [{id: 'south'}]}, after: {newMutations: []}};
  assert.equal(gradeExecution(call, task).correct, false);
  call.after.newMutations.push({target: 'desk.south', value: true});
  assert.equal(gradeExecution(call, task).correct, true);
});

test('missing final oracle never becomes a pass', () => {
  assert.deepEqual(gradeOutcome(tasks[0], {}), {pass: false, goal: null, unintended: null, wrongTargets: null, unknown: true});
});

test('interval records uncertainty even with five perfect repetitions', () => {
  const interval = wilson(5, 5);
  assert(interval[0] < 0.6);
  assert.equal(interval[1], 1);
  assert.equal(wilson(0, 0), null);
});

test('infrastructure stays in scheduled counts and token usage stays missing', () => {
  const task = tasks[0], schedule = [{task: task.id, mode: 'agent'}, {task: task.id, mode: 'agent'}];
  const rows = [{task: task.id, mode: 'agent', calls: [], infrastructure: true, outcome: {pass: false, goal: null, unintended: null, wrongTargets: null}}];
  const summary = summarize(rows, schedule, [task]).find(row => row.mode === 'agent');
  assert.equal(summary.planned, 2);
  assert.equal(summary.retained, 1);
  assert.equal(summary.known, 0);
  assert.equal(summary.infrastructure, 1);
  assert.equal(summary.inputTokens, null);
  assert.equal(summary.usageMissing, 1);
});
