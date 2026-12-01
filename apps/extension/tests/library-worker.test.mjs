import assert from 'node:assert/strict';
import test from 'node:test';

const fingerprint = 'a'.repeat(64), changedFingerprint = 'b'.repeat(64);
const server = (id, fp = fingerprint, supported = true) => ({
  id, fingerprint: fp, supported, scope: id.split(':')[0], name: id.split(':')[1],
  transport: 'stdio', summary: 'Local executable', detail: 'Local executable', source: '~/.mcp.json', reason: null
});
const agents = ['claude', 'codex'].map(name => ({name, models: [{id: 'default', efforts: []}],
  available: true, commands: name === 'claude' ? ['compact'] : []}));
const workspace = {id: 'ws', name: 'project', path: 'D:\\project', identity: 'project-identity'};
let serial = 0;
async function fixture({supported = true, activeWorkspace = null, enabled = {}, session = null,
  save = async () => {}} = {}) {
  const data = {chat: {id: 'current', agent: 'claude', model: 'default', session, messages: [],
    workspaceId: activeWorkspace?.id}, workspaces: activeWorkspace ? [activeWorkspace] : [], mcpEnabled: {...enabled}};
  let onConnect, onMessage;
  globalThis.chrome = {runtime: {id: 'test', getURL: path => path, onConnect: {addListener: fn => { onConnect = fn; }}},
    storage: {local: {get: async () => structuredClone(data), set: async values => {
      await save(values);
      Object.assign(data, structuredClone(values));
    }}}};
  const chat = await import('../src/background/chat.js?library=' + ++serial);
  const packets = [], messages = [];
  let connected = true;
  const capabilities = {workspace: 1, workspaceAgents: ['claude', 'codex'], library: supported ? 1 : 0};
  chat.setupChat({connected: () => connected, post: packet => (packets.push(packet), true),
    end: async () => {}, context: async () => ''});
  onConnect({name: 'chat', sender: {id: 'test', url: 'panel/panel.html'},
    onMessage: {addListener: fn => { onMessage = fn; }}, onDisconnect: {addListener: () => {}},
    postMessage: message => messages.push(structuredClone(message))});
  const state = () => messages.findLast(m => m.type === 'state');
  const request = (action, props = {}) => onMessage({action, ...props});
  const latest = action => packets.findLast(p => p.action === action);
  const reply = (packet, body) => chat.libraryResult({requestId: packet.requestId, status: 'ok', ...body});
  const list = (mcp = [], skills = [], packet = latest('list'), extra = {}) => reply(packet, {library: {
    agent: packet.agent, workspace: {status: packet.workspace ? 'ok' : 'none'},
    sources: {mcp: {global: '~/.mcp.json', workspace: null}, skills: {global: '~/.skills', workspace: null}},
    problems: [], mcp, skills, ...extra
  }});
  const probe = packet => reply(packet, {probe: {id: packet.id, fingerprint: packet.fingerprint,
    state: 'connected', tools: ['search'], message: 'Connected.'}});
  const connect = async (value = true) => {
    connected = value;
    await chat.chatStatus(value, capabilities);
    if (!value) return;
    chat.chatEvent('current', {type: 'agents', agents});
    if (activeWorkspace) chat.workspaceResult({requestId: latest('validate').requestId,
      status: 'selected', directory: activeWorkspace});
    await settle();
  };
  await connect();
  const fail = (packet, message) => chat.libraryResult({requestId: packet.requestId, status: 'error', error: {message}});
  return {data, state, request, latest, packets, list, probe, fail, connect, messages,
    event: (packet, event) => chat.chatEvent(packet.chat, event, packet.turnId),
    finish: packet => chat.chatEvent(packet.chat, {type: 'end'}, packet.turnId)};
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test('unsupported hosts leave the library unavailable without sending a list', async () => {
  const f = await fixture({supported: false});
  assert.equal(f.state().librarySupported, false);
  f.request('library.refresh');
  assert.equal(f.state().library, null);
  assert.equal(f.latest('list'), undefined);
});

test('library ignores mismatched and stale list replies after agent and connection changes', async () => {
  const f = await fixture();
  f.request('library.refresh');
  const first = f.latest('list');
  assert.equal(f.state().library.status, 'loading');
  f.list([], [], {...first, requestId: 'wrong'});
  await settle();
  assert.equal(f.state().library.status, 'loading');
  f.request('settings', {agent: 'codex'});
  assert.equal(f.state().library, null);
  f.request('library.refresh');
  const second = f.latest('list');
  assert.notEqual(first.requestId, second.requestId);
  f.list([server('global:old')], [], first);
  await settle();
  assert.equal(f.state().library.status, 'loading');
  f.list([], [], second);
  await settle();
  assert.equal(f.state().library.agent, 'codex');
  f.request('library.refresh');
  const third = f.latest('list');
  await f.connect(false);
  f.list([server('global:late')], [], third);
  await settle();
  assert.equal(f.state().librarySupported, false);
  assert.equal(f.state().library, null);
});

test('MCP consent requires a current supported fingerprint and changed servers stay off', async () => {
  const f = await fixture({activeWorkspace: workspace});
  const id = 'workspace:search', globalId = 'global:search';
  f.request('library.refresh');
  assert.deepEqual(f.latest('list').workspace, {path: workspace.path, identity: workspace.identity});
  f.list([server(id), server(globalId), server('global:unsupported', fingerprint, false)]);
  await settle();
  assert.equal(f.latest('probe'), undefined);
  for (const [serverId, fp] of [[id, changedFingerprint], ['global:unsupported', fingerprint], ['global:missing', fingerprint]]) {
    f.request('mcp.toggle', {id: serverId, fingerprint: fp, enabled: true});
  }
  assert.equal(f.latest('probe'), undefined);
  assert.deepEqual(f.data.mcpEnabled, {});
  f.request('mcp.toggle', {id, fingerprint, enabled: true, command: 'ignored'});
  await settle();
  const probe = f.latest('probe');
  assert.deepEqual(f.data.mcpEnabled, {'claude|project-identity|workspace:search': fingerprint});
  assert.deepEqual(Object.keys(probe).sort(), ['action', 'agent', 'fingerprint', 'id', 'requestId', 'type', 'workspace']);
  assert.equal(probe.id, id);
  f.request('mcp.toggle', {id: globalId, fingerprint, enabled: true});
  await settle();
  f.probe(probe);
  f.probe(f.latest('probe'));
  await settle();
  assert.equal(f.state().library.mcp[0].probe.state, 'connected');
  f.request('send', {text: 'Use local tools', windowId: 1});
  await settle();
  const turn = f.latest('send');
  assert.deepEqual(turn.mcp, [{id, fingerprint}, {id: globalId, fingerprint}]);
  f.request('mcp.toggle', {id: globalId, fingerprint, enabled: false});
  await settle();
  assert.equal(f.state().library.mcp[1].enabled, true);
  f.finish(turn);
  f.request('library.refresh');
  const count = f.packets.filter(p => p.action === 'probe').length;
  f.list([server(id, changedFingerprint), server(globalId)]);
  await settle();
  assert.deepEqual(f.state().library.mcp.map(s => [s.id, s.enabled, s.changed]),
    [[id, false, true], [globalId, true, false]]);
  assert.deepEqual(f.packets.filter(p => p.action === 'probe').slice(count).map(p => p.id), [globalId]);
  f.request('mcp.toggle', {id: globalId, fingerprint, enabled: false});
  await settle();
  f.probe(f.latest('probe'));
  await settle();
  assert.equal(f.state().library.mcp[1].probe, null);
  f.request('send', {text: 'Report the changed definition', windowId: 1});
  await settle();
  assert.deepEqual(f.latest('send').mcp, [{id, fingerprint}], 'the stored ref lets the host report the change');
});

test('probes only enabled servers and starts queued work as a slot frees', async () => {
  const servers = Array.from({length: 7}, (_, i) => server('global:s' + i));
  const enabled = Object.fromEntries(servers.slice(0, 6).map(s => ['claude||' + s.id, fingerprint]));
  const f = await fixture({enabled});
  f.request('library.refresh');
  f.list(servers);
  await settle();
  const probes = () => f.packets.filter(p => p.action === 'probe');
  assert.equal(probes().length, 4);
  f.probe(probes()[0]);
  await settle();
  assert.equal(probes().length, 5);
  f.probe(probes()[1]);
  await settle();
  assert.deepEqual(probes().map(p => p.id), servers.slice(0, 6).map(s => s.id));
  for (const packet of probes().slice(2)) f.probe(packet);
  await settle();
});

test('a send queued during consent removal excludes the disabled server', async () => {
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  const id = 'global:search';
  const f = await fixture({enabled: {'claude||global:search': fingerprint},
    save: async values => { if (values.mcpEnabled) await hold; }});
  f.request('library.refresh');
  f.list([server(id)]);
  await settle();
  f.probe(f.latest('probe'));
  await settle();
  f.request('mcp.toggle', {id, fingerprint, enabled: false});
  f.request('send', {text: 'Continue without local tools', windowId: 1});
  await settle();
  const sentEarly = f.latest('send');
  release();
  await settle();
  assert.equal(sentEarly, undefined);
  const turn = f.latest('send');
  assert.equal(turn.text, 'Continue without local tools');
  assert.equal(turn.mcp, undefined);
});

test('list and probe timeouts settle pending state and ignore late replies', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const id = 'global:search';
  const f = await fixture({enabled: {'claude||global:search': fingerprint}});
  f.request('library.refresh');
  const late = f.latest('list');
  t.mock.timers.tick(20_000);
  await settle();
  assert.equal(f.state().library.status, 'error');
  assert.match(f.state().library.error, /timed out/);
  f.list([server(id)], [], late);
  await settle();
  assert.equal(f.state().library.status, 'error');
  f.request('library.refresh');
  f.list([server(id)]);
  await settle();
  const probe = f.latest('probe');
  t.mock.timers.tick(45_000);
  await settle();
  assert.equal(f.state().library.mcp[0].probe.state, 'failed');
  assert.match(f.state().library.mcp[0].probe.message, /timed out/);
  f.probe(probe);
  await settle();
  assert.equal(f.state().library.mcp[0].probe.state, 'failed');
  f.request('mcp.retry', {id});
  assert.notEqual(f.latest('probe').requestId, probe.requestId);
  await f.connect(false);
  assert.equal(f.state().library, null);
});

