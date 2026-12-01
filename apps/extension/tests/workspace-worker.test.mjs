import assert from 'node:assert/strict';
import test from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';

const codex = {name: 'codex', models: [{id: 'gpt-6-luna', efforts: ['low']}], available: true};
const claude = {name: 'claude', models: [{id: 'haiku', efforts: ['low']}, {id: 'sonnet', efforts: ['high']}],
  available: true, commands: ['compact']};
const savedChat = {id: 'legacy', agent: 'claude', model: 'haiku', effort: null, session: null, messages: []};
const storefront = {path: 'D:\\projects\\storefront', identity: 'file:storefront'};
const event = () => {
  const listeners = [];
  return {addListener: fn => listeners.push(fn), emit: (...args) => listeners.map(fn => fn(...args))};
};
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
};
async function until(fn, label = 'condition') {
  for (let i = 0; i < 150; i++) {
    const value = fn();
    if (value) return value;
    await wait(10);
  }
  assert.fail('Timed out waiting for ' + label);
}
function chromeFixture(stored = {}, {failReads = 0} = {}) {
  const runtime = {id: 'ewer', onConnect: event(), getURL: path => 'chrome-extension://ewer/' + path};
  const writes = [];
  let nextWrite;
  const storage = {
    get: async () => {
      if (failReads > 0) { failReads--; throw Error('storage busy'); }
      return structuredClone(stored);
    },
    set: async data => {
      const snapshot = structuredClone(data);
      writes.push(snapshot);
      const gate = nextWrite;
      nextWrite = null;
      if (gate) await gate.promise;
      Object.assign(stored, snapshot);
    },
    remove: async keys => { for (const key of keys) delete stored[key]; }
  };
  globalThis.chrome = {runtime, storage: {local: storage}};
  function panel() {
    const messages = [];
    const port = {name: 'chat', sender: {id: runtime.id, url: runtime.getURL('panel/panel.html')},
      onMessage: event(), onDisconnect: event(), postMessage: message => messages.push(structuredClone(message))};
    runtime.onConnect.emit(port);
    return {
      emit: packet => port.onMessage.emit(packet), close: () => port.onDisconnect.emit(),
      state: () => messages.findLast(m => m.type === 'state'),
      confirm: () => messages.findLast(m => m.type === 'workspace_confirmation'),
      target: () => messages.findLast(m => m.type === 'target')?.target,
    };
  }
  return {runtime, panel, writes, stored, holdWrite() { nextWrite = deferred(); return nextWrite; }};
}

let serial = 0;
async function chatFixture(stored, {capabilities = {workspace: 1}, context = async () => 'tabs'} = {}) {
  const fixture = chromeFixture(stored);
  const chat = await import('../src/background/chat.js?state=' + ++serial);
  const packets = [], ended = [];
  let connected = true;
  chat.setupChat({connected: () => connected, context, post: packet => (packets.push(packet), true),
    end: async id => { ended.push(id); }, connect: () => {}});
  const panel = fixture.panel();
  await until(panel.state, 'initial state');
  const connect = async (available = true) => {
    connected = available;
    await chat.chatStatus(available, capabilities);
    if (available) {
      await until(() => packets.some(p => p.action === 'agents'), 'agents request');
      chat.chatEvent(panel.state().chat.id, {type: 'agents', agents: [claude, codex]});
    }
  };
  await connect();
  const latest = action => packets.findLast(p => p.action === action);
  const reply = (request, directory) => chat.workspaceResult({
    requestId: request.requestId, status: directory ? 'selected' : 'cancelled', directory
  });
  async function pick(directory, replaceId) {
    const old = latest('pick');
    panel.emit({action: 'workspace.pick', replaceId});
    const request = await until(() => latest('pick') !== old && latest('pick'), 'picker request');
    await reply(request, directory);
    await until(() => [null, 'confirm'].includes(panel.state().workspacePending), 'picker result');
  }
  return {...fixture, chat, main: panel, connect, packets, ended, latest, reply, pick};
}

test('workspace state migrates a legacy chat and sends through an old host', async () => {
  const f = await chatFixture({chat: {...savedChat}}, {capabilities: {}});
  assert.equal(f.main.state().chat.workspaceId, null);
  assert.deepEqual(f.main.state().history, []);
  assert.equal(f.main.state().workspaceSupported, false);
  f.main.emit({action: 'send', text: 'Look at this tab'});
  const turn = await until(() => f.latest('send'), 'legacy send');
  assert.equal(turn.agent, 'claude');
  assert.equal(turn.workspace, undefined);
  f.chat.chatEvent(savedChat.id, {type: 'end'});
});

