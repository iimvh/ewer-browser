// Chat state lives in the service worker so a turn keeps running while the side panel is
// closed. The native host runs the agent CLI and streams events back as `chat_event`.
const panels = new Set();
const storage = chrome.storage.local;
let chat = null;
let host = {post: () => false, connected: () => false, connect: () => {}};
let saving = null;
let loading, stateReady = false, writes = Promise.resolve();
let workspaces = [], operation = null, activeTurn = null;
let workspaceSupported = false, workspaceError = null, workspaceIssue = null;
let workspaceAgents = [];
let needsValidation = false, needsAgentList = false;
const directoryErrors = new Set(['not_found', 'not_directory', 'access_denied', 'unavailable', 'workspace_error', 'identity_changed']);
const cliErrors = new Set(['codex_missing', 'codex_not_ready', 'codex_incompatible',
  'claude_missing', 'claude_not_ready', 'claude_incompatible']);
const issue = (code, message) => ({code, message});
const disconnected = () => issue('disconnected', 'Mất kết nối với Browser Kernel.');
const changed = () => issue('identity_changed', 'Thư mục đã thay đổi. Hãy chọn lại workspace.');
const selected = () => workspaces.find(w => w.id === chat.workspaceId);

const fresh = (previous, workspaceId = previous?.workspaceId ?? null) => ({
  id: crypto.randomUUID().replaceAll('-', ''),
  workspaceId,
  agent: previous?.agent || 'claude',
  model: previous?.model || 'haiku',
  effort: previous?.effort ?? null,
  agents: previous?.agents || [],
  session: null,
  running: false,
  turnTarget: null,
  messages: []
});

function load() {
  if (stateReady) return Promise.resolve(true);
  return loading ??= (async () => {
    let data;
    try { data = await storage.get(['chat', 'workspaces']); }
    catch (e) {
      workspaceIssue = storageIssue(e);
      chat ??= fresh();
      return false;
    }
    workspaces = Array.isArray(data.workspaces) ? data.workspaces : [];
    const saved = data.chat;
    chat = saved ? {...saved, workspaceId: saved.workspaceId ?? null, effort: saved.effort ?? null,
      agents: [], running: false, turnTarget: null} : fresh();
    finishSteps(false);
    if (workspaceIssue?.code === 'storage') workspaceIssue = null;
    stateReady = true;
    return true;
  })().finally(() => { loading = null; });
}

// Keep the chosen agent, model and thinking level to ones the host offers. The host checks
// them again, so this only keeps the panel honest. Null effort means the CLI's default.
function choose(agentName, model, effort, current = chat) {
  const offered = current.workspaceId ? current.agents.filter(a => workspaceAgents.includes(a.name)) : current.agents;
  const agent = offered.find(a => a.name === agentName) || offered.find(a => a.name === current.agent) || offered[0];
  if (!agent) return;
  // Another CLI cannot resume this CLI's conversation.
  if (agent.name !== current.agent) current.session = null;
  current.agent = agent.name;
  const found = agent.models.find(m => m.id === model) || agent.models.find(m => m.id === current.model) || agent.models[0];
  current.model = found?.id || current.model;
  current.effort = found?.efforts.includes(effort) ? effort : null;
}

const storageIssue = error => issue('storage', 'Không lưu được trạng thái. ' + error.message);
const persisted = current => ({...current, messages: current.messages.slice(-300)});
function queueWrite(fn) {
  const result = writes.then(fn);
  writes = result.catch(() => {});
  return result;
}

function save() {
  clearTimeout(saving);
  saving = setTimeout(() => {
    queueWrite(() => storage.set({chat: persisted(chat)})).catch(e => {
      workspaceIssue = storageIssue(e);
      publish();
    });
  }, 400);
}
function broadcast(message) {
  for (const port of panels) port.postMessage(message);
}
const publish = () => {
  if (chat) broadcast({type: 'state', chat, connected: host.connected(), workspaces,
    stateReady, workspaceSupported, workspaceAgents, workspaceError, workspaceIssue, workspacePending: operation?.phase ?? null});
};
function push(message) {
  chat.messages.push(message);
  broadcast({type: 'message', index: chat.messages.length - 1, message});
  save();
  return message;
}
function patch(message) {
  broadcast({type: 'message', index: chat.messages.indexOf(message), message});
}

