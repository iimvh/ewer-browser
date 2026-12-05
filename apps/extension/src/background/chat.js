// Chat state lives in the service worker so a turn keeps running while the side panel is
// closed. The native host runs the agent CLI and streams events back as `chat_event`.
const panels = new Set();
const storage = chrome.storage.local;
let chat = null;
let host = {post: () => false, connected: () => false, connect: () => {}};
let saving = null;
let loading, stateReady = false, writes = Promise.resolve();
let workspaces = [], operation = null, activeTurn = null;
let workspaceSupported = false, workspacePath = false, workspaceError = null, workspaceIssue = null;
let workspaceAgents = [];
let needsValidation = false, needsAgentList = false;
let history = [];
let librarySupported = false, library = null, listing = null;
let mcpEnabled = {}, consentSaved = Promise.resolve();
// What the host was last asked to start ahead of a message.
let prepared = null;
const libraryRequests = new Map(), latestToggles = new Map();
const historyLimit = 50, historyBytes = 4 * 1024 * 1024;
// The host accepts this many servers with one message.
const mcpLimit = 16;
const builtInCommands = new Set(['model', 'effort', 'new', 'clear', 'status', 'compact']);
// Cursor runs its own commands and skills from the message. The panel handles these instead.
const cursorCommands = new Set(['model', 'effort', 'new', 'clear', 'resume', 'mcp']);
// These exist only in Cursor's terminal; sent as text they would just reach the model.
const cursorTerminal = new Set(['compact', 'compress', 'summarize', 'plan', 'ask', 'vim', 'config', 'copy',
  'rewind', 'fork', 'login', 'logout', 'quit', 'exit', 'status']);
const unknownCommand = 'This command is unavailable for the current agent. Type / to see available commands.';
const directoryErrors = new Set(['not_found', 'not_directory', 'access_denied', 'unavailable', 'workspace_error', 'identity_changed']);
const contextFullNotice = "This conversation no longer fits the model's context window. Your next message starts a new session. The agent will not remember this conversation.";
const cliErrors = new Set(['codex_missing', 'codex_not_ready', 'codex_incompatible',
  'claude_missing', 'claude_not_ready', 'claude_incompatible',
  'cursor_missing', 'cursor_not_ready', 'cursor_incompatible']);
const issue = (code, message) => ({code, message});
const disconnected = () => issue('disconnected', 'Disconnected from Zic.');
const changed = () => issue('identity_changed', 'The folder has changed. Select the workspace again.');
const missingWorkspace = () => issue('not_found', 'The selected workspace is unavailable.');
const selected = () => workspaces.find(w => w.id === chat.workspaceId &&
  (!chat.workspace || w.identity === chat.workspace.identity));
const savedWorkspace = () => selected() ?? chat.workspace ?? null;
const workspaceRef = item => item ? {path: item.path, identity: item.identity} : null;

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
    try { data = await storage.get(['chat', 'workspaces', 'history', 'mcpEnabled']); }
    catch (e) {
      workspaceIssue = storageIssue(e);
      chat ??= fresh();
      return false;
    }
    workspaces = Array.isArray(data.workspaces) ? data.workspaces : [];
    history = Array.isArray(data.history) ? data.history : [];
    mcpEnabled = data.mcpEnabled ?? {};
    const saved = data.chat;
    chat = saved ? {...saved, workspaceId: saved.workspaceId ?? null, effort: saved.effort ?? null,
      agents: [], running: false, turnTarget: null} : fresh();
    if (chat.workspaceId && !selected()) workspaceError = missingWorkspace();
    // A chat saved before history existed has no time of its own.
    if (titleOf(chat) != null) chat.updatedAt ??= Date.now();
    finishSteps(false);
    if (workspaceIssue?.code === 'storage') workspaceIssue = null;
    stateReady = true;
    return true;
  })().finally(() => { loading = null; });
}