test('slash commands update Claude settings locally and compact only the current session', async () => {
  let captures = 0;
  const f = await chatFixture({chat: {...savedChat, session: 'claude-session'}}, {
    context: async () => { captures++; return 'tabs'; }
  });
  const send = text => f.main.emit({action: 'send', text, windowId: 1});
  send('/model sonnet');
  await until(() => f.main.state().chat.model === 'sonnet', 'model command');
  send('/effort high');
  await until(() => f.main.state().chat.effort === 'high', 'effort command');
  assert.equal(f.latest('send'), undefined);
  send('/compact');
  const compact = await until(() => f.latest('send'), 'compact command');
  assert.equal(compact.command, 'compact');
  assert.equal(compact.session, 'claude-session');
  assert.equal(compact.agent, 'claude');
  assert.equal(captures, 0, 'compaction must not collect browser context');
  f.chat.chatEvent(compact.chat, {type: 'end'}, compact.turnId);
  f.main.emit({action: 'settings', agent: 'codex', model: 'gpt-6-luna'});
  send('/compact');
  assert.equal(f.latest('send'), compact, 'Codex must not receive unsupported slash commands');
  send('/status');
  await until(() => f.stored.chat.messages.some(m => m.role === 'notice' && m.text.includes('gpt-6-luna')), 'status command');
  send('/new');
  await until(() => f.main.state().chat.id !== savedChat.id, 'new conversation');
  assert.equal(f.main.state().chat.agent, 'codex');
  send('/src/index.js');
  const file = await until(() => f.latest('send') !== compact && f.latest('send'), 'absolute path prompt');
  assert.equal(file.text, '/src/index.js');
});

test('workspace agent choice switches CLIs without changing the workspace or resuming the other CLI', async () => {
  const capabilities = {workspace: 1, workspaceAgents: ['claude', 'codex']};
  const f = await chatFixture({}, {capabilities});
  f.main.emit({action: 'settings', agent: 'codex', model: 'gpt-6-luna', effort: 'low'});
  await until(() => f.main.state().chat.agent === 'codex', 'chosen agent');
  await f.pick(storefront);
  const before = f.main.state().chat;
  f.main.emit({action: 'send', text: 'Check the workspace', windowId: 1});
  const first = await until(() => f.latest('send'), 'Codex turn');
  f.chat.chatEvent(first.chat, {type: 'session', id: 'codex-session'}, first.turnId);
  f.chat.chatEvent(first.chat, {type: 'error', code: 'codex_not_ready', message: 'Sign in'}, first.turnId);
  f.chat.chatEvent(first.chat, {type: 'end'}, first.turnId);

  f.main.emit({action: 'settings', agent: 'claude', model: 'haiku'});
  const changed = await until(() => f.main.state().chat.agent === 'claude' && f.main.state(), 'switch to Claude');
  assert.equal(changed.chat.id, before.id);
  assert.equal(changed.chat.workspaceId, before.workspaceId);
  assert.equal(changed.chat.session, null);
  assert.equal(changed.workspaceIssue, null);
  assert.equal(changed.chat.messages[0].text, 'Check the workspace');
  f.main.emit({action: 'send', text: 'Run with Claude', windowId: 1});
  const second = await until(() => f.latest('send') !== first && f.latest('send'), 'Claude turn');
  assert.equal(second.agent, 'claude');
  assert.equal(second.model, 'haiku');
  assert.equal(second.session, null);
  assert.deepEqual(second.workspace, storefront);
  f.main.emit({action: 'settings', agent: 'codex'});
  assert.equal(f.main.state().chat.agent, 'claude');
  f.chat.chatEvent(second.chat, {type: 'end'}, second.turnId);
});

test('workspace agent choice keeps Codex as the supported option on a previous host', async () => {
  const f = await chatFixture({}, {capabilities: {workspace: 1}});
  await f.pick(storefront);
  assert.equal(f.main.state().chat.agent, 'codex');
  f.main.emit({action: 'settings', agent: 'claude', model: 'haiku'});
  assert.equal(f.main.state().chat.agent, 'codex');
});