export function setupChat(options) {
  host = options;
}

function finishSteps(notify = true) {
  for (const m of chat.messages) {
    if (m.role !== 'tool' || m.state !== 'running') continue;
    m.state = 'error';
    if (notify) patch(m);
  }
}

function finishTurn(message) {
  if (message) push(message);
  activeTurn = null;
  chat.running = false;
  chat.turnTarget = null;
  finishSteps();
  publish();
  save();
}

export function chatStatus(connected, capabilities = {}, detail = '') {
  workspaceSupported = connected && capabilities.workspace === 1;
  workspaceAgents = workspaceSupported
    ? (Array.isArray(capabilities.workspaceAgents) ? capabilities.workspaceAgents : ['codex']) : [];
  needsValidation = workspaceSupported;
  needsAgentList = connected;
  if (!connected && chat) {
    if (operation) {
      operation.cancelled = true;
      if (!operation.writing) {
        operation.resolve?.(operation.phase === 'confirm' ? false : {status: 'error', error: disconnected()});
        operation = null;
      }
    }
    workspaceIssue = issue('disconnected', detail || disconnected().message);
    if (activeTurn) finishTurn({role: 'error', text: 'Mất kết nối với Browser Kernel nên lượt này đã dừng.'});
  }
  if (connected && workspaceIssue?.code === 'disconnected') workspaceIssue = null;
  return load().then(ready => {
    if (ready) refreshHost();
    publish();
  });
}

function refreshHost() {
  if (!needsAgentList || !host.connected()) return;
  needsAgentList = false;
  chat.agents = [];
  host.post({type: 'chat', action: 'agents', chat: chat.id});
  revalidate();
}

export function isActiveTurn(chatId, turnId) {
  return Boolean(activeTurn && chat?.id === chatId && activeTurn.chatId === chatId && activeTurn.id === turnId);
}

export function tabClosed(tabId) {
  if (chat?.turnTarget?.tabId !== tabId) return;
  chat.turnTarget = {...chat.turnTarget, status: 'closed'};
  publish();
}

export function chatEvent(id, event, turnId) {
  if (!stateReady || !event) return;
  if (event.type !== 'agents') {
    if (id !== chat.id || !activeTurn) return;
    if (turnId != null ? !isActiveTurn(id, turnId) : activeTurn.tagged) return;
  }
  const last = chat.messages.at(-1);
  switch (event.type) {
    case 'agents':
      chat.agents = event.agents;
      choose(chat.agent, chat.model, chat.effort);
      if (cliErrors.has(workspaceIssue?.code)) workspaceIssue = null;
      publish();
      save();
      break;
    case 'start':
      chat.running = true;
      publish();
      break;
    case 'session':
      chat.session = event.id;
      save();
      break;
    case 'delta':
      if (last?.role === 'assistant' && !last.closed) { last.text += event.text; patch(last); }
      else push({role: 'assistant', text: event.text});
      break;
    case 'text':
      push({role: 'assistant', text: event.text, closed: true});
      break;
    case 'notice':
      push({role: 'notice', text: event.text});
      break;
    case 'tool':
      if (last?.role === 'assistant') last.closed = true;
      push({role: 'tool', id: event.id, name: event.name, input: event.input, state: 'running'});
      break;
    case 'tool_result': {
      const tool = chat.messages.findLast(m => m.role === 'tool' && m.id === event.id);
      if (tool) {
        tool.state = event.ok ? 'ok' : 'error';
        tool.result = event.text;
        if (event.input) tool.input = event.input;
        if (event.exitCode != null) tool.exitCode = event.exitCode;
        patch(tool);
        save();
      }
      break;
    }
    case 'done':
      if (event.session) chat.session = event.session;
      push({role: 'meta', model: chat.model, effort: chat.effort, ms: event.ms, cost: event.cost});
      break;
    case 'error':
      if (chat.workspaceId && directoryErrors.has(event.code)) workspaceError = issue(event.code, event.message);
      if (chat.workspaceId && cliErrors.has(event.code)) workspaceIssue = issue(event.code, event.message);
      push(event.message === 'Stopped.' ? {role: 'notice', text: 'Đã dừng.'} : {role: 'error', text: event.message});
      publish();
      break;
    case 'end':
      finishTurn();
      break;
  }
}

