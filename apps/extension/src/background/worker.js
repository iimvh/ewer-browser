import { act, closeTab, release, forget } from './actions.js';
import { setupChat, chatEvent, chatStatus, workspaceResult, libraryResult, isActiveTurn, tabClosed } from './chat.js';

const HOST = 'dev.hackid.ewer_browser';
const colors = ['blue', 'purple', 'cyan', 'orange', 'green', 'pink'];
const sessions = new Map();
const owners = new Map();
const targetWatchers = new Map();
let targetChatId;
let sequence = 0;
let connection = null;
let status = 'Offline';
let detail = '';
let stopping = Promise.resolve();

const message = value => ({content: [{type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value)}]});
const errorResult = error => ({...message(error.message || String(error)), isError: true});

function state() {
  return {status, detail, sessions: [...sessions.values()].map(s => ({
    label: s.label, count: s.tabs.size, activity: s.activity, color: s.color
  }))};
}

function setStatus(value, description = '', capabilities = {}) {
  status = value;
  detail = description;
  chrome.action.setBadgeText({text: value === 'Connected' ? 'ON' : ''}).catch(() => {});
  chrome.action.setBadgeBackgroundColor({color: '#111111'}).catch(() => {});
  if (value !== 'Connecting') chatStatus(value === 'Connected', capabilities, description);
}

setupChat({
  target: resolveChatTarget,
  context: chatContext,
  watch: (port, chatId, windowId) => {
    if (!Number.isInteger(windowId) || windowId < 0) return;
    targetChatId = chatId;
    targetWatchers.set(port, {windowId});
    updateTargets(windowId);
  },
  unwatch: port => targetWatchers.delete(port),
  chatChanged: chatId => { targetChatId = chatId; updateTargets(); },
  end: endChat,
  connected: () => status === 'Connected',
  post: packet => {
    if (status !== 'Connected' || !connection) return false;
    try { connection.postMessage(packet); return true; } catch { return false; }
  },
  connect: async () => {
    await stopping;
    await chrome.storage.local.set({enabled: true});
    start();
  }
});

function start() {
  if (connection) return;
  const port = chrome.runtime.connectNative(HOST);
  connection = port;
  setStatus('Connecting');
  // The host reports why it cannot start before it exits. Chrome only says that it exited.
  let failure;
  port.onMessage.addListener(packet => {
    if (port !== connection) return;
    if (packet.type === 'error') { failure = packet.message; return; }
    if (packet.type === 'ready') { setStatus('Connected', '', packet.capabilities); return; }
    if (status !== 'Connected') return;
    if (packet.type === 'chat_event') { chatEvent(packet.chat, packet.event, packet.turnId); return; }
    if (packet.type === 'workspace_result') { workspaceResult(packet); return; }
    if (packet.type === 'library_result') { libraryResult(packet); return; }
    dispatch(packet).then(result => {
      // Truncated page text can end in half a surrogate pair, which is not valid UTF-8 for the host.
      for (const item of result.content || []) if (typeof item.text === 'string') item.text = item.text.toWellFormed();
      if (port === connection) port.postMessage({id: packet.id, result});
    }).catch(() => {});
  });
  port.onDisconnect.addListener(() => {
    const reason = chrome.runtime.lastError?.message;
    if (port === connection) shutdown(failure || reason || 'Host stopped.');
  });
}

function shutdown(reason = '') {
  const port = connection;
  connection = null;
  const cleanups = [...sessions.values()].map(endSession);
  stopping = Promise.allSettled([stopping, ...cleanups]);
  setStatus('Offline', reason);
  port?.disconnect();
  return stopping;
}

function newSession(id) {
  const chat = id.startsWith('chat-');
  const index = chat ? 0 : ++sequence;
  const s = {id, chat, label: chat ? 'Chat' : 'Agent ' + index, color: chat ? 'green' : colors[(index - 1) % colors.length], group: null,
    tabs: new Map(), opened: [], queue: Promise.resolve(), activity: 'Ready', busy: false};
  sessions.set(id, s);
  return s;
}

async function refreshGroup(s) {
  if (s.group === null) return;
  const count = (await chrome.tabs.query({groupId: s.group})).length;
  // An ended session keeps the title that endSession gave its group.
  if (count && sessions.get(s.id) === s) await chrome.tabGroups.update(s.group, {title: (s.busy ? '▶ ' : '') + s.label + ' · ' + count, color: s.color});
}