test('workspace state preserves the saved profile when the first storage reads fail', async () => {
  const history = [{role: 'user', text: 'Keep this conversation'}];
  const savedWorkspace = {id: 'saved', name: 'storefront', ...storefront};
  const stored = {chat: {...savedChat, agent: 'codex', workspaceId: savedWorkspace.id, messages: history}, workspaces: [savedWorkspace]};
  const f = chromeFixture(stored, {failReads: 2});
  const chat = await import('../src/background/chat.js?state=' + ++serial);
  const packets = [];
  chat.setupChat({connected: () => true, context: async () => '', post: p => (packets.push(p), true),
    end: async () => {}, connect: () => {}});
  const panel = f.panel();
  await until(panel.state, 'storage error state');
  await chat.chatStatus(true, {workspace: 1});
  chat.chatEvent('', {type: 'agents', agents: [claude, codex]});
  await wait(450);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(stored.chat.messages, history);
  assert.equal(panel.state().workspaceIssue.code, 'storage');
  panel.emit({action: 'connect'});
  await until(() => panel.state().chat.workspaceId === savedWorkspace.id, 'storage recovery');
  assert.deepEqual(panel.state().chat.messages, history);
  assert.deepEqual(panel.state().workspaces, [savedWorkspace]);
  assert(packets.some(p => p.action === 'validate'));
});

test('workspace state revokes the old browser turn after New commits while Stop is pending', async () => {
  const f = await chatFixture({});
  f.main.emit({action: 'send', text: 'Read the browser'});
  const old = await until(() => f.latest('send'), 'old turn');
  assert.equal(f.chat.isActiveTurn(old.chat, old.turnId), true);
  f.main.emit({action: 'new'});
  await until(() => f.main.state().chat.id !== old.chat && !f.main.state().workspacePending, 'new chat');
  assert.equal(f.latest('stop').turnId, old.turnId);
  assert.equal(f.chat.isActiveTurn(old.chat, old.turnId), false);
});

test('workspace state shares picker and deduplicates identities while preserving same-name projects', async () => {
  const f = await chatFixture({});
  const panelB = f.panel();
  f.main.emit({action: 'workspace.pick'});
  panelB.emit({action: 'workspace.pick'});
  const pick = await until(() => f.latest('pick'), 'picker');
  assert.equal(f.packets.filter(p => p.action === 'pick').length, 1);
  const before = f.main.state().workspaces;
  await f.reply(pick);
  await until(() => f.main.state().workspacePending === null, 'cancelled picker');
  assert.deepEqual(f.main.state().workspaces, before);
  await f.pick(storefront);
  const active = f.main.state().chat.workspaceId;
  await f.pick({path: 'D:\\alias\\storefront', identity: storefront.identity}, active);
  assert.equal(f.main.state().workspaces.length, 1);
  assert.equal(f.main.state().chat.workspaceId, active);
  assert.equal(f.main.state().workspaces[0].path, 'D:\\alias\\storefront');
  await f.pick({path: 'E:\\apps\\storefront', identity: 'file:other'});
  assert.equal(panelB.state().workspaces.filter(w => w.name === 'storefront').length, 2);
});

test('workspace state confirms switches and removals and keeps workspace on new chat', async () => {
  const f = await chatFixture({chat: {...savedChat, session: 'older', messages: [{role: 'user', text: 'previous'}]}});
  const before = f.main.state();
  await f.pick(storefront);
  const firstPrompt = f.main.confirm();
  assert.equal(f.main.state().workspacePending, 'confirm');
  f.main.emit({action: 'workspace.confirm', token: firstPrompt.token, accept: false});
  await until(() => f.main.state().workspacePending === null, 'decline');
  assert.equal(f.main.state().chat.id, before.chat.id);
  assert.equal(f.main.state().workspaces.length, before.workspaces.length + 1);
  const id = f.main.state().workspaces[0].id;
  f.main.emit({action: 'workspace.select', id});
  const validation = await until(() => f.latest('validate'), 'select validation');
  await f.reply(validation, storefront);
  const nextPrompt = f.main.confirm();
  f.main.emit({action: 'workspace.confirm', token: nextPrompt.token, accept: true});
  await until(() => f.main.state().chat.workspaceId === id && !f.main.state().workspacePending, 'switch');
  const switched = f.main.state().chat;
  assert.notEqual(switched.id, before.chat.id);
  assert.equal(switched.session, null);
  assert.deepEqual(f.ended, [before.chat.id]);
  f.main.emit({action: 'new'});
  await until(() => f.main.state().chat.id !== switched.id && !f.main.state().workspacePending, 'new chat');
  assert.equal(f.main.state().chat.workspaceId, id);
  f.main.emit({action: 'send', text: 'One message', windowId: 1});
  const turn = await until(() => f.latest('send'), 'send in workspace');
  f.chat.chatEvent(turn.chat, {type: 'session', id: 's1'}, turn.turnId);
  f.chat.chatEvent(turn.chat, {type: 'end'}, turn.turnId);
  await f.pick({...storefront, path: 'D:\\alias'}, id);
  assert.equal(f.main.state().chat.session, 's1');
  await f.pick({path: 'E:\\storefront', identity: 'replacement'}, id);
  assert.equal(f.main.state().workspacePending, 'confirm');
  f.main.emit({action: 'workspace.confirm', token: f.main.confirm().token, accept: false});
  await until(() => f.main.state().workspacePending === null, 'decline replacement');
  assert.equal(f.main.state().workspaces.length, 2);
  f.main.emit({action: 'workspace.remove', id});
  const removal = await until(() => f.main.confirm()?.action === 'remove' && f.main.confirm(), 'removal prompt');
  f.main.emit({action: 'workspace.confirm', token: removal.token, accept: true});
  await until(() => f.main.state().chat.workspaceId === null && f.main.state().workspacePending === null, 'removed');
  assert.equal(f.main.state().workspaces.length, 1);
});

