// The worker's side of a Cursor chat: workspace only, its own MCP switches and slash commands.
import assert from 'node:assert/strict';
import test from 'node:test';

const fingerprint = 'a'.repeat(64);
const agents = [
  {name: 'claude', models: [{id: 'haiku', efforts: []}], available: true, commands: ['compact']},
  {name: 'cursor', models: [{id: 'auto', efforts: []}, {id: 'gpt-5.5', efforts: ['low', 'high']}],
    available: true, workspaceOnly: true, commands: []}];
const workspace = {id: 'ws', name: 'project', path: '/work/project', identity: 'file:1:2'};
const server = (enabled, state) => ({id: 'workspace:search', scope: 'workspace', name: 'search', transport: 'stdio',
  summary: 'stdio · npx', detail: 'npx', source: '~/.cursor/mcp.json', fingerprint, supported: true, reason: null, state, enabled});
const settle = () => new Promise(resolve => setImmediate(resolve));
let serial = 0;

async function fixture({workspaceId = 'ws', agent = 'cursor'} = {}) {
  const data = {chat: {id: 'current', agent, model: 'auto', session: null, messages: [], workspaceId},
    workspaces: [workspace], mcpEnabled: {'cursor||global:old': fingerprint}};
  let onConnect, onMessage;
  globalThis.chrome = {runtime: {id: 'test', getURL: path => path, onConnect: {addListener: fn => { onConnect = fn; }}},
    storage: {local: {get: async () => structuredClone(data), set: async values => Object.assign(data, structuredClone(values)), remove: async () => {}}}};
  const chat = await import('../src/background/chat.js?cursor=' + ++serial);
  const packets = [], messages = [];
  chat.setupChat({connected: () => true, post: packet => (packets.push(packet), true), end: async () => {}, context: async () => ''});
  onConnect({name: 'chat', sender: {id: 'test', url: 'panel/panel.html'}, onMessage: {addListener: fn => { onMessage = fn; }},
    onDisconnect: {addListener() {}}, postMessage: message => messages.push(structuredClone(message))});
  const latest = action => packets.findLast(p => p.action === action);
  const request = async (action, props = {}) => { await onMessage({action, ...props}); await settle(); };
  const state = () => messages.findLast(m => m.type === 'state');
  const event = (turn, body) => chat.chatEvent(turn.chat, body, turn.turnId);
  await chat.chatStatus(true, {workspace: 1, workspaceAgents: ['claude', 'cursor'], workspacePath: 1, library: 1});
  chat.chatEvent('current', {type: 'agents', agents});
  const validated = latest('validate');
  if (validated) chat.workspaceResult({requestId: validated.requestId, status: 'selected', directory: workspace});
  await settle();
  const list = async (mcp = [], skills = [], packet = latest('list')) => {
    chat.libraryResult({requestId: packet.requestId, status: 'ok', library: {agent: 'cursor', workspace: {status: 'ok'},
      sources: {}, problems: [], mcp, skills}});
    await settle();
  };
  const lastNote = () => messages.findLast(m => m.type === 'message').message;
  return {chat, data, packets, latest, request, state, list, lastNote, event};
}

test('a browser chat never uses Cursor', async () => {
  const f = await fixture({workspaceId: null, agent: 'claude'});
  await f.request('settings', {agent: 'cursor'});
  assert.equal(f.state().chat.agent, 'claude');
});

test('a Cursor message carries the user text and no panel MCP or skill choices', async () => {
  const f = await fixture();
  assert.equal(f.state().chat.agent, 'cursor');
  await f.request('send', {text: '/deploy now', windowId: 1});
  const turn = f.latest('send');
  assert.equal(turn.agent, 'cursor');
  assert.equal(turn.text, '/deploy now');
  assert.equal('mcp' in turn || 'skill' in turn, false);
  assert.equal(f.latest('list'), undefined);
});

test('Cursor commands of the panel run here and terminal-only ones are refused', async () => {
  const f = await fixture();
  await f.request('send', {text: '/model gpt-5.5', windowId: 1});
  assert.equal(f.state().chat.model, 'gpt-5.5');
  await f.request('send', {text: '/effort high', windowId: 1});
  assert.equal(f.state().chat.effort, 'high');
  await f.request('send', {text: '/summarize', windowId: 1});
  assert.match(f.lastNote().text, /only in Cursor/);
  assert.equal(f.latest('send'), undefined);
});

test('Cursor servers switch through the host and a message waits for the answer', async () => {
  const f = await fixture();
  f.request('library.refresh');
  await settle();
  await f.list([server(false, 'disabled')]);
  assert.equal(f.latest('probe'), undefined);
  assert.equal(f.state().library.mcp[0].enabled, false);
  await f.request('mcp.toggle', {id: 'workspace:search', fingerprint: 'b'.repeat(64), enabled: true});
  assert.equal(f.latest('toggle'), undefined);
  // The switch's request settles only when the host answers.
  f.request('mcp.toggle', {id: 'workspace:search', fingerprint, enabled: true});
  await settle();
  const toggle = f.latest('toggle');
  assert.deepEqual([toggle.agent, toggle.id, toggle.enabled, toggle.workspace.path], ['cursor', 'workspace:search', true, workspace.path]);
  assert.equal(f.state().library.mcp[0].pending, true);
  f.request('send', {text: 'use it', windowId: 1});
  await settle();
  assert.equal(f.latest('send'), undefined);
  await f.list([server(true, 'ready')], [], toggle);
  await settle();
  assert.deepEqual([f.state().library.mcp[0].enabled, f.state().library.mcp[0].pending], [true, false]);
  assert.equal(f.latest('send').text, 'use it');
  // Consent saved for other agents is left alone.
  assert.deepEqual(f.data.mcpEnabled, {'cursor||global:old': fingerprint});
});