// Keep the acting tab in front so the user sees the work, but never take the
// window away from a tab the user opened themselves.
async function reveal(id, check) {
  const tab = await chrome.tabs.get(id);
  if (tab.active) return;
  const [current] = await chrome.tabs.query({active: true, windowId: tab.windowId});
  check();
  if (!current || owners.has(current.id) || !/^https?:/.test(current.url || '')) await chrome.tabs.update(id, {active: true});
}

// A shared tab is one the user had open and handed to the chat; it stays out of the group.
function adopt(s, tabId, shared = false) {
  const handle = crypto.randomUUID();
  owners.set(tabId, {session: s, handle, shared, controller: new AbortController()});
  s.tabs.set(handle, tabId);
  updateTargets();
  return handle;
}

function removeOwned(id) {
  const entry = owners.get(id);
  if (!entry) return;
  entry.controller.abort();
  owners.delete(id);
  entry.session.tabs.delete(entry.handle);
  updateTargets();
}

async function endSession(s) {
  sessions.delete(s.id);
  const ids = [...s.tabs.values()];
  for (const id of ids) removeOwned(id);
  await Promise.allSettled(ids.map(id => release(id)));
  if (s.group === null) return;
  if (s.chat) {
    // A finished chat leaves its tabs open but takes its group away.
    const tabs = await chrome.tabs.query({groupId: s.group}).catch(() => []);
    if (tabs.length) await chrome.tabs.ungroup(tabs.map(t => t.id)).catch(() => {});
  } else await chrome.tabGroups.update(s.group, {title: s.label + ' · Finished'}).catch(() => {});
}

function tabTarget(chatId, tab) {
  if (!tab) return {tabId: null, url: null, status: 'unavailable'};
  const owner = owners.get(tab.id), session = sessions.get('chat-' + chatId);
  let status = 'ready';
  // Another agent's tab is theirs even while it is still blank and loading.
  if (owner && owner.session !== session) status = 'owned';
  else if (!/^https?:/.test(tab.url || '')) status = 'unsupported';
  else if (!owner && session?.tabs.size >= 32) status = 'unavailable';
  return {tabId: tab.id, url: tab.url ?? null, status};
}

async function resolveChatTarget(chatId, windowId) {
  try {
    const [tab] = await chrome.tabs.query({active: true,
      ...(Number.isInteger(windowId) && windowId >= 0 ? {windowId} : {lastFocusedWindow: true})});
    return {...tabTarget(chatId, tab), windowId: tab?.windowId ?? windowId};
  } catch {
    return tabTarget(chatId, null);
  }
}

function updateTargets(windowId) {
  for (const [port, watch] of targetWatchers) {
    if (windowId != null && windowId !== watch.windowId) continue;
    const revision = watch.revision = (watch.revision ?? 0) + 1;
    resolveChatTarget(targetChatId, watch.windowId).then(({windowId, ...target}) => {
      if (targetWatchers.get(port) === watch && watch.revision === revision) port.postMessage({type: 'target', target});
    }).catch(() => {});
  }
}

async function chatContext(chatId, capture, turnId) {
  const {windowId, ...target} = capture;
  const id = 'chat-' + chatId;
  const existing = sessions.get(id);
  const current = target.tabId == null ? null : await chrome.tabs.get(target.tabId).catch(() => null);
  const controlled = [...(existing?.tabs ?? [])].filter(([, id]) => id !== target.tabId);
  const others = await Promise.all(controlled.map(async ([handle, tabId]) =>
    [handle, await chrome.tabs.get(tabId).catch(() => null)]));
  const verified = current && controlled.length ? await chrome.tabs.get(current.id).catch(() => null) : current;
  if (!isActiveTurn(chatId, turnId)) return {context: '', target};
  const s = sessions.get(id) || newSession(id);
  let pinned = target;
  if (target.tabId != null) {
    pinned = !verified ? {...target, status: 'closed'} : verified.windowId !== windowId
      ? {...target, status: 'unavailable'} : tabTarget(chatId, verified);
  }
  const line = (handle, tab, marker = '') =>
    '- tab ' + JSON.stringify(handle) + ': ' + JSON.stringify(tab.title || '') + ' ' + JSON.stringify(tab.url || '') + marker;
  const lines = [];
  if (pinned.status === 'ready' && verified) {
    const handle = owners.get(verified.id)?.handle || adopt(s, verified.id, true);
    lines.push(line(handle, verified, "  <- the user's current tab"));
  }
  for (const [handle, tab] of others) {
    const owner = tab && owners.get(tab.id);
    if (owner?.session === s && owner.handle === handle) lines.push(line(handle, tab));
  }
  const notes = {closed: 'The user’s target tab closed before this turn.',
    unsupported: 'The user’s target tab is a browser page you cannot control.',
    owned: 'The user’s target tab is controlled by another agent.',
    unavailable: 'The user’s target tab is unavailable.'};
  const context = (lines.length ? 'Tabs you control in this chat:\n' + lines.join('\n') : 'You control no tabs yet; use open_tab.')
    + (notes[pinned.status] ? '\n' + notes[pinned.status] : '');
  return {context, target: pinned};
}