test('workspace state preserves the active workspace after a failed write and queued chat save', async () => {
  const savedWorkspace = {id: 'saved', name: 'storefront', ...storefront};
  const stored = {chat: {...savedChat, workspaceId: savedWorkspace.id, agent: 'codex'}, workspaces: [savedWorkspace]};
  const f = await chatFixture(stored);
  const panelB = f.panel();
  const check = await until(() => f.latest('validate'), 'reconnect validation');
  await f.reply(check, storefront);
  await until(() => f.main.state().workspacePending === null, 'validated');
  const gate = f.holdWrite();
  f.main.emit({action: 'workspace.pick'});
  const request = await until(() => f.latest('pick'), 'pick');
  const result = f.reply(request, {path: 'D:\\second', identity: 'another'});
  await until(() => f.writes.some(w => w.workspaces?.length === 2), 'queued mutation');
  await wait(450); // The chat debounce queues behind the blocked single storage write.
  gate.reject(Error('disk full'));
  await result;
  await until(() => f.main.state().workspaceIssue?.code === 'storage', 'storage issue');
  assert.equal(f.main.state().chat.workspaceId, savedWorkspace.id);
  assert.equal(panelB.state().chat.workspaceId, savedWorkspace.id);
  await until(() => f.writes.length >= 2, 'queued chat save');
  assert.equal(stored.chat.workspaceId, savedWorkspace.id);
  const reload = await chatFixture(stored);
  assert.equal(reload.main.state().chat.workspaceId, savedWorkspace.id);
});

test('history archives the current chat and restores its settings and session exactly once', async () => {
  const first = {...savedChat, model: 'sonnet', effort: 'high', session: 'resume-me',
    messages: [{role: 'user', text: ' First\nline ' + 'a'.repeat(100)}]};
  const f = await chatFixture({chat: first});
  assert.deepEqual(f.main.state().history.map(h => [h.id, h.title, h.current]),
    [['legacy', 'First line ' + 'a'.repeat(69), true]]);
  f.main.emit({action: 'new'});
  await until(() => f.main.state().history[0]?.current === false && !f.main.state().workspacePending, 'archived chat');
  assert.equal(f.stored['history:legacy'].messages[0].text, first.messages[0].text);
  const freshId = f.main.state().chat.id;
  f.main.emit({action: 'history.open', id: first.id});
  await until(() => f.main.state().chat.id === first.id && !f.main.state().workspacePending, 'reopened chat');
  assert.deepEqual(f.main.state().history.map(h => [h.id, h.current]), [['legacy', true]]);
  const {agent, model, effort, session, messages} = f.main.state().chat;
  assert.deepEqual({agent, model, effort, session, messages}, {
    agent: 'claude', model: 'sonnet', effort: 'high', session: 'resume-me', messages: first.messages
  });
  assert.deepEqual(f.ended, [first.id, freshId]);
  f.main.emit({action: 'history.delete', id: first.id});
  await until(() => f.main.state().chat.id !== first.id && !f.main.state().workspacePending, 'deleted current chat');
  assert.deepEqual(f.main.state().history, []);
  assert.equal(f.stored['history:legacy'], undefined);
});