function nativeWorkspace(op, action, path) {
  if (!host.connected() || !workspaceSupported) return Promise.resolve({status: 'error', error: disconnected()});
  op.requestId = crypto.randomUUID();
  return new Promise(resolve => {
    op.resolve = resolve;
    if (!host.post({type: 'workspace', action, path, requestId: op.requestId})) {
      op.resolve = null;
      resolve({status: 'error', error: disconnected()});
    }
  });
}

export function workspaceResult(packet) {
  const op = operation;
  if (!op?.requestId || op.requestId !== packet.requestId) return;
  op.requestId = null;
  const resolve = op.resolve;
  op.resolve = null;
  resolve(packet);
}

function begin(phase, port, perform) {
  if (operation) return;
  const op = {phase, port};
  operation = op;
  workspaceIssue = null;
  publish();
  return perform(op).catch(error => {
    workspaceIssue = storageIssue(error);
  }).finally(() => {
    if (operation === op) operation = null;
    revalidate();
    publish();
  });
}

async function commit(op, build) {
  op.writing = true;
  try {
    await queueWrite(async () => {
      const previous = chat;
      const {nextChat = chat, nextWorkspaces = workspaces, clearError = false} = build();
      await storage.set({workspaces: nextWorkspaces, chat: persisted(nextChat)});
      workspaces = nextWorkspaces;
      chat = nextChat;
      if (clearError) workspaceError = null;
      if (previous.id !== chat.id) {
        if (activeTurn?.chatId === previous.id) activeTurn = null;
        host.chatChanged?.(chat.id);
        await Promise.resolve(host.end(previous.id)).catch(() => {});
      }
      publish();
    });
  } finally {
    op.writing = false;
  }
}

function confirm(op, workspaceId, action) {
  if (!panels.has(op.port) || op.cancelled) return Promise.resolve(false);
  op.phase = 'confirm';
  op.token = crypto.randomUUID();
  return new Promise(resolve => {
    op.resolve = resolve;
    op.port.postMessage({type: 'workspace_confirmation', token: op.token, workspaceId, action});
    publish();
  });
}

async function switchChat(op, id, nextWorkspaces = workspaces) {
  op.phase = 'switch';
  publish();
  await commit(op, () => {
    const nextChat = fresh(chat, id);
    choose(nextChat.agent, nextChat.model, nextChat.effort, nextChat);
    return {nextChat, nextWorkspaces, clearError: id !== chat.workspaceId};
  });
}

async function pick(op) {
  const result = await nativeWorkspace(op, 'pick');
  if (operation !== op || result.status === 'cancelled') return;
  if (result.status !== 'selected') { workspaceIssue = result.error; return; }
  const {path, identity} = result.directory;
  const existing = workspaces.find(w => w.identity === identity);
  const name = /^[a-z]:[\\/]$/i.test(path) ? path : path.split(/[\\/]/).filter(Boolean).at(-1) || path;
  const item = {id: existing?.id ?? crypto.randomUUID(), name, path, identity};
  const next = existing ? workspaces.map(w => w.id === existing.id ? item : w) : [...workspaces, item];
  if (item.id === chat.workspaceId) {
    await commit(op, () => ({nextWorkspaces: next, clearError: true}));
  } else if (chat.messages.length === 0 && panels.has(op.port)) {
    await switchChat(op, item.id, next);
  } else {
    await commit(op, () => ({nextWorkspaces: next}));
    if (await confirm(op, item.id, 'switch')) await switchChat(op, item.id);
  }
}