test('leading skill commands load the library, prefer workspace skills and yield to built-ins', async () => {
  const f = await fixture({activeWorkspace: workspace, session: 'session'});
  f.request('send', {text: '/1review_v2.0  keep spacing', windowId: 1});
  const list = f.latest('list');
  assert.equal(list.agent, 'claude');
  assert.equal(f.latest('send'), undefined);
  f.list([], [
    {id: 'global:1review_v2.0', scope: 'global', name: '1review_v2.0'},
    {id: 'workspace:1review_v2.0', scope: 'workspace', name: '1review_v2.0'},
    {id: 'workspace:compact', scope: 'workspace', name: 'compact'}
  ]);
  await settle();
  const skillTurn = f.latest('send');
  assert.equal(skillTurn.text, '/1review_v2.0  keep spacing');
  assert.deepEqual(skillTurn.skill, {id: 'workspace:1review_v2.0'});
  f.finish(skillTurn);
  f.request('send', {text: '/unknown', windowId: 1});
  assert.equal(f.latest('send'), skillTurn);
  assert.match(f.messages.findLast(m => m.type === 'message').message.text, /command.*available/i);
  f.request('send', {text: '/compact', windowId: 1});
  await settle();
  const compact = f.latest('send');
  assert.equal(compact.command, 'compact');
  assert.equal(compact.skill, undefined);
  assert.equal(compact.mcp, undefined);
});