test('history restores a removed workspace as unavailable and blocks its saved session', async () => {
  const ws = {id: 'saved', name: 'storefront', ...storefront};
  const first = {...savedChat, workspaceId: ws.id, agent: 'codex', model: 'gpt-6-luna', effort: 'low',
    session: 'coding-session', messages: [{role: 'user', text: 'Write tests'}]};
  const f = await chatFixture({chat: first, workspaces: [ws]});
  await f.reply(f.latest('validate'), storefront);
  await until(() => !f.main.state().workspacePending);
  f.main.emit({action: 'workspace.remove', id: ws.id});
  const confirmation = await until(f.main.confirm);
  f.main.emit({action: 'workspace.confirm', token: confirmation.token, accept: true});
  await until(() => f.main.state().chat.workspaceId === null && !f.main.state().workspacePending);
  assert.deepEqual(f.stored['history:legacy'].workspace, ws);
  f.main.emit({action: 'history.open', id: first.id});
  await until(() => f.main.state().chat.id === first.id && !f.main.state().workspacePending);
  assert.equal(f.main.state().chat.workspaceId, ws.id);
  assert.equal(f.main.state().workspaceError?.code, 'not_found');
  assert.equal(f.main.state().history[0].workspaceName, ws.name);
  f.main.emit({action: 'send', text: 'Continue', windowId: 1});
  assert.equal(f.latest('send'), undefined);
});

test('history matches a renamed workspace by identity, revalidates and starts a new CLI session', async () => {
  const ws = {id: 'saved', name: 'storefront', ...storefront};
  const found = {...ws, id: 'new-id', path: 'D:\\moved'};
  const other = {...ws, identity: 'wrong-folder'};
  const archived = {...savedChat, workspaceId: ws.id, agent: 'codex', model: 'gpt-6-luna', effort: 'low',
    session: 'coding-session', workspace: ws, messages: [{role: 'user', text: 'Write tests'}]};
  const f = await chatFixture({workspaces: [other, found], history: [{id: archived.id, updatedAt: 1}],
    'history:legacy': archived});
  f.main.emit({action: 'history.open', id: archived.id});
  const check = await until(() => f.latest('validate'));
  assert.equal(check.path, found.path);
  f.main.emit({action: 'send', text: 'Continue', windowId: 1});
  assert.equal(f.latest('send'), undefined);
  await f.reply(check, found);
  await until(() => !f.main.state().workspacePending);
  f.main.emit({action: 'send', text: 'Continue', windowId: 1});
  const turn = await until(() => f.latest('send'));
  assert.deepEqual(turn.workspace, {path: found.path, identity: ws.identity});
  assert.equal(turn.session, null, 'the CLI session belongs to the old folder path');
  f.main.emit({action: 'history.delete', id: archived.id});
  assert.equal(f.main.state().chat.id, archived.id);
});

test('history keeps the CLI session of a workspace whose path did not change', async () => {
  const ws = {id: 'saved', name: 'storefront', ...storefront};
  const archived = {...savedChat, workspaceId: ws.id, agent: 'codex', model: 'gpt-6-luna', effort: 'low',
    session: 'coding-session', workspace: ws, messages: [{role: 'user', text: 'Write tests'}]};
  const f = await chatFixture({workspaces: [{...ws, id: 'new-id'}], history: [{id: archived.id, updatedAt: 1}],
    'history:legacy': archived});
  f.main.emit({action: 'history.open', id: archived.id});
  await f.reply(await until(() => f.latest('validate')), storefront);
  await until(() => !f.main.state().workspacePending);
  assert.equal(f.main.state().chat.session, 'coding-session');
});

test('history removes an entry whose saved chat is missing and says it could not be opened', async () => {
  const current = {...savedChat, session: 'keep', messages: [{role: 'user', text: 'Keep me'}]};
  const f = await chatFixture({chat: current, history: [{id: 'lost', title: 'Lost', updatedAt: 1, bytes: 100}]});
  f.main.emit({action: 'history.open', id: 'lost'});
  await until(() => f.main.state().workspaceIssue && !f.main.state().workspacePending);
  assert.match(f.main.state().workspaceIssue.message, /could not open/i);
  assert.doesNotMatch(f.main.state().workspaceIssue.message, /save state/i);
  assert.deepEqual(f.main.state().history.map(h => h.id), ['legacy']);
  assert.deepEqual(f.stored.history, []);
  assert.equal(f.main.state().chat.id, current.id);
  assert.equal(f.main.state().chat.session, 'keep');
  assert.deepEqual(f.ended, []);
});