// Keep the chosen agent, model and thinking level to ones the host offers. The host checks
// them again, so this only keeps the panel honest. Null effort means the CLI's default.
function choose(agentName, model, effort, current = chat) {
  const offered = current.agents.filter(a => current.workspaceId ? workspaceAgents.includes(a.name) : !a.workspaceOnly);
  const agent = offered.find(a => a.name === agentName) || offered.find(a => a.name === current.agent) || offered[0];
  if (!agent) return;
  // Another CLI cannot resume this CLI's conversation.
  if (agent.name !== current.agent) current.session = null;
  current.agent = agent.name;
  const found = agent.models.find(m => m.id === model) || agent.models.find(m => m.id === current.model) || agent.models[0];
  current.model = found?.id || current.model;
  current.effort = found?.efforts.includes(effort) ? effort : null;
}

const storageIssue = error => issue('storage', 'Could not save state. ' + error.message);
const titleOf = current => current.title ?? current.messages.find(m => m.role === 'user')?.text
  .replace(/\s+/g, ' ').trim().slice(0, 80).toWellFormed();
const historyKey = id => 'history:' + id;
const persisted = (current, workspace = savedWorkspace()) => ({
  ...current, workspace, title: titleOf(current), messages: current.messages.slice(-300)
});

function historyEntry(current, workspace) {
  const title = titleOf(current);
  if (title == null) return null;
  const {id, agent, model, workspaceId} = current;
  return {id, title, agent, model, workspaceId, workspaceName: workspace?.name ?? null,
    updatedAt: current.updatedAt ?? 0};
}

// A chat too large to archive could never be replaced, so its oldest messages are dropped.
function archiveBody(current, workspace) {
  const body = {...persisted(current, workspace), agents: [], running: false, turnTarget: null,
    updatedAt: current.updatedAt || Date.now()};
  body.messages = body.messages.map(m => m.state === 'running' ? {...m, state: 'error'}
    : m.state === 'pending' ? {...m, state: 'closed'} : m);
  const size = () => new TextEncoder().encode(JSON.stringify(body)).length;
  let bytes = size();
  while (bytes > historyBytes && body.messages.length) {
    body.messages = body.messages.slice(Math.ceil(body.messages.length / 4));
    bytes = size();
  }
  return {body, bytes};
}

function historyState() {
  const current = historyEntry(chat, savedWorkspace());
  const entries = history.filter(h => h.id !== chat.id).map(({bytes, ...entry}) => ({...entry, current: false}));
  if (current) entries.unshift({...current, current: true});
  return entries.sort((a, b) => b.updatedAt - a.updatedAt);
}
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
// Cursor takes seconds to start, so the host starts it while the user is still typing.
function prepare() {
  if (!chat || !panels.size || !host.connected() || !workspaceSupported || chat.running || operation || needsValidation
      || workspaceError || !chat.workspaceId || !workspaceAgents.includes('cursor') || chat.agent !== 'cursor') return;
  const item = selected(), agent = chat.agents.find(a => a.name === 'cursor');
  if (!item || !agent?.available || !agent.models.some(m => m.id === chat.model)) return;
  const {model, effort, session} = chat;
  const packet = {type: 'chat', action: 'prepare', chat: chat.id, agent: 'cursor', model, effort, session,
    workspace: workspaceRef(item)};
  const key = JSON.stringify(packet);
  if (key === prepared) return;
  prepared = key;
  host.post(packet);
}