test('a send before the library loads names only the consent for this agent and workspace', async () => {
  const other = 'c'.repeat(64);
  const f = await fixture({activeWorkspace: workspace, enabled: {
    'claude||global:mine': fingerprint, 'claude|project-identity|workspace:local': changedFingerprint,
    'claude|other-identity|workspace:elsewhere': other, 'codex||global:theirs': other
  }});
  f.request('send', {text: 'Go', windowId: 1});
  await settle();
  assert.deepEqual(f.latest('send').mcp, [
    {id: 'global:mine', fingerprint}, {id: 'workspace:local', fingerprint: changedFingerprint}
  ]);
  assert.equal(f.latest('list'), undefined);
});

test('consent removal holds when it cannot be saved and an older click cannot undo it', async () => {
  let fail = false, release;
  const hold = new Promise(resolve => { release = resolve; });
  const f = await fixture({save: async values => {
    if (!values.mcpEnabled) return;
    if (fail) throw Error('quota exceeded');
    await hold;
  }});
  const id = 'global:search';
  f.request('library.refresh');
  f.list([server(id)]);
  await settle();
  f.request('mcp.toggle', {id, fingerprint, enabled: true});
  await settle();
  f.request('mcp.toggle', {id, fingerprint, enabled: false});
  release();
  await settle();
  assert.equal(f.latest('probe'), undefined);
  assert.deepEqual(f.data.mcpEnabled, {});
  f.request('mcp.toggle', {id, fingerprint, enabled: true});
  await settle();
  f.probe(f.latest('probe'));
  await settle();
  fail = true;
  f.request('mcp.toggle', {id, fingerprint, enabled: false});
  await settle();
  assert.equal(f.state().library.mcp[0].enabled, false);
  assert.equal(f.state().workspaceIssue.code, 'storage');
  f.request('send', {text: 'Without it', windowId: 1});
  await settle();
  assert.equal(f.latest('send').mcp, undefined);
});