test('a failed switch is reported and leaves the state as it was', async () => {
  const f = await fixture();
  f.request('library.refresh');
  await settle();
  await f.list([server(true, 'ready')]);
  f.request('mcp.toggle', {id: 'workspace:search', fingerprint, enabled: false});
  await settle();
  f.chat.libraryResult({requestId: f.latest('toggle').requestId, status: 'error', error: {message: 'Cursor CLI could not disable MCP servers.'}});
  await settle();
  assert.deepEqual([f.state().library.mcp[0].enabled, f.state().library.mcp[0].pending], [true, false]);
  assert.match(f.state().library.mcpNotice, /could not disable/);
});

test('a typed path is validated by the host and saved as a folder', async () => {
  const f = await fixture();
  const done = f.request('workspace.enter', {path: ' ~/other '});
  await settle();
  const packet = f.latest('validate');
  assert.equal(packet.path, '~/other');
  f.chat.workspaceResult({requestId: packet.requestId, status: 'selected', directory: {path: '/home/u/other', identity: 'file:1:3'}});
  await done;
  await settle();
  assert.ok(f.state().workspaces.some(w => w.name === 'other' && w.identity === 'file:1:3'));
});

test('Cursor is started ahead of the message, again when its settings change', async () => {
  const f = await fixture();
  const first = f.latest('prepare');
  assert.deepEqual([first.agent, first.model, first.session, first.workspace.path], ['cursor', 'auto', null, workspace.path]);
  const count = () => f.packets.filter(p => p.action === 'prepare').length;
  const before = count();
  await f.request('state.retry');
  assert.equal(count(), before);
  await f.request('settings', {agent: 'cursor', model: 'gpt-5.5', effort: 'high'});
  assert.deepEqual([f.latest('prepare').model, f.latest('prepare').effort, count()], ['gpt-5.5', 'high', before + 1]);
  await f.request('settings', {agent: 'claude', model: 'haiku', effort: null});
  assert.equal(count(), before + 1);
});

test('a question is answered once, and one left open closes with its turn', async () => {
  const f = await fixture();
  await f.request('send', {text: 'ask', windowId: 1});
  const turn = f.latest('send');
  const question = {type: 'question', id: 'q1', kind: 'questions', title: 'Colour',
    questions: [{id: 'c', prompt: 'Which?', multiple: false, options: [{id: 'r', label: 'Red'}]}]};
  f.event(turn, question);
  const card = () => f.state().chat.messages.findLast(m => m.role === 'question');
  await f.request('answer', {id: 'q1', answers: [{question: 'c', options: []}]});
  assert.equal(f.latest('answer'), undefined);
  await f.request('answer', {id: 'q1', answers: [{question: 'c', options: ['r']}]});
  const answer = f.latest('answer');
  assert.deepEqual([answer.id, answer.turnId, answer.skip, answer.answers], ['q1', turn.turnId, false, [{question: 'c', options: ['r']}]]);
  assert.equal(card().state, 'answered');
  await f.request('answer', {id: 'q1', answers: [{question: 'c', options: ['r']}]});
  assert.equal(f.packets.filter(p => p.action === 'answer').length, 1);
  f.event(turn, {...question, id: 'q2'});
  f.event(turn, {type: 'end'});
  assert.equal(card().state, 'closed');
});

test('a full session is dropped so the next message starts a new one', async () => {
  const f = await fixture({workspaceId: null, agent: 'claude'});
  await f.request('send', {text: 'first', windowId: 1});
  const first = f.latest('send');
  f.event(first, {type: 'session', id: 's1'});
  f.event(first, {type: 'done', session: 's1'});
  f.event(first, {type: 'end'});
  await settle();
  await f.request('send', {text: 'second', windowId: 1});
  const second = f.latest('send');
  assert.equal(second.session, 's1');
  f.event(second, {type: 'error', code: 'context_full', message: 'Prompt is too long'});
  f.event(second, {type: 'done', ok: false});
  f.event(second, {type: 'end'});
  await settle();
  assert.equal(f.state().chat.session, null);
  assert.match(f.state().chat.messages.at(-2).text, /new session/);
  await f.request('send', {text: 'third', windowId: 1});
  assert.equal(f.latest('send').session, null);
});

test('a turn keeps how much of the context the session uses', async () => {
  const f = await fixture({workspaceId: null, agent: 'claude'});
  await f.request('send', {text: 'hello', windowId: 1});
  const turn = f.latest('send');
  f.event(turn, {type: 'done', ms: 5, context: {used: 86000, window: 258400}});
  f.event(turn, {type: 'end'});
  await settle();
  const meta = f.state().chat.messages.findLast(m => m.role === 'meta');
  assert.deepEqual(meta.context, {used: 86000, window: 258400});
});