async function endChat(chatId) {
  const s = sessions.get('chat-' + chatId);
  if (s) await endSession(s);
}

function httpUrl(value) {
  if (typeof value !== 'string' || value.length > 8192) throw Error('Invalid URL');
  const u = new URL(value);
  if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) throw Error('Use an HTTP(S) URL without credentials.');
  return u.href;
}

async function open(s, args, check) {
  const destination = httpUrl(args.url);
  if (s.tabs.size >= 32) throw Error('This agent already has 32 open tabs.');
  let group;
  if (s.group !== null) group = await chrome.tabGroups.get(s.group).catch(() => null);
  check();
  // Create and group a blank tab before navigating so its ownership is visible on first paint.
  const tab = await chrome.tabs.create({url: 'about:blank', active: true, ...(group && {windowId: group.windowId})});
  try {
    check();
    s.group = await chrome.tabs.group({tabIds: [tab.id], ...(group && {groupId: group.id})});
    await refreshGroup(s);
    check();
    const handle = adopt(s, tab.id);
    // The debugger navigates, so it is already listening if the new page opens a dialog.
    const page = await act(tab.id, 'opened', {url: destination}, owners.get(tab.id).controller.signal);
    return message(JSON.stringify({tab: handle, group: s.label}) + '\n' + page.content[0].text);
  } catch (e) {
    await chrome.tabs.remove(tab.id).catch(() => {});
    throw e;
  }
}

function requireTurn({session, turnId}) {
  if (turnId != null && (!session.startsWith('chat-') || !isActiveTurn(session.slice(5), turnId))) {
    throw Error('This Ewer Browser turn has ended.');
  }
}

async function run(s, packet) {
  const {name, args} = packet;
  const check = () => {
    requireTurn(packet);
    if (sessions.get(s.id) !== s) throw Error('Session ended.');
  };
  check();
  if (name === 'open_tab') return open(s, args, check);
  if (name === 'list_tabs') {
    const tabs = await Promise.all([...s.tabs].map(async ([handle, id]) => {
      const tab = await chrome.tabs.get(id).catch(() => null);
      return {tab: handle, url: tab?.url, title: tab?.title, active: tab?.active || undefined};
    }));
    return message({tabs});
  }
  const id = s.tabs.get(args.tab);
  if (id === undefined) throw Error('Unknown tab for this agent connection.');
  const tab = await chrome.tabs.get(id);
  const entry = owners.get(id);
  const checkOwner = () => {
    check();
    if (entry?.session !== s || entry.handle !== args.tab || owners.get(id) !== entry
        || !entry.shared && tab.groupId !== s.group) throw Error('Tab left this agent session.');
  };
  checkOwner();
  if (name === 'close_tab') {
    // Unsaved input is discarded in a tab the agent opened, never in the user's own tab.
    const outcome = await closeTab(id, !entry.shared, entry.controller.signal);
    removeOwned(id);
    return message(outcome);
  }
  if (name !== 'screenshot') await reveal(id, checkOwner).catch(() => {});
  checkOwner();
  s.acting = id;
  const result = await act(id, name, args, entry.controller.signal).finally(() => { s.acting = null; });
  if (s.opened.length && result.content?.[0]?.type === 'text') {
    const opened = s.opened.splice(0).map(t => 'New tab opened by the page: ' + t.handle + ' ' + t.url).join('\n');
    result.content[0].text = opened + '\n' + result.content[0].text;
  }
  return result;
}