test('loading a skill reserves the turn, can be stopped and reports a failed load', async () => {
  const f = await fixture();
  const last = () => f.messages.findLast(m => m.type === 'message').message;
  f.request('send', {text: '/review', windowId: 1});
  const first = f.latest('list');
  assert.equal(f.state().chat.running, true);
  assert.equal(last().text, '/review');
  f.request('send', {text: 'second', windowId: 1});
  f.request('stop');
  f.list([], [{id: 'global:review', scope: 'global', name: 'review'}], first);
  await settle();
  assert.equal(f.latest('send'), undefined);
  assert.equal(f.state().chat.running, false);
  assert.equal(last().text, 'Stopped.');
  f.request('settings', {agent: 'codex'});
  f.request('send', {text: '/review', windowId: 1});
  f.list([]);
  await settle();
  assert.equal(f.latest('send'), undefined);
  assert.equal(f.state().chat.running, false);
  assert.match(last().text, /command is unavailable/);
  f.request('settings', {agent: 'claude'});
  f.request('send', {text: '/review', windowId: 1});
  f.fail(f.latest('list'), 'No access.');
  await settle();
  assert.equal(f.latest('send'), undefined);
  assert.equal(f.state().chat.running, false);
  assert.equal(last().text, 'Could not load skills. No access.');
});

test('an unsupported host treats an unknown slash name as an unavailable command', async () => {
  const f = await fixture({supported: false});
  f.request('send', {text: '/review', windowId: 1});
  await settle();
  assert.equal(f.latest('list'), undefined);
  assert.equal(f.latest('send'), undefined);
  assert.match(f.messages.findLast(m => m.type === 'message').message.text, /command is unavailable/);
});

test('retry probes only an enabled server', async () => {
  const f = await fixture({enabled: {'claude||global:on': fingerprint}});
  f.request('library.refresh');
  f.list([server('global:on'), server('global:off')]);
  await settle();
  f.probe(f.latest('probe'));
  await settle();
  f.request('mcp.retry', {id: 'global:off'});
  f.request('mcp.retry', {id: 'global:on'});
  assert.deepEqual(f.packets.filter(p => p.action === 'probe').map(p => p.id), ['global:on', 'global:on']);
  f.probe(f.latest('probe'));
  await settle();
});

test('a skipped server notice marks the library stale so it is listed again', async () => {
  const id = 'global:search';
  const f = await fixture({enabled: {'claude||global:search': fingerprint}});
  f.request('library.refresh');
  f.list([server(id)]);
  await settle();
  f.probe(f.latest('probe'));
  await settle();
  f.request('send', {text: 'Go', windowId: 1});
  await settle();
  const turn = f.latest('send');
  f.event(turn, {type: 'notice', text: 'Claude context compacted.'});
  assert.equal(f.state().library.status, 'ready');
  const text = 'MCP server "search" changed since you turned it on. Review it in MCP servers.';
  f.event(turn, {type: 'notice', code: 'mcp_skipped', text});
  assert.equal(f.state().library, null);
  assert.equal(f.messages.findLast(m => m.type === 'message').message.text, text);
  f.request('library.refresh');
  f.list([server(id, changedFingerprint)]);
  await settle();
  const [row] = f.state().library.mcp;
  assert.deepEqual([row.enabled, row.changed, row.probe], [false, true, null]);
  f.finish(turn);
  f.request('mcp.toggle', {id, fingerprint: changedFingerprint, enabled: false});
  await settle();
  assert.deepEqual(f.data.mcpEnabled, {});
  assert.equal(f.state().library.mcp[0].changed, false);
});