const publish = () => {
  prepare();
  if (chat) broadcast({type: 'state', chat, connected: host.connected(), workspaces,
    stateReady, workspaceSupported, workspaceAgents, workspacePath, workspaceError, workspaceIssue,
    workspacePending: operation?.phase ?? null,
    history: historyState(), librarySupported, library});
};
function push(message) {
  chat.messages.push(message);
  if (message.role === 'user') chat.title = titleOf(chat);
  if (chat.title != null) chat.updatedAt = Date.now();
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

// A turn that ended leaves no step running and no question waiting.
function finishSteps(notify = true) {
  for (const m of chat.messages) {
    const ended = m.role === 'tool' && m.state === 'running' ? 'error'
      : m.role === 'question' && m.state === 'pending' ? 'closed' : null;
    if (!ended) continue;
    m.state = ended;
    if (notify) patch(m);
  }
}

function finishTurn(message) {
  if (message) push(message);
  activeTurn = null;
  chat.running = false;
  chat.turnTarget = null;
  // A stopped or failed turn closes the host's agent, so it is started again.
  prepared = null;
  finishSteps();
  publish();
  save();
}

export function chatStatus(connected, capabilities = {}, detail = '') {
  workspaceSupported = connected && capabilities.workspace === 1;
  librarySupported = connected && capabilities.library === 1;
  workspacePath = workspaceSupported && capabilities.workspacePath === 1;
  invalidateLibrary(!connected);
  workspaceAgents = workspaceSupported
    ? (Array.isArray(capabilities.workspaceAgents) ? capabilities.workspaceAgents : ['codex']) : [];
  needsValidation = workspaceSupported;
  needsAgentList = connected;
  prepared = null;
  if (!connected && chat) {
    if (operation) {
      operation.cancelled = true;
      if (!operation.writing) {
        operation.resolve?.(operation.phase === 'confirm' ? false : {status: 'error', error: disconnected()});
        operation = null;
      }
    }
    workspaceIssue = issue('disconnected', detail || disconnected().message);
    if (activeTurn) finishTurn({role: 'error', text: 'The turn stopped because Zic disconnected.'});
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
    case 'agents': {
      const previous = chat.agent;
      chat.agents = event.agents;
      choose(chat.agent, chat.model, chat.effort);
      if (previous !== chat.agent) invalidateLibrary();
      if (cliErrors.has(workspaceIssue?.code)) workspaceIssue = null;
      publish();
      save();
      break;
    }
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
      // A skipped server means the listed library no longer matches the disk.
      if (event.code === 'mcp_skipped') {
        invalidateLibrary();
        publish();
      }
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
    case 'question': {
      if (last?.role === 'assistant') last.closed = true;
      const {id, kind, title, questions, plan} = event;
      push({role: 'question', id, kind, title, questions, plan, state: 'pending'});
      break;
    }
    case 'question_closed': {
      const question = pendingQuestion(event.id);
      if (!question) break;
      question.state = event.skipped ? 'skipped' : 'answered';
      patch(question);
      save();
      break;
    }
    case 'done':
      if (event.session) chat.session = event.session;
      push({role: 'meta', model: chat.model, effort: chat.effort, ms: event.ms, cost: event.cost, context: event.context});
      break;
    case 'error':
      if (chat.workspaceId && directoryErrors.has(event.code)) workspaceError = issue(event.code, event.message);
      if (chat.workspaceId && cliErrors.has(event.code)) workspaceIssue = issue(event.code, event.message);
      push(event.message === 'Stopped.' ? {role: 'notice', text: 'Stopped.'} : {role: 'error', text: event.message});
      if (event.code === 'context_full') {
        // Resuming a full session fails again.
        chat.session = null;
        push({role: 'notice', text: contextFullNotice});
      }
      publish();
      break;
    case 'end':
      finishTurn();
      break;
  }
}

const pendingQuestion = id => chat.messages.findLast(m => m.role === 'question' && m.id === id && m.state === 'pending');

// The user's choice goes to the agent that is waiting for it.
function answerQuestion({id, answers, skip}) {
  const question = activeTurn && pendingQuestion(id);
  if (!question) return;
  const chosen = (Array.isArray(answers) ? answers : [])
    .map(a => ({question: String(a.question), options: (a.options ?? []).map(String)}))
    .filter(a => a.options.length);
  if (!skip && question.kind !== 'plan' && !chosen.length) return;
  const packet = {type: 'chat', action: 'answer', chat: activeTurn.chatId, id, answers: chosen, skip: skip === true};
  if (activeTurn.tagged) packet.turnId = activeTurn.id;
  if (!host.post(packet)) return;
  question.state = skip ? 'skipped' : 'answered';
  question.answers = chosen;
  patch(question);
  publish();
  save();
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
      const previousWorkspace = savedWorkspace();
      const {nextChat = chat, nextWorkspaces = workspaces, clearError = false, restore = false, deleteId} = await build();
      const replacing = previous.id !== nextChat.id;
      const workspace = nextWorkspaces.find(w => w.id === nextChat.workspaceId &&
        (!nextChat.workspace || w.identity === nextChat.workspace.identity)) ?? nextChat.workspace ?? null;
      const values = {workspaces: nextWorkspaces, chat: persisted(nextChat, workspace)};
      if (replacing || deleteId) {
        const dropped = new Set([deleteId, replacing ? nextChat.id : null].filter(Boolean));
        let entries = history.filter(h => !dropped.has(h.id) && h.id !== previous.id);
        const entry = replacing && deleteId !== previous.id && historyEntry(previous, previousWorkspace);
        if (entry) {
          const {body, bytes} = archiveBody(previous, previousWorkspace);
          values[historyKey(previous.id)] = body;
          // The chat being archived always stays, even when it is the oldest, as a reopened
          // one can be. The newest of the others fill the room that is left.
          entries.sort((a, b) => b.updatedAt - a.updatedAt);
          let total = bytes;
          let keep = 0;
          for (const archived of entries) {
            total += archived.bytes;
            if (keep === historyLimit - 1 || total > historyBytes) break;
            keep++;
          }
          for (const evicted of entries.slice(keep)) dropped.add(evicted.id);
          entries = [...entries.slice(0, keep), {...entry, bytes, updatedAt: body.updatedAt}]
            .sort((a, b) => b.updatedAt - a.updatedAt);
        }
        values.history = entries;
        // Update the current chat and index together before removing unreferenced bodies.
        await storage.set(values);
        history = entries;
        if (dropped.size) await storage.remove([...dropped].map(historyKey)).catch(error => {
          workspaceIssue = storageIssue(error);
        });
      } else await storage.set(values);
      workspaces = nextWorkspaces;
      chat = nextChat;
      if (chat.workspaceId) chat.workspace = workspace;
      if (restore) {
        workspaceError = chat.workspaceId && !selected() ? missingWorkspace() : null;
        needsValidation = workspaceSupported;
      } else if (clearError) workspaceError = null;
      if (previous.agent !== chat.agent || previous.workspaceId !== chat.workspaceId ||
          previousWorkspace?.path !== workspace?.path || previousWorkspace?.identity !== workspace?.identity) invalidateLibrary();
      if (replacing) {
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

function openHistory(id, port) {
  if (id === chat.id || !history.some(h => h.id === id)) return;
  return begin('switch', port, async op => {
    let missing = false;
    await commit(op, async () => {
      const key = historyKey(id);
      const { [key]: saved } = await storage.get(key);
      if (!saved) {
        missing = true;
        return {deleteId: id};
      }
      const found = saved.workspace && (
        workspaces.find(w => w.id === saved.workspace.id && w.identity === saved.workspace.identity) ??
        workspaces.find(w => w.identity === saved.workspace.identity));
      const nextChat = {...saved, workspace: found ?? saved.workspace, workspaceId: found?.id ?? saved.workspaceId,
        agents: chat.agents, running: false, turnTarget: null};
      // A CLI session belongs to the folder path it started in, which a rename changes.
      if (found && found.path !== saved.workspace.path) nextChat.session = null;
      // Keep the saved settings, replacing only a model or effort the CLI no longer offers.
      if (chat.agents.find(a => a.name === nextChat.agent)?.models.length &&
          (!nextChat.workspaceId || workspaceAgents.includes(nextChat.agent))) {
        choose(nextChat.agent, nextChat.model, nextChat.effort, nextChat);
      }
      return {nextChat, restore: true};
    });
    if (missing) workspaceIssue = issue('history',
      'Could not open this chat. Its saved messages are missing, so it was removed from History.');
  });
}

function deleteHistory(id, port) {
  if (id !== chat.id && !history.some(h => h.id === id)) return;
  return begin('switch', port, op => commit(op, () => ({
    nextChat: id === chat.id ? {...fresh(chat), workspace: savedWorkspace()} : chat, deleteId: id
  })));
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
    if (id === chat.workspaceId) nextChat.workspace = savedWorkspace();
    choose(nextChat.agent, nextChat.model, nextChat.effort, nextChat);
    return {nextChat, nextWorkspaces, clearError: id !== chat.workspaceId};
  });
}

// A folder from the system dialog, or from a path the user typed.
async function pick(op, path) {
  const result = await nativeWorkspace(op, path == null ? 'pick' : 'validate', path);
  if (operation !== op || result.status === 'cancelled') return;
  if (result.status !== 'selected') { workspaceIssue = result.error; return; }
  await adopt(op, result.directory);
}

async function adopt(op, {path, identity}) {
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
  const problem = result.status !== 'selected' ? result.error || issue('workspace_error', 'Could not validate the folder.')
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
  else if (chat.workspaceId) workspaceError = missingWorkspace();
}

const queuedProbes = new Set();
const runningProbes = new Set();
const probeState = (state, message = '', tools = []) => ({state, tools, message});
const consentKey = (id, current = chat.agent, workspace = savedWorkspace()) =>
  current + '|' + (id.startsWith('workspace:') ? workspace?.identity ?? '' : '') + '|' + id;

function invalidateLibrary(disconnect = false) {
  library = null;
  listing = null;
  queuedProbes.clear();
  for (const request of libraryRequests.values()) {
    if (disconnect || request.action === 'list') request.finish();
  }
}

function nativeLibrary(action, fields, matches) {
  const requestId = crypto.randomUUID();
  // Cursor starts its servers to report their states, so its requests take longer.
  const limit = fields.agent === 'cursor' ? 100_000 : action === 'list' ? 20_000 : 45_000;
  const late = {list: 'Loading the library timed out.', probe: 'The server check timed out.',
    toggle: 'Cursor did not answer in time. Rescan to see the current state.'}[action];
  return new Promise(resolve => {
    const finish = packet => {
      clearTimeout(timer);
      libraryRequests.delete(requestId);
      resolve(packet);
    };
    const timer = setTimeout(() => finish({status: 'error', error: {message: late}}), limit);
    libraryRequests.set(requestId, {action, matches, finish});
    if (!host.post({type: 'library', action, requestId, ...fields})) {
      finish({status: 'error', error: disconnected()});
    }
  });
}

export function libraryResult(packet) {
  const request = libraryRequests.get(packet.requestId);
  if (request && (packet.status === 'error' || packet.status === 'ok' && request.matches(packet))) request.finish(packet);
}

function refreshLibrary() {
  if (!librarySupported || !host.connected()) return;
  if (listing) return listing;
  queuedProbes.clear();
  // A folder that is no longer saved is not read.
  const item = selected(), missing = Boolean(chat.workspaceId && !item);
  const current = {status: 'loading', agent: chat.agent, workspaceId: chat.workspaceId, error: null,
    workspaceStatus: missing ? {status: 'error', error: missingWorkspace()} : {status: item ? 'ok' : 'none'},
    sources: {mcp: {workspace: null, global: ''}, skills: {workspace: null, global: ''}},
    problems: [], mcp: [], skills: [], mcpNotice: null};
  const fields = {agent: chat.agent, workspace: workspaceRef(item)};
  library = current;
  publish();
  listing = nativeLibrary('list', fields, packet => packet.library?.agent === fields.agent).then(packet => {
    if (library !== current) return;
    listing = null;
    if (packet?.status !== 'ok') {
      current.status = 'error';
      current.error = packet?.error?.message ?? 'Could not load the library.';
      publish();
      return;
    }
    const {workspace, sources, problems, mcp, skills} = packet.library;
    Object.assign(current, {status: 'ready', workspaceStatus: missing ? current.workspaceStatus : workspace,
      sources, problems, skills, mcp: mcp.map(listedServer)});
    if (current.agent !== 'cursor') {
      dropRemoved();
      for (const server of current.mcp) {
        applyConsent(server);
        if (server.enabled) queueProbe(server);
      }
    }
    publish();
  });
  return listing;
}

// Cursor sends each server's own state; the others are on by the consent saved here.
function listedServer({id, scope, name, transport, summary, detail, fingerprint, supported, reason, source, state, enabled}) {
  const server = {id, scope, name, transport, summary, detail, fingerprint, supported, reason, source, probe: null};
  if (state) Object.assign(server, {state, enabled, pending: false});
  return server;
}

// Ask Cursor to turn its server on or off. It keeps the choice for this folder.
function toggleCursor(server, fingerprint, enabled) {
  // Turning a server on needs the supported definition the panel showed.
  if (enabled && !(server.supported && fingerprint === server.fingerprint)) return;
  const current = library, item = selected();
  if (!item || server.pending) return;
  server.pending = true;
  current.mcpNotice = null;
  publish();
  const fields = {agent: 'cursor', workspace: workspaceRef(item), id: server.id, fingerprint: server.fingerprint, enabled};
  const request = nativeLibrary('toggle', fields, packet => packet.library?.agent === 'cursor').then(packet => {
    if (library !== current) return;
    server.pending = false;
    // A switch that is still waiting keeps its own entry.
    if (packet?.status === 'ok') current.mcp = packet.library.mcp.map(listedServer)
      .map(next => current.mcp.find(s => s.id === next.id && s.pending) ?? next);
    else current.mcpNotice = packet?.error?.message ?? 'Could not change the server.';
    // The host closed Cursor so that it reads the change.
    prepared = null;
    publish();
  });
  // A message sent right after the click waits until Cursor has recorded it.
  return consentSaved = Promise.all([consentSaved, request]);
}

function applyConsent(server) {
  const fingerprint = mcpEnabled[consentKey(server.id)];
  server.changed = fingerprint != null && fingerprint !== server.fingerprint;
  server.enabled = server.supported && fingerprint === server.fingerprint &&
    (server.scope === 'global' || Boolean(selected()) && library.workspaceStatus.status === 'ok');
}

// Consent for a server that a complete list no longer has is dropped. Claude's global file
// also holds workspace servers, so a problem there leaves both scopes incomplete.
function dropRemoved() {
  const failed = scope => library.problems.some(p => p.kind === 'mcp' && p.scope === scope);
  const complete = {global: !failed('global'),
    workspace: library.workspaceStatus.status === 'ok' && !failed('global') && !failed('workspace')};
  for (const {id} of storedRefs(selected())) {
    if (complete[id.split(':')[0]] && !library.mcp.some(s => s.id === id)) toggleMcp({id, enabled: false});
  }
}

function queueProbe(server) {
  if (!server.enabled || server.probe?.state === 'checking') return;
  server.probe = probeState('checking');
  queuedProbes.add(server);
  drainProbes();
}

function drainProbes() {
  for (const server of queuedProbes) {
    if (runningProbes.size >= 4) break;
    const current = library;
    const {id, fingerprint} = server;
    const fields = {agent: current.agent, workspace: workspaceRef(selected()), id, fingerprint};
    const key = consentKey(id);
    if (runningProbes.has(key)) continue;
    queuedProbes.delete(server);
    const checking = server.probe;
    runningProbes.add(key);
    nativeLibrary('probe', fields, packet => packet.probe?.id === id && packet.probe?.fingerprint === fingerprint).then(packet => {
      runningProbes.delete(key);
      if (library === current && server.enabled && server.probe === checking) {
        const result = packet?.probe;
        server.probe = result ? probeState(result.state, result.message, result.tools)
          : probeState('failed', packet?.error?.message ?? 'Could not check the server.');
        if (packet?.error?.code === 'changed') {
          invalidateLibrary();
        }
        publish();
      }
      drainProbes();
    });
  }
}

function setConsent(key, fingerprint) {
  if (fingerprint) mcpEnabled[key] = fingerprint;
  else delete mcpEnabled[key];
  if (library) library.mcpNotice = null;
  const server = library?.status === 'ready' && library.mcp.find(s => consentKey(s.id) === key);
  if (!server) return;
  applyConsent(server);
  if (server.enabled) queueProbe(server);
  else {
    queuedProbes.delete(server);
    server.probe = null;
  }
  publish();
}

function toggleMcp({id, fingerprint, enabled}) {
  if (typeof id !== 'string' || typeof enabled !== 'boolean') return;
  const server = library?.status === 'ready' && library.mcp.find(s => s.id === id);
  if (chat.agent === 'cursor') {
    return server && library.agent === 'cursor' ? toggleCursor(server, fingerprint, enabled) : undefined;
  }
  if (enabled && !(server && server.supported && fingerprint === server.fingerprint &&
      (server.scope === 'global' || selected() && library.workspaceStatus.status === 'ok'))) return;
  const key = consentKey(id), click = {};
  latestToggles.set(key, click);
  // Removal applies at once and stays applied even if it cannot be saved. Turning on waits
  // for the save, and an older click never undoes a newer one.
  if (!enabled) setConsent(key, null);
  return consentSaved = queueWrite(async () => {
    if (latestToggles.get(key) !== click) return;
    // Counted here, after every earlier click has been saved. A changed server keeps its place.
    if (enabled && mcpEnabled[key] == null && storedRefs(selected()).length >= mcpLimit) {
      if (library) library.mcpNotice = mcpLimit + ' MCP servers are already on, the most one message can use. Turn one off first.';
      publish();
      return;
    }
    const next = {...mcpEnabled};
    if (enabled) next[key] = fingerprint;
    else delete next[key];
    await storage.set({mcpEnabled: next});
    if (enabled && latestToggles.get(key) === click) setConsent(key, fingerprint);
  }).catch(error => {
    workspaceIssue = storageIssue(error);
    publish();
  });
}

// The consent saved for this agent: global servers and the folder's own. It is sent as saved,
// so the host reports a server that has changed or gone instead of it being left out silently.
function storedRefs(item) {
  const prefixes = [chat.agent + '||global:'];
  if (item) prefixes.push(chat.agent + '|' + item.identity + '|workspace:');
  return Object.entries(mcpEnabled).flatMap(([key, fingerprint]) => {
    const prefix = prefixes.find(p => key.startsWith(p));
    return prefix ? [{id: key.slice(prefix.lastIndexOf('|') + 1), fingerprint}] : [];
  });
}

function findSkill(name, item) {
  const matches = library.skills.filter(s => s.name === name);
  return (item && library.workspaceStatus.status === 'ok' && matches.find(s => s.scope === 'workspace'))
    || matches.find(s => s.scope === 'global');
}

function runCommand(name, args, port) {
  const agent = chat.agents.find(a => a.name === chat.agent);
  const notice = text => push({role: 'notice', text});
  const error = text => push({role: 'error', text});
  if (name === 'model') {
    const models = agent?.models ?? [];
    if (!models.some(model => model.id === args)) {
      return error(models.length ? 'Use /model with a model from the menu.' : 'No models are available.');
    }
    choose(chat.agent, args, chat.model === args ? chat.effort : null);
    notice('Model · ' + chat.model);
  } else if (name === 'effort' && (chat.agent === 'claude' || chat.agent === 'cursor')) {
    const model = agent?.models.find(m => m.id === chat.model);
    if (!model || (args !== 'default' && !model.efforts.includes(args))) {
      return error('Use /effort with a reasoning level from the menu.');
    }
    choose(chat.agent, chat.model, args === 'default' ? null : args);
    notice('Reasoning effort · ' + (chat.effort ?? 'Default'));
  } else if (!args && (name === 'new' && chat.agent !== 'claude' || name === 'clear' && chat.agent !== 'codex')) {
    return begin('switch', port, op => switchChat(op, chat.workspaceId));
  } else if (!args && name === 'status' && chat.agent === 'codex') {
    return notice(['Codex', chat.model, chat.effort ?? 'Default reasoning effort',
      selected()?.path ?? 'Browser', chat.session ? 'Using the current session' : 'No active session'].join(' · '));
  } else {
    return error(unknownCommand);
  }
  publish();
}

async function sendTurn(request, port) {
  const text = String(request.text || '').trim();
  if (!text || chat.running || operation) return;
  if (!host.connected()) {
    push({role: 'error', text: 'Disconnected. Click Connect and send again.'});
    return;
  }
  const slash = text.match(/^\/([A-Za-z0-9][A-Za-z0-9_.-]*)(?=\s|$)\s*([\s\S]*)$/);
  if (text === '/') {
    push({role: 'notice', text: 'Type / and choose a command from the menu.'});
    return;
  }
  const agent = chat.agents.find(a => a.name === chat.agent);
  const command = slash?.[1].toLowerCase();
  const cursor = chat.agent === 'cursor';
  const compact = command === 'compact' && chat.agent === 'claude' &&
    agent?.available && agent.commands?.includes('compact') && !slash[2];
  if ((cursor ? cursorCommands : builtInCommands).has(command) && !compact) return runCommand(command, slash[2], port);
  if (cursor && cursorTerminal.has(command) &&
      !(library?.status === 'ready' && library.skills.some(s => s.name === slash[1]))) {
    return push({role: 'error', text: '/' + command + ' works only in Cursor’s terminal.'});
  }
  // Cursor works only in a folder.
  if (agent?.workspaceOnly && !chat.workspaceId) return;
  if (compact && !chat.session) {
    push({role: 'error', text: 'A Claude session is required to use /compact.'});
    return;
  }
  const skillName = !compact && !cursor && slash?.[1];
  if (skillName && !librarySupported) return runCommand(command, slash[2], port);
  const item = selected();
  if (chat.workspaceId) {
    if (!item || !workspaceSupported || workspaceError || !workspaceAgents.includes(chat.agent)
        || !agent?.available || !agent.models.length
        || cliErrors.has(workspaceIssue?.code) || !Number.isInteger(request.windowId) || request.windowId < 0) return;
  }
  let skill = skillName && library?.status === 'ready' ? findSkill(skillName, item) : null;
  if (skillName && library?.status === 'ready' && !skill) return runCommand(command, slash[2], port);
  const turn = {id: crypto.randomUUID(), chatId: chat.id, tagged: workspaceSupported, posted: false};
  activeTurn = turn;
  chat.running = true;
  const capture = !compact && host.target?.(turn.chatId, request.windowId);
  push({role: 'user', text});
  publish();
  // The turn is already reserved while skills load, so Stop works and nothing else can be sent.
  if (skillName && !skill) {
    await refreshLibrary();
    if (activeTurn !== turn) return;
    skill = library?.status === 'ready' && findSkill(skillName, item);
    if (!skill) return finishTurn({role: 'error', text: library?.status === 'ready' ? unknownCommand
      : 'Could not load skills. ' + (library?.error ?? 'Send the message again.')});
  }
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
  // A switch clicked before this send must settle before the packet names any server.
  if (!compact) await consentSaved;
  if (activeTurn !== turn) return;
  publish();
  const refs = compact || cursor || !librarySupported ? [] : storedRefs(item);
  const mcp = refs.slice(0, mcpLimit);
  // Global servers turned on elsewhere can push a folder's saved choices past the limit.
  if (refs.length > mcpLimit) push({role: 'notice', text: 'A message can use ' + mcpLimit + ' MCP servers. ' +
    (refs.length - mcpLimit) + ' more that are on were left out.'});
  const packet = {type: 'chat', action: 'send', chat: turn.chatId, text, context,
    agent: chat.agent, model: chat.model, effort: chat.effort, session: chat.session};
  if (compact) packet.command = 'compact';
  if (mcp.length) packet.mcp = mcp;
  if (skill) packet.skill = {id: skill.id};
  if (turn.tagged) packet.turnId = turn.id;
  if (item) packet.workspace = {path: item.path, identity: item.identity};
  turn.posted = host.post(packet);
  if (!turn.posted) finishTurn({role: 'error', text: disconnected().message});
}

function stopTurn() {
  if (!activeTurn) return;
  const packet = {type: 'chat', action: 'stop', chat: activeTurn.chatId};
  if (activeTurn.tagged) packet.turnId = activeTurn.id;
  if (!activeTurn.posted) finishTurn({role: 'notice', text: 'Stopped.'});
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
    case 'answer': return answerQuestion(request);
    case 'connect':
      if (host.connected()) return chatStatus(true, {workspace: workspaceSupported ? 1 : 0, workspaceAgents,
        workspacePath: workspacePath ? 1 : 0, library: librarySupported ? 1 : 0});
      return host.connect();
    case 'library.refresh': return refreshLibrary();
    case 'mcp.retry': {
      const server = library?.status === 'ready' && library.mcp.find(s => s.id === request.id);
      if (server?.enabled) {
        queueProbe(server);
        publish();
      }
      return;
    }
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
  if (request.action === 'history.open') return openHistory(request.id, port);
  if (request.action === 'history.delete') return deleteHistory(request.id, port);
  if (request.action === 'mcp.toggle') return toggleMcp(request);
  if (request.action === 'settings') {
    const previous = chat.agent;
    choose(request.agent, request.model, request.effort);
    if (previous !== chat.agent) {
      invalidateLibrary();
      if (cliErrors.has(workspaceIssue?.code)) workspaceIssue = null;
    }
    publish();
    save();
  } else if (request.action === 'workspace.pick' && workspaceSupported) {
    return begin('pick', port, op => pick(op));
  } else if (request.action === 'workspace.enter' && workspacePath) {
    const path = String(request.path ?? '').trim();
    if (path) return begin('validate', port, op => pick(op, path));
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
  if (port.name !== 'chat' || port.sender?.id !== chrome.runtime.id || port.sender?.url !== chrome.runtime.getURL('panel/panel.html')) return;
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