for (const [limit, count, bytes] of [['count', 50, 1], ['byte', 3, 1_100_000]]) {
  test('history never evicts the reopened chat it is archiving at the ' + limit + ' limit', async () => {
    const stored = {chat: {...savedChat, updatedAt: 1000, messages: [{role: 'user', text: 'x'.repeat(bytes)}]}, history: []};
    for (let i = 0; i < count; i++) {
      const id = 'old-' + i;
      const body = {...stored.chat, id, updatedAt: i + 1, workspace: null};
      stored['history:' + id] = body;
      stored.history.unshift({id, title: id, updatedAt: i + 1, bytes: Buffer.byteLength(JSON.stringify(body))});
    }
    const f = await chatFixture(stored);
    f.main.emit({action: 'history.open', id: 'old-0'});
    await until(() => f.main.state().chat.id === 'old-0' && !f.main.state().workspacePending);
    f.main.emit({action: 'new'});
    await until(() => f.main.state().chat.id !== 'old-0' && !f.main.state().workspacePending);
    assert.ok(stored['history:old-0'], 'the chat that was just read is still saved');
    assert.ok(f.main.state().history.some(h => h.id === 'old-0'));
    assert.equal(stored['history:old-1'], undefined, 'the oldest of the other chats makes room');
    assert.equal(stored.history.length, count);
  });
}

for (const [count, bytes, remaining] of [[50, 1, 50], [4, 1_100_000, 3]]) {
  test('history evicts oldest archived bodies at the ' + (bytes === 1 ? 'count' : 'byte') + ' limit', async () => {
    const stored = {chat: {...savedChat, messages: [{role: 'user', text: 'x'.repeat(bytes)}]}, history: []};
    for (let i = 0; i < count; i++) {
      const id = 'old-' + i;
      const body = {...stored.chat, id, workspace: null};
      stored['history:' + id] = body;
      stored.history.push({id, updatedAt: i, bytes: Buffer.byteLength(JSON.stringify(body))});
    }
    const f = await chatFixture(stored);
    f.main.emit({action: 'new'});
    await until(() => f.main.state().chat.id !== savedChat.id && !f.main.state().workspacePending);
    assert.equal(stored.history.length, remaining);
    assert.equal(stored.history[0].id, savedChat.id);
    assert.equal(stored['history:old-0'], undefined);
    const deleted = stored.history.at(-1).id;
    f.main.emit({action: 'history.delete', id: deleted});
    await until(() => !f.main.state().workspacePending && !f.main.state().history.some(h => h.id === deleted));
    assert.equal(stored['history:' + deleted], undefined);
  });
}

test('history leaves the current chat intact when archiving hits a storage error', async () => {
  const current = {...savedChat, messages: [{role: 'user', text: 'Keep me'}]};
  const f = await chatFixture({chat: current});
  const gate = f.holdWrite();
  f.main.emit({action: 'new'});
  await until(() => f.writes.length);
  gate.reject(Error('quota exceeded'));
  await until(() => f.main.state().workspaceIssue?.code === 'storage' && !f.main.state().workspacePending);
  assert.equal(f.main.state().chat.id, current.id);
  assert.equal(f.stored.chat.messages[0].text, 'Keep me');
  assert.equal(f.stored['history:legacy'], undefined);
  assert.deepEqual(f.ended, []);
});

test('workspace state reserves one turn, ignores stale end, and finalizes on disconnect', async () => {
  const context = deferred();
  const f = await chatFixture({}, {context: () => context.promise});
  await f.pick(storefront);
  const panelB = f.panel();
  f.main.emit({action: 'send', text: 'A', windowId: 1});
  panelB.emit({action: 'send', text: 'B', windowId: 2});
  await until(() => f.main.state().chat.running, 'reserved turn');
  context.resolve('fixed target');
  const first = await until(() => f.latest('send'), 'first send');
  assert.equal(f.packets.filter(p => p.action === 'send').length, 1);
  f.main.emit({action: 'stop'});
  assert.equal((await until(() => f.latest('stop'), 'stop')).turnId, first.turnId);
  f.chat.chatEvent(first.chat, {type: 'end'}, first.turnId);
  f.main.emit({action: 'send', text: 'Next', windowId: 1});
  const next = await until(() => f.latest('send') !== first && f.latest('send'), 'second send');
  f.chat.chatEvent(first.chat, {type: 'end'}, first.turnId);
  assert.equal(f.main.state().chat.running, true);
  f.chat.chatEvent(next.chat, {type: 'tool', id: 'step1', name: 'snapshot'}, next.turnId);
  await f.connect(false);
  await until(() => !f.main.state().chat.running, 'disconnect');
  assert.equal(f.main.state().workspacePending, null);
  assert.equal(f.main.state().chat.messages.find(m => m.id === 'step1').state, 'error');
  await f.connect();
  assert.equal(f.main.state().workspacePending, 'validate');
  await f.connect(false);
  await until(() => f.main.state().workspacePending === null, 'disconnect clears pending validation');
});