test('consent for a removed server is dropped only when its scope was listed without problems', async () => {
  const keys = ['claude||global:gone', 'claude||global:kept', 'claude|project-identity|workspace:gone',
    'claude|other-identity|workspace:gone', 'codex||global:gone'];
  const f = await fixture({activeWorkspace: workspace, enabled: Object.fromEntries(keys.map(key => [key, fingerprint]))});
  const listed = async extra => {
    f.request('library.refresh');
    f.list([server('global:kept')], [], f.latest('list'), extra);
    await settle();
    f.probe(f.latest('probe'));
    await settle();
    return Object.keys(f.data.mcpEnabled);
  };
  const problem = (scope, kind = 'mcp') => ({scope, kind, path: '~/.claude.json', message: 'Invalid JSON.'});
  const noWorkspace = {status: 'error', error: {message: 'No access.'}};
  // Claude's global file also holds workspace servers, so its failure keeps both scopes.
  assert.deepEqual(await listed({problems: [problem('global')]}), keys);
  assert.deepEqual(await listed({problems: [problem('workspace')], workspace: noWorkspace}),
    [keys[1], keys[2], keys[3], keys[4]]);
  assert.deepEqual(await listed({problems: [problem('workspace')]}), [keys[1], keys[2], keys[3], keys[4]]);
  assert.deepEqual(await listed({problems: [problem('workspace', 'skills')]}), [keys[1], keys[3], keys[4]]);
  f.request('send', {text: 'Go', windowId: 1});
  await settle();
  assert.deepEqual(f.latest('send').mcp, [{id: 'global:kept', fingerprint}]);
});

test('a seventeenth server is refused with a message until another is turned off', async () => {
  const servers = Array.from({length: 18}, (_, i) => server('global:s' + i));
  const f = await fixture({enabled: Object.fromEntries(servers.slice(0, 15).map(s => ['claude||' + s.id, fingerprint]))});
  f.request('library.refresh');
  f.list(servers);
  await settle();
  const toggle = async (index, enabled, fp = fingerprint) => {
    f.request('mcp.toggle', {id: 'global:s' + index, fingerprint: fp, enabled});
    await settle();
  };
  const on = () => f.state().library.mcp.filter(s => s.enabled).map(s => s.id);
  assert.equal(f.state().library.mcpNotice, null);
  // Both clicks land before either is saved.
  f.request('mcp.toggle', {id: 'global:s15', fingerprint, enabled: true});
  await toggle(16, true);
  assert.equal(on().length, 16);
  assert.equal(on().includes('global:s16'), false);
  assert.equal(Object.keys(f.data.mcpEnabled).length, 16);
  assert.match(f.state().library.mcpNotice, /16/);
  await toggle(0, false);
  assert.equal(f.state().library.mcpNotice, null);
  await toggle(16, true);
  assert.equal(on().includes('global:s16'), true);
  // A changed server already has its place, so it can be approved again at the limit.
  f.request('library.refresh');
  f.list(servers.map(s => s.id === 'global:s1' ? server(s.id, changedFingerprint) : s));
  await settle();
  await toggle(1, true, changedFingerprint);
  assert.equal(on().length, 16);
  assert.equal(f.state().library.mcpNotice, null);
  await f.connect(false);
});

test('a send that cannot carry every server saved for this folder says so', async () => {
  const f = await fixture({activeWorkspace: workspace, enabled: Object.fromEntries(Array.from({length: 18}, (_, i) =>
    [i < 9 ? 'claude||global:s' + i : 'claude|project-identity|workspace:s' + i, fingerprint]))});
  f.request('send', {text: 'Go', windowId: 1});
  await settle();
  assert.equal(f.latest('send').mcp.length, 16);
  assert.match(f.messages.findLast(m => m.type === 'message').message.text, /16 MCP servers.*2 .*left out/i);
});