const verbs = {open_tab: 'Open page', snapshot: 'Read page', click: 'Click', hover: 'Hover', fill: 'Enter',
  select_option: 'Select', press_key: 'Press key', scroll: 'Scroll', screenshot: 'Take screenshot', navigate: 'Navigate',
  close_tab: 'Close tab', list_tabs: 'List tabs', upload_file: 'Upload file'};
function describe({name, args}) {
  const extra = args?.key || args?.url || (args?.find && '"' + args.find + '"') || '';
  return (verbs[name] || name) + (extra ? ' ' + String(extra).slice(0, 60) : '');
}

async function dispatch(packet) {
  try {
    requireTurn(packet);
    let s = sessions.get(packet.session);
    if (packet.name === 'disconnect') {
      if (s) await endSession(s);
      return message('Disconnected');
    }
    if (!s) s = newSession(packet.session);
    const queued = s.queue.then(async () => {
      requireTurn(packet);
      s.activity = describe(packet);
      s.busy = true;
      refreshGroup(s).catch(() => {});
      try { return await run(s, packet); } finally {
        s.activity = 'Ready';
        s.busy = false;
        refreshGroup(s).catch(() => {});
      }
    });
    s.queue = queued.catch(() => {});
    return await queued;
  } catch (error) { return errorResult(error); }
}

chrome.tabs.onRemoved.addListener(id => {
  const s = owners.get(id)?.session;
  removeOwned(id);
  forget(id);
  tabClosed(id);
  updateTargets();
  if (s) refreshGroup(s).catch(() => {});
});
// Links with target=_blank open a tab outside the group; hand it to the same agent. This
// event names the tab that opened it. A new tab's openerTabId names the tab in front instead.
chrome.webNavigation.onCreatedNavigationTarget.addListener(async ({sourceTabId, tabId, url}) => {
  const parent = owners.get(sourceTabId);
  if (!parent) return;
  const s = parent.session;
  // A shared tab is the user's. A link opened from it joins the agent only while the agent
  // is acting there; otherwise the user opened it.
  if (parent.shared ? s.acting !== sourceTabId : s.group === null) return;
  try {
    s.group = await chrome.tabs.group({tabIds: [tabId], ...(s.group !== null && {groupId: s.group})});
    if (sessions.get(s.id) !== s || s.tabs.size >= 32) return;
    const handle = adopt(s, tabId);
    s.opened.push({handle, url});
    refreshGroup(s).catch(() => {});
  } catch { /* The tab closed or the group was removed. */ }
});
chrome.tabs.onUpdated.addListener((id, change) => {
  const entry = owners.get(id), s = entry?.session;
  if (s && !entry.shared && change.groupId !== undefined && change.groupId !== s.group) {
    removeOwned(id);
    release(id).catch(() => {});
    refreshGroup(s).catch(() => {});
  }
  if (change.url !== undefined || change.groupId !== undefined) updateTargets();
});
chrome.tabs.onActivated.addListener(({windowId}) => updateTargets(windowId));
chrome.tabs.onAttached.addListener((_, {newWindowId}) => updateTargets(newWindowId));
chrome.tabs.onDetached.addListener((_, {oldWindowId}) => updateTargets(oldWindowId));
chrome.windows.onRemoved.addListener(windowId => updateTargets(windowId));
chrome.debugger.onDetach.addListener(({tabId}, reason) => {
  forget(tabId);
  if (reason === 'canceled_by_user' && owners.has(tabId)) {
    chrome.storage.local.set({enabled: false});
    shutdown('Stopped in Chrome.');
  }
});
chrome.runtime.onStartup.addListener(async () => {
  if ((await chrome.storage.local.get('enabled')).enabled) start();
});
chrome.runtime.onMessage.addListener((request, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup/popup.html')) return;
  (async () => {
    if (request.action === 'connect') {
      await stopping;
      await chrome.storage.local.set({enabled: true});
      start();
    } else if (request.action === 'stop') {
      await chrome.storage.local.set({enabled: false});
      await shutdown();
    }
    return state();
  })().then(reply, e => reply({...state(), detail: e.message}));
  return true;
});