test('workspace target pins the sending window, handles closed tabs and rejects stale MCP calls', async () => {
  const workspace = {id: 'ws', name: 'storefront', ...storefront};
  const f = chromeFixture({chat: {...savedChat, workspaceId: workspace.id, agent: 'codex'}, workspaces: [workspace]});
  const url = 'http://localhost:3000/login';
  const tab = (id, windowId, active = true, tabUrl = url) => ({id, windowId, active, url: tabUrl, title: 'Storefront', groupId: -1});
  const tabs = new Map([[11, tab(11, 1)], [22, tab(22, 2)], [23, tab(23, 2, false)], [33, tab(33, 3, true, 'chrome://settings/')]]);
  const packets = [], actions = [];
  const native = {onMessage: event(), onDisconnect: event(), disconnect() {},
    postMessage: packet => packets.push(structuredClone(packet))};
  const gates = new Map();
  Object.assign(chrome.runtime, {connectNative: () => native, onStartup: event(), onMessage: event()});
  Object.assign(chrome, {
    action: {setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}},
    windows: {onRemoved: event()},
    webNavigation: {onCreatedNavigationTarget: event()},
    debugger: {onDetach: event(), onEvent: event(), attach: async () => { actions.push('attach'); }},
    tabs: {
      onRemoved: event(), onUpdated: event(), onCreated: event(), onActivated: event(), onAttached: event(), onDetached: event(),
      query: async filter => [...tabs.values()].filter(item =>
        (!filter.active || item.active) && (filter.windowId == null || item.windowId === filter.windowId)),
      get: async id => {
        const gate = gates.get(id);
        if (gate) { gate.started = true; await gate.promise; }
        if (!tabs.has(id)) throw Error('No tab with id ' + id);
        return {...tabs.get(id)};
      },
      update: async () => { actions.push('update'); },
      remove: async () => { actions.push('remove'); },
    },
  });
  const workspacePacket = action => packets.findLast(p => p.type === 'workspace' && p.action === action);
  const sends = () => packets.filter(p => p.type === 'chat' && p.action === 'send');
  const emit = packet => native.onMessage.emit(packet);
  const chatEvent = (turn, event) => emit({type: 'chat_event', chat: turn.chat, turnId: turn.turnId, event});
  const activate = (id, windowId) => {
    for (const item of tabs.values()) if (item.windowId === windowId) item.active = item.id === id;
    chrome.tabs.onActivated.emit({tabId: id, windowId});
  };
  await import('../src/background/worker.js');
  const a = f.panel(), b = f.panel(), c = f.panel();
  a.emit({action: 'connect'});
  await until(() => f.stored.enabled, 'native connection');
  emit({type: 'ready', capabilities: {workspace: 1}});
  await until(() => workspacePacket('validate'), 'workspace validation');
  emit({type: 'workspace_result', requestId: workspacePacket('validate').requestId, status: 'selected', directory: storefront});
  emit({type: 'chat_event', event: {type: 'agents', agents: [claude, codex]}});
  a.emit({action: 'target.watch', windowId: 1});
  b.emit({action: 'target.watch', windowId: 2});
  c.emit({action: 'target.watch', windowId: 3});
  assert.equal((await until(a.target, 'target A')).tabId, 11);
  assert.equal((await until(b.target, 'target B')).tabId, 22);
  assert.equal((await until(c.target, 'target C')).status, 'unsupported');

  const firstGet = deferred();
  gates.set(22, firstGet);
  b.emit({action: 'send', text: 'Read this login page', windowId: 2});
  await until(() => firstGet.started, 'pinned tab lookup');
  activate(23, 2);
  await until(() => b.target()?.tabId === 23, 'updated preview');
  firstGet.resolve();
  gates.delete(22);
  const first = await until(() => sends()[0], 'first native send');
  assert.equal(a.state().chat.turnTarget.tabId, 22);
  const handle = /- tab "([^"]+)".*the user's current tab/.exec(first.context)?.[1];
  assert.ok(handle);
  assert.match(first.context, /localhost:3000\/login/);

  // Hold one tool in the queue while another old tool waits for admission.
  const toolGate = deferred();
  gates.set(22, toolGate);
  const base = {session: 'chat-' + first.chat, turnId: first.turnId, name: 'list_tabs', args: {}};
  emit({...base, id: 100});
  await until(() => toolGate.started, 'first MCP call queued');
  emit({...base, id: 101, name: 'close_tab', args: {tab: handle}});
  chatEvent(first, {type: 'end'});
  const closedGet = deferred();
  gates.set(23, closedGet);
  b.emit({action: 'send', text: 'Run tests anyway', windowId: 2});
  await until(() => closedGet.started, 'second pinned lookup');
  tabs.delete(23);
  chrome.tabs.onRemoved.emit(23);
  activate(22, 2);
  gates.delete(22);
  toolGate.resolve();
  closedGet.resolve();
  gates.delete(23);
  const second = await until(() => sends()[1], 'send with a closed target');
  assert.equal(sends().length, 2);
  assert.equal(b.state().chat.turnTarget.status, 'closed');
  assert.equal(b.state().chat.turnTarget.tabId, 23);
  assert.doesNotMatch(second.context, /the user's current tab/);
  assert.equal((await until(() => packets.find(p => p.id === 101), 'stale queue reply')).result.isError, true);
  emit({...base, id: 102, name: 'close_tab', args: {tab: handle}});
  assert.equal((await until(() => packets.find(p => p.id === 102), 'stale direct reply')).result.isError, true);
  assert.equal(actions.length, 0);
  chatEvent(first, {type: 'end'});
  assert.equal(a.state().chat.running, true);
  chatEvent(second, {type: 'end'});

  // A different MCP session can open a tab it owns, even while the panels watch it.
  tabs.set(44, tab(44, 4, true, 'about:blank'));
  chrome.tabs.create = async () => tabs.get(44);
  chrome.tabs.group = async () => 4;
  chrome.tabs.update = async (id, options) => Object.assign(tabs.get(id), options);
  const opening = deferred();
  chrome.debugger.attach = () => opening.promise;
  chrome.tabGroups = {update: async () => {}};
  emit({id: 103, session: 'external', name: 'open_tab', args: {url}});
  a.emit({action: 'target.watch', windowId: 4});
  assert.equal((await until(() => a.target()?.status === 'owned' && a.target(), 'owned target')).status, 'owned');
  opening.reject(Error('End the fixture browser operation'));
  await until(() => packets.find(p => p.id === 103), 'fixture operation finished');
});