async function validate(op, item, switchTo = false) {
  const result = await nativeWorkspace(op, 'validate', item.path);
  if (operation !== op) return;
  const problem = result.status !== 'selected' ? result.error || issue('workspace_error', 'Không thể xác thực thư mục.')
    : result.directory.identity !== item.identity ? changed() : null;
  if (item.id === chat.workspaceId) workspaceError = problem;
  if (problem) { workspaceIssue = problem; return; }
  if (switchTo && item.id !== chat.workspaceId && panels.has(op.port)
      && (!chat.messages.length || await confirm(op, item.id, 'switch'))) {
    await switchChat(op, item.id);
  }
}

function revalidate() {
  if (!needsValidation || operation || !chat) return;
  needsValidation = false;
  const item = selected();
  if (item) begin('validate', null, op => validate(op, item));
  else if (chat.workspaceId) workspaceError = issue('not_found', 'Workspace đã chọn không có trong danh sách.');
}

function runCommand(name, args, port) {
  const agent = chat.agents.find(a => a.name === chat.agent);
  const notice = text => push({role: 'notice', text});
  const error = text => push({role: 'error', text});
  if (name === 'model') {
    const models = agent?.models ?? [];
    if (!models.some(model => model.id === args)) {
      return error(models.length ? 'Dùng /model với một model trong menu.' : 'Chưa có danh sách model.');
    }
    choose(chat.agent, args, chat.model === args ? chat.effort : null);
    notice('Model · ' + chat.model);
  } else if (name === 'effort' && chat.agent === 'claude') {
    const model = agent?.models.find(m => m.id === chat.model);
    if (!model || (args !== 'default' && !model.efforts.includes(args))) {
      return error('Dùng /effort với một mức suy luận trong menu.');
    }
    choose(chat.agent, chat.model, args === 'default' ? null : args);
    notice('Mức suy luận · ' + (chat.effort ?? 'Mặc định'));
  } else if (!args && (name === 'new' && chat.agent === 'codex' || name === 'clear' && chat.agent === 'claude')) {
    return begin('switch', port, op => switchChat(op, chat.workspaceId));
  } else if (!args && name === 'status' && chat.agent === 'codex') {
    return notice(['Codex', chat.model, chat.effort ?? 'Mức suy luận mặc định',
      selected()?.path ?? 'Trình duyệt', chat.session ? 'Đang dùng phiên hiện tại' : 'Chưa có phiên'].join(' · '));
  } else {
    return error('Lệnh này chưa dùng được với agent hiện tại. Gõ / để xem các lệnh khả dụng.');
  }
  publish();
}

async function sendTurn(request, port) {
  const text = String(request.text || '').trim();
  if (!text || chat.running || operation) return;
  if (!host.connected()) {
    push({role: 'error', text: 'Chưa kết nối. Bấm “Kết nối” rồi gửi lại.'});
    return;
  }
  const slash = text.match(/^\/([a-z][a-z0-9-]*)(?=\s|$)\s*([\s\S]*)$/i);
  if (text === '/') {
    push({role: 'notice', text: 'Gõ / rồi chọn một lệnh trong menu.'});
    return;
  }
  const agent = chat.agents.find(a => a.name === chat.agent);
  const compact = slash?.[1].toLowerCase() === 'compact' && chat.agent === 'claude' &&
    agent?.available && agent.commands?.includes('compact') && !slash[2];
  if (slash && !compact) return runCommand(slash[1].toLowerCase(), slash[2], port);
  if (compact && !chat.session) {
    push({role: 'error', text: 'Cần có phiên Claude để dùng /compact.'});
    return;
  }
  const item = selected();
  if (chat.workspaceId) {
    if (!item || !workspaceSupported || workspaceError || !workspaceAgents.includes(chat.agent)
        || !agent?.available || !agent.models.length
        || cliErrors.has(workspaceIssue?.code) || !Number.isInteger(request.windowId) || request.windowId < 0) return;
  }
  const turn = {id: crypto.randomUUID(), chatId: chat.id, tagged: workspaceSupported, posted: false};
  activeTurn = turn;
  chat.running = true;
  const capture = !compact && host.target?.(turn.chatId, request.windowId);
  push({role: 'user', text});
  publish();
  const target = capture && await capture;
  if (activeTurn !== turn) return;
  let context = '';
  try {
    const result = compact ? '' :
      await (capture ? host.context(turn.chatId, target, turn.id) : host.context(turn.chatId, request.windowId));
    if (typeof result === 'string') context = result;
    else if (result && activeTurn === turn) {
      context = result.context;
      chat.turnTarget = result.target;
    }
  } catch {
    if (activeTurn === turn) chat.turnTarget = target ?? null;
  }
  if (activeTurn !== turn) return;
  publish();
  const packet = {type: 'chat', action: 'send', chat: turn.chatId, text, context,
    agent: chat.agent, model: chat.model, effort: chat.effort, session: chat.session};
  if (compact) packet.command = 'compact';
  if (turn.tagged) packet.turnId = turn.id;
  if (item) packet.workspace = {path: item.path, identity: item.identity};
  turn.posted = host.post(packet);
  if (!turn.posted) finishTurn({role: 'error', text: disconnected().message});
}