test('history trims an oversized chat so it can still be replaced and settles its running step', async () => {
  const messages = [{role: 'user', text: 'Big job'},
    ...Array.from({length: 6}, () => ({role: 'assistant', text: 'x'.repeat(1_000_000)}))];
  const f = await chatFixture({chat: {...savedChat, messages}});
  f.main.emit({action: 'send', text: 'Continue', windowId: 1});
  await until(() => f.latest('send'));
  const turn = f.latest('send');
  f.chat.chatEvent(savedChat.id, {type: 'tool', id: 'step', name: 'Run command', input: {}}, turn.turnId);
  f.main.emit({action: 'new'});
  await until(() => f.main.state().chat.id !== savedChat.id && !f.main.state().workspacePending, 'new chat');
  const body = f.stored['history:legacy'];
  assert.ok(Buffer.byteLength(JSON.stringify(body)) <= 4 * 1024 * 1024);
  assert.equal(body.messages.at(-1).state, 'error');
  assert.equal(body.messages.at(-2).text, 'Continue');
  assert.equal(f.main.state().history[0].title, 'Big job');
});

test('history refuses to open or delete a chat while a turn runs', async () => {
  const old = {...savedChat, id: 'old', messages: [{role: 'user', text: 'Earlier'}]};
  const f = await chatFixture({history: [{id: 'old', title: 'Earlier', updatedAt: 1, bytes: 100}], 'history:old': old});
  f.main.emit({action: 'send', text: 'Now', windowId: 1});
  await until(() => f.latest('send'));
  const current = f.main.state().chat.id;
  f.main.emit({action: 'history.open', id: 'old'});
  f.main.emit({action: 'history.delete', id: 'old'});
  f.main.emit({action: 'history.delete', id: current});
  await wait(30);
  assert.equal(f.main.state().chat.id, current);
  assert.ok(f.stored['history:old']);
});