function stopTurn() {
  if (!activeTurn) return;
  const packet = {type: 'chat', action: 'stop', chat: activeTurn.chatId};
  if (activeTurn.tagged) packet.turnId = activeTurn.id;
  if (!activeTurn.posted) finishTurn({role: 'notice', text: 'Đã dừng.'});
  else if (!host.post(packet)) finishTurn({role: 'error', text: disconnected().message});
}

async function act(request, port) {
  if (!request || !panels.has(port)) return;
  if (!stateReady) {
    const ready = await load();
    if (ready) refreshHost();
    publish();
    if (!ready || !panels.has(port)) return;
  }
  switch (request.action) {
    case 'state.retry': return;
    case 'target.watch': return host.watch?.(port, chat.id, request.windowId);
    case 'send': return sendTurn(request, port);
    case 'stop': return stopTurn();
    case 'connect':
      if (host.connected()) return chatStatus(true, {workspace: workspaceSupported ? 1 : 0, workspaceAgents});
      return host.connect();
    case 'workspace.confirm': {
      if (operation?.phase !== 'confirm' || operation.port !== port || operation.token !== request.token) return;
      operation.resolve?.(request.accept === true);
      operation.resolve = null;
      return;
    }
  }
  if (operation) return;
  if (request.action === 'new') {
    if (chat.running && chat.workspaceId) return;
    stopTurn();
    return begin('switch', port, op => switchChat(op, chat.workspaceId));
  }
  if (chat.running) return;
  if (request.action === 'settings') {
    const previous = chat.agent;
    choose(request.agent, request.model, request.effort);
    if (previous !== chat.agent && cliErrors.has(workspaceIssue?.code)) workspaceIssue = null;
    publish();
    save();
  } else if (request.action === 'workspace.pick' && workspaceSupported) {
    return begin('pick', port, pick);
  } else if (request.action === 'workspace.select') {
    const item = workspaces.find(w => w.id === request.id);
    if (item && workspaceSupported) return begin('validate', port, op => validate(op, item, true));
    if (request.id === null && chat.workspaceId) return begin('switch', port, async op => {
      if (!chat.messages.length || await confirm(op, null, 'switch')) await switchChat(op, null);
    });
  } else if (request.action === 'workspace.remove') {
    if (!workspaces.some(w => w.id === request.id)) return;
    return begin('switch', port, async op => {
      const next = workspaces.filter(w => w.id !== request.id);
      if (chat.workspaceId !== request.id) await commit(op, () => ({nextWorkspaces: next}));
      else if (!chat.messages.length || await confirm(op, null, 'remove')) await switchChat(op, null, next);
    });
  }
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'chat' || port.sender?.id !== chrome.runtime.id || port.sender?.url !== chrome.runtime.getURL('panel.html')) return;
  panels.add(port);
  port.onDisconnect.addListener(() => {
    panels.delete(port);
    host.unwatch?.(port);
    if (operation?.phase === 'confirm' && operation.port === port) operation.resolve?.(false);
  });
  port.onMessage.addListener(request => act(request, port).catch(e => push({role: 'error', text: e.message})));
  load().then(ready => {
    if (ready) refreshHost();
    publish();
  });
});
