const $ = selector => document.querySelector(selector);
const log = $('#log'), input = $('#input');
const slashMenu = $('#slash-menu');
let chat = null, connected = false, port = null, windowId;
let panelState = null, targetPreview = null, confirmation = null;
let menuSignature;
let slashIndex = 0, slashItems = [], slashDismissed = false;

// Block key -> {sig, node} for what is on screen. Expanded step groups (by block key) and
// opened step results (by tool id) survive a block being rebuilt.
const rendered = new Map(), expanded = new Set(), openResults = new Set();

function connectPort() {
  const connection = chrome.runtime.connect({name: 'chat'});
  port = connection;
  connection.onMessage.addListener(onMessage);
  chrome.windows.getCurrent().then(window => {
    if (port !== connection) return;
    windowId = window.id;
    renderControls();
    send({action: 'target.watch', windowId});
  }).catch(() => {});
  // The worker can be restarted by Chrome; reconnect and receive the state again.
  connection.onDisconnect.addListener(() => {
    if (port !== connection) return;
    port = null;
    connected = false;
    targetPreview = null;
    closeConfirmation();
    if (panelState) renderWorkspace(panelState);
    renderControls();
    renderTarget(null);
    setTimeout(connectPort, 300);
  });
}
function send(request) {
  if (!port) return false;
  try { port.postMessage(request); return true; } catch { return false; }
}

function onMessage(message) {
  if (message.type === 'state') {
    if (chat?.id !== message.chat.id) reset();
    chat = message.chat;
    panelState = message;
    connected = message.connected;
    if (confirmation && message.workspacePending !== 'confirm') closeConfirmation();
    renderWorkspace(message);
    renderControls();
    renderTarget(chat.turnTarget ?? targetPreview);
  } else if (message.type === 'target') {
    targetPreview = message.target;
    renderTarget(chat?.turnTarget ?? targetPreview);
    return;
  } else if (message.type === 'workspace_confirmation') {
    showConfirmation(message);
    return;
  } else if (message.type === 'message' && chat) {
    chat.messages[message.index] = message.message;
  } else return;
  renderLog();
}

const verbs = {open_tab: 'Mở trang', snapshot: 'Đọc trang', click: 'Bấm', hover: 'Trỏ', fill: 'Nhập', select_option: 'Chọn',
  press_key: 'Nhấn phím', scroll: 'Cuộn', screenshot: 'Chụp màn hình', navigate: 'Chuyển trang', close_tab: 'Đóng tab', list_tabs: 'Liệt kê tab',
  command_execution: 'Chạy lệnh', file_change: 'Sửa file'};
function toolTarget(m) {
  const i = m.input || {};
  if (m.name === 'command_execution') return i.command || '';
  if (m.name === 'file_change') {
    const changes = i.changes || [];
    return (changes[0]?.path || '') + (changes.length > 1 ? ' +' + (changes.length - 1) : '');
  }
  if (m.name === 'fill') return '“' + (i.value ?? '') + '”' + (i.submit ? ' + Enter' : '') + ' vào ' + i.uid;
  if (m.name === 'select_option') return '“' + i.value + '” ở ' + i.uid;
  if (m.name === 'snapshot' && i.find) return 'tìm “' + i.find + '”';
  if (m.name === 'scroll') return i.uid ? 'tới ' + i.uid : (i.pixels > 0 ? 'xuống ' : 'lên ') + Math.abs(i.pixels) + 'px';
  // Element actions report the element's name on the first line of their result.
  // The name is a JSON string, so it can itself contain quotes and parentheses.
  const named = /^\w+ ("(?:[^"\\]|\\.)*") \(e\d+\)/.exec(m.result || '');
  if (named && ['click', 'hover'].includes(m.name)) return '“' + JSON.parse(named[1]) + '”';
  return i.url || i.key || i.uid || '';
}

const el = (tag, className = '', text = '') => Object.assign(document.createElement(tag), {className, textContent: text});

// Minimal Markdown: paragraphs, fenced code, inline code, bold and http(s) links. Built with
// DOM nodes, never innerHTML, because the text comes from web pages through the agent.
function inline(parent, text) {
  const pattern = /(`[^`]+`)|\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;
  let at = 0;
  for (const m of text.matchAll(pattern)) {
    parent.append(text.slice(at, m.index));
    if (m[1]) parent.append(el('code', '', m[1].slice(1, -1)));
    else if (m[2]) parent.append(el('strong', '', m[2]));
    else parent.append(Object.assign(el('a', '', m[3] || m[5]), {href: m[4] || m[5], target: '_blank', rel: 'noreferrer'}));
    at = m.index + m[0].length;
  }
  parent.append(text.slice(at));
}
function markdown(node, text) {
  const parts = text.split(/```[^\n]*\n?/);
  parts.forEach((part, i) => {
    if (i % 2) {
      const pre = el('pre');
      pre.append(el('code', '', part.replace(/\n$/, '')));
      node.append(pre);
      return;
    }
    for (const block of part.split(/\n{2,}/)) {
      if (!block.trim()) continue;
      const p = el('p');
      block.trim().split('\n').forEach((line, j) => {
        if (j) p.append(el('br'));
        inline(p, line.replace(/^#{1,6}\s+/, ''));
      });
      node.append(p);
    }
  });
}

// The worker keeps a flat message list; the view groups consecutive tool calls into one
// 'steps' block. A block's key is the index of its first message, so it stays stable while
// later messages arrive. While a turn runs, the last block shows that it is live.
function toBlocks(messages, running) {
  const blocks = [];
  messages.forEach((message, i) => {
    const last = blocks.at(-1);
    if (message.role !== 'tool') blocks.push({kind: message.role, key: String(i), message});
    else if (last?.kind === 'steps') last.tools.push(message);
    else blocks.push({kind: 'steps', key: String(i), tools: [message], running: false});
  });
  if (!running) return blocks;
  const last = blocks.at(-1);
  if (last?.kind === 'steps') last.running = true;
  else if (last?.kind === 'assistant' && !last.message.closed) last.streaming = true;
  else blocks.push({kind: 'thinking', key: 'thinking'});
  return blocks;
}

const marks = {ok: '✓', error: '✕', running: '•'};
const stepLabel = tool => [verbs[tool.name] || tool.name, toolTarget(tool)].filter(Boolean).join(' ');
function renderStep(tool) {
  const row = el('details', 'step ' + tool.state);
  row.open = openResults.has(tool.id);
  row.addEventListener('toggle', () => row.open ? openResults.add(tool.id) : openResults.delete(tool.id));
  const summary = el('summary');
  summary.append(el('span', 'mark', marks[tool.state]), el('span', 'verb', verbs[tool.name] || tool.name), el('span', 'target', toolTarget(tool)));
  row.append(summary);
  if (tool.name === 'file_change') {
    const kinds = {add: 'Thêm', update: 'Sửa', delete: 'Xóa'};
    const details = el('ul', 'file-changes');
    for (const change of tool.input?.changes || []) {
      const item = el('li');
      item.append(el('span', 'change-kind', kinds[change.kind] || change.kind), el('code', '', change.path));
      details.append(item);
    }
    if (details.childElementCount) row.append(details);
  }
  if (tool.name === 'command_execution') {
    const parts = [tool.input?.command];
    if (tool.exitCode != null) parts.push('Mã thoát ' + tool.exitCode);
    if (tool.result) parts.push(tool.result);
    row.append(el('pre', '', parts.filter(Boolean).join('\n')));
  } else if (tool.result) row.append(el('pre', '', tool.result));
  return row;
}

const renderers = {
  user: ({message}) => el('div', 'user', message.text),
  assistant({message, streaming}) {
    const node = el('div', streaming ? 'assistant streaming' : 'assistant');
    markdown(node, message.text);
    return node;
  },
  steps({key, tools, running}) {
    const node = el('div', 'steps');
    const head = el('button', 'steps-head');
    const failed = tools.filter(t => t.state === 'error').length;
    head.append(el('span', 'chevron'));
    if (running) head.append(el('span', 'label shimmer', stepLabel(tools.at(-1))), el('span', 'count', '· ' + tools.length + ' bước'));
    else {
      head.append(el('span', 'label', 'Đã thực hiện ' + tools.length + ' bước'));
      if (failed) head.append(el('span', 'failed', '· ' + failed + ' lỗi'));
    }
    const show = () => {
      node.classList.toggle('open', expanded.has(key));
      head.setAttribute('aria-expanded', expanded.has(key));
    };
    show();
    head.addEventListener('click', () => {
      if (!expanded.delete(key)) expanded.add(key);
      show();
    });
    const list = el('div', 'steps-list');
    list.append(...tools.map(renderStep));
    node.append(head, list);
    return node;
  },
  error: ({message}) => el('div', 'error-row', message.text),
  notice: ({message}) => el('div', 'notice', message.text),
  meta({message: m}) {
    const bits = [m.model + (m.effort ? ' · ' + m.effort : '')];
    if (m.ms) bits.push((m.ms / 1000).toFixed(1) + ' giây');
    if (m.cost) bits.push('$' + m.cost.toFixed(4));
    return el('div', 'meta', bits.join(' · '));
  },
  thinking: () => el('div', 'thinking shimmer', 'Đang suy nghĩ…')
};

function reset() {
  setWorkspaceMenu(false);
  for (const {node} of rendered.values()) node.remove();
  rendered.clear();
  expanded.clear();
  openResults.clear();
}
function nearBottom() {
  return log.scrollHeight - log.scrollTop - log.clientHeight < 80;
}
// Rebuild only the blocks whose content changed, so a streaming token leaves the rest of
// the log (selection, expanded groups, scroll position) alone.
function renderLog() {
  const stick = !rendered.size || nearBottom();
  const blocks = toBlocks(chat.messages, chat.running);
  const keys = new Set(blocks.map(b => b.key));
  for (const [key, {node}] of rendered) if (!keys.has(key)) { node.remove(); rendered.delete(key); }
  let previous = $('#empty');
  for (const block of blocks) {
    const sig = JSON.stringify(block);
    let entry = rendered.get(block.key);
    if (entry?.sig !== sig) {
      const node = renderers[block.kind](block);
      node.dataset.key = block.key;
      entry?.node.replaceWith(node);
      rendered.set(block.key, entry = {sig, node});
    }
    if (previous.nextElementSibling !== entry.node) previous.after(entry.node);
    previous = entry.node;
  }
  $('#empty').hidden = chat.messages.length > 0;
  if (stick) log.scrollTop = log.scrollHeight;
}

function fill(select, values, current) {
  select.replaceChildren(...values.map(([value, label]) => new Option(label, value, false, value === current)));
}

const cliErrors = new Set(['codex_missing', 'codex_not_ready', 'codex_incompatible',
  'claude_missing', 'claude_not_ready', 'claude_incompatible']);
const activeWorkspace = () => panelState?.workspaces?.find(item => item.id === chat?.workspaceId);
const workspaceBusy = () => Boolean(chat?.running || panelState?.workspacePending || panelState?.stateReady === false);
const selectedAgent = () => chat?.agents.find(agent => agent.name === chat.agent);

function renderWorkspace(state) {
  const {workspaces = [], workspaceSupported, workspaceIssue, workspaceError, workspacePending} = state;
  const active = activeWorkspace();
  const locked = workspaceBusy();
  const canPick = connected && workspaceSupported && !locked;
  $('#workspace-name').textContent = active?.name ?? 'Chưa chọn workspace';
  $('#workspace-toggle').title = active?.path ?? '';
  $('#workspace-add').disabled = !canPick;
  $('#workspace-status').textContent = active ? 'Toàn quyền CLI · Không hỏi duyệt' : '';
  $('#workspace-status').hidden = !active;
  $('#workspace-browser').hidden = $('#workspace-replace').hidden = !active;
  $('#workspace-replace').disabled = !canPick;
  $('#workspace-browser').disabled = locked;
  const agent = selectedAgent();
  const pending = {pick: 'Đang mở hộp thoại chọn thư mục…', validate: 'Đang xác thực thư mục…',
    switch: 'Đang mở chat mới…', confirm: 'Đang chờ xác nhận…'};
  const cliIssue = active && connected && workspaceSupported && agent &&
    (!agent.available ? 'Chưa cài ' + agent.label + '. Cài đặt và đăng nhập để làm việc trong workspace.'
      : !agent.models.length ? agent.label + ' chưa sẵn sàng. Đăng nhập và tải danh sách model.' : '');
  const cliIncompatible = workspaceIssue?.code?.endsWith('_incompatible') && agent ? agent.label + ' chưa tương thích. ' : '';
  const notes = [workspaceError?.message, workspaceIssue?.message && cliIncompatible + workspaceIssue.message,
    !connected ? null : !workspaceSupported ? 'Cập nhật Ewer Browser để dùng workspace.' : cliIssue,
    pending[workspacePending]].filter(Boolean);
  const notice = $('#workspace-issue');
  notice.textContent = [...new Set(notes)].join('\n');
  notice.classList.toggle('problem', Boolean(workspaceError || workspaceIssue || cliIssue));
  notice.hidden = !notes.length;
  const needsStorage = state.stateReady === false;
  const retry = $('#workspace-retry');
  retry.textContent = needsStorage ? 'Tải lại trạng thái' : 'Kiểm tra lại CLI';
  retry.hidden = !needsStorage && (!connected || !workspaceSupported || !active || !(cliIssue || cliErrors.has(workspaceIssue?.code)));
  retry.disabled = !needsStorage && locked;

  const signature = JSON.stringify([workspaces, active?.id, workspaceError, locked, canPick]);
  if (signature === menuSignature) return;
  menuSignature = signature;
  const items = $('#workspace-items');
  const hadFocus = items.contains(document.activeElement);
  items.replaceChildren(...workspaces.map(item => {
    const row = el('li', item.id === active?.id ? 'workspace-item current' : 'workspace-item');
    const select = el('button', 'workspace-option');
    select.type = 'button';
    select.dataset.workspaceId = item.id;
    select.title = item.path;
    select.disabled = !canPick;
    select.append(el('strong', '', item.name), el('span', 'workspace-path', item.path));
    if (item.id === active?.id) {
      select.setAttribute('aria-current', 'true');
      select.append(el('span', workspaceError ? 'entry-error' : 'entry-current', workspaceError ? 'Mất truy cập' : 'Đang dùng'));
    }
    select.addEventListener('click', () => {
      setWorkspaceMenu(false, true);
      send({action: 'workspace.select', id: item.id});
    });
    const remove = el('button', 'workspace-remove');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Bỏ ' + item.name + ' khỏi danh sách · ' + item.path);
    remove.title = 'Bỏ khỏi danh sách';
    remove.disabled = locked;
    const vector = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    vector.setAttribute('viewBox', '0 0 20 20');
    vector.setAttribute('class', 'icon');
    vector.setAttribute('aria-hidden', 'true');
    const stroke = document.createElementNS(vector.namespaceURI, 'path');
    stroke.setAttribute('d', 'M5 10h10');
    vector.append(stroke);
    remove.append(vector);
    remove.addEventListener('click', () => {
      send({action: 'workspace.remove', id: item.id});
    });
    row.append(select, remove);
    return row;
  }));
  if (!workspaces.length) items.append(el('li', 'menu-empty', 'Chưa có thư mục đã lưu.'));
  if (hadFocus) $('#workspace-toggle').focus();
}

function setWorkspaceMenu(open, restore = false) {
  $('#workspace-list').hidden = !open;
  const toggle = $('#workspace-toggle');
  toggle.setAttribute('aria-expanded', String(open));
  if (open) $('#workspace-close').focus();
  else if (restore) toggle.focus();
}

function showConfirmation(message) {
  setWorkspaceMenu(false);
  confirmation = message;
  const workspace = panelState?.workspaces?.find(item => item.id === message.workspaceId);
  $('#workspace-confirm-text').textContent = message.action === 'remove'
    ? 'Bỏ thư mục khỏi danh sách và mở chat trình duyệt mới. Thư mục trên đĩa vẫn được giữ.'
    : workspace ? 'Mở chat mới trong ' + workspace.name + '\n' + workspace.path
      : 'Mở chat trình duyệt mới.';
  const dialog = $('#workspace-confirm');
  if (!dialog.open) dialog.showModal();
}

function closeConfirmation(accept) {
  const message = confirmation;
  confirmation = null;
  const dialog = $('#workspace-confirm');
  if (dialog.open) {
    dialog.close();
    $('#workspace-toggle').focus();
  }
  if (message && accept !== undefined) send({action: 'workspace.confirm', token: message.token, accept});
}

function renderTarget(target) {
  const row = $('#target-tab');
  const value = $('#target-url');
  const status = {closed: 'Tab đã đóng', unsupported: 'Tab không hỗ trợ', owned: 'Agent khác đang dùng', unavailable: 'Không có tab khả dụng'};
  row.dataset.status = target?.status ?? '';
  value.textContent = (target?.url ?? '').replace(/^https?:\/\//, '');
  value.title = target?.url ?? '';
  value.hidden = !value.textContent;
  $('#target-status').textContent = target ? status[target.status] ?? '' : 'Đang kiểm tra…';
}

function sendBlocked() {
  const agent = selectedAgent();
  return !chat || !connected || workspaceBusy() ||
    Boolean(chat.workspaceId && (!activeWorkspace() || !panelState?.workspaceSupported || panelState.workspaceError ||
      !panelState.workspaceAgents?.includes(chat.agent) || cliErrors.has(panelState.workspaceIssue?.code) ||
      !agent?.available || !agent.models.length || !Number.isInteger(windowId)));
}

function renderControls() {
  if (!chat) return;
  document.body.classList.toggle('online', connected);
  document.body.classList.toggle('busy', chat.running);
  const status = $('#status-text');
  status.textContent = chat.running ? 'Agent đang làm việc…' : connected ? 'Đã kết nối' : 'Chưa kết nối';
  status.classList.toggle('shimmer', chat.running);
  $('#offline').hidden = connected;
  const offered = chat.workspaceId ? chat.agents.filter(agent => panelState.workspaceAgents?.includes(agent.name)) : chat.agents;
  const agents = offered.length ? offered : [{name: chat.agent, label: chat.agent, models: [{id: chat.model, efforts: []}], available: true}];
  fill($('#agent'), agents.map(a => [a.name, a.label + (a.available ? '' : ' (chưa cài)')]), chat.agent);
  const agent = agents.find(a => a.name === chat.agent) || agents[0];
  // Claude's aliases read better capitalised; Codex slugs are shown as Codex names them.
  fill($('#model'), agent.models.map(m => [m.id, /^[a-z]+$/.test(m.id) ? m.id[0].toUpperCase() + m.id.slice(1) : m.id]), chat.model);
  const model = agent.models.find(m => m.id === chat.model) || agent.models[0];
  const efforts = model?.efforts || [];
  fill($('#effort'), [['', 'Mặc định' + (model?.effort ? ' (' + model.effort + ')' : '')], ...efforts.map(e => [e, e])], chat.effort || '');
  $('#effort-field').hidden = !efforts.length;
  $('#agent').disabled = workspaceBusy() || Boolean(chat.workspaceId && offered.length < 2);
  $('#model').disabled = $('#effort').disabled = workspaceBusy() || !agent.models.length;
  $('#new').disabled = Boolean(panelState?.stateReady === false || panelState?.workspacePending || chat.workspaceId && chat.running);
  $('#send').hidden = chat.running;
  $('#stop').hidden = !chat.running;
  const blocked = sendBlocked();
  input.disabled = blocked;
  $('#send').disabled = blocked || !input.value.trim();
  $('#empty-description').textContent = chat.workspaceId ? 'Giao việc trong workspace đang chọn.'
    : 'Nhờ agent làm việc trên trình duyệt. Bạn sẽ thấy từng thao tác ngay trên trang.';
  for (const chip of document.querySelectorAll('.chip')) {
    chip.hidden = Boolean(chat.workspaceId);
    chip.disabled = blocked;
  }
  renderSlashMenu();
}

function commandSuggestions() {
  const agent = selectedAgent();
  if (!agent) return [];
  const entry = (value, description, complete = false) => ({value, description, complete});
  const value = input.value.trimStart().toLowerCase();
  const argument = value.match(/^\/(model|effort)[ \t]+([^\s]*)$/);
  if (argument) {
    const [, name, prefix] = argument;
    const model = agent.models.find(m => m.id === chat.model);
    const choices = name === 'model' ? agent.models.map(m => m.id)
      : agent.name === 'claude' && model?.efforts.length ? ['default', ...model.efforts] : [];
    return choices.filter(choice => choice.toLowerCase().startsWith(prefix)).map(choice =>
      entry('/' + name + ' ' + choice, name === 'model' && choice === chat.model ? 'Đang dùng' : ''));
  }
  if (!/^\/[a-z-]*$/.test(value)) return [];
  const offered = [];
  if (agent.models.length) offered.push(entry('/model', 'Đổi model', true));
  if (agent.name === 'claude') {
    if (agent.models.find(m => m.id === chat.model)?.efforts.length) offered.push(entry('/effort', 'Đổi mức suy luận', true));
    if (agent.available && agent.commands?.includes('compact')) offered.push(entry('/compact', 'Nén ngữ cảnh phiên Claude'));
    offered.push(entry('/clear', 'Bắt đầu chat Claude mới'));
  } else if (agent.name === 'codex') {
    offered.push(entry('/status', 'Xem cấu hình phiên Codex'), entry('/new', 'Bắt đầu chat Codex mới'));
  }
  return offered.filter(item => item.value.startsWith(value));
}

function highlightSlash(scroll = false) {
  for (const [index, option] of [...slashMenu.children].entries()) {
    option.setAttribute('aria-selected', String(index === slashIndex));
  }
  const selected = slashMenu.children[slashIndex];
  if (selected) {
    input.setAttribute('aria-activedescendant', selected.id);
    if (scroll) selected.scrollIntoView({block: 'nearest'});
  } else input.removeAttribute('aria-activedescendant');
}

function renderSlashMenu() {
  slashItems = sendBlocked() || slashDismissed ? [] : commandSuggestions();
  slashIndex = Math.min(slashIndex, Math.max(0, slashItems.length - 1));
  slashMenu.replaceChildren(...slashItems.map((item, index) => {
    const option = document.createElement('div');
    option.id = 'slash-option-' + index;
    option.className = 'slash-option';
    option.setAttribute('role', 'option');
    const code = document.createElement('code');
    code.textContent = item.value;
    option.append(code, item.description);
    option.addEventListener('mousedown', event => event.preventDefault());
    option.addEventListener('click', () => applySuggestion(item));
    return option;
  }));
  slashMenu.hidden = !slashItems.length;
  highlightSlash();
}

function applySuggestion(item) {
  if (item.complete) {
    input.value = item.value + ' ';
    updateComposer();
    input.focus();
  } else {
    submit(item.value);
  }
}

function submit(text) {
  text = text.trim();
  if (!text || sendBlocked()) return;
  if (!send({action: 'send', text, windowId})) return;
  input.value = '';
  updateComposer();
}
function updateComposer() {
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 160) + 'px';
  $('#send').disabled = sendBlocked() || !input.value.trim();
  slashIndex = 0;
  slashDismissed = false;
  renderSlashMenu();
}

$('#composer').addEventListener('submit', event => {
  event.preventDefault();
  if (slashItems.length) applySuggestion(slashItems[slashIndex]);
  else submit(input.value);
});
input.addEventListener('input', updateComposer);
input.addEventListener('blur', event => {
  if (!slashItems.length || $('#composer').contains(event.relatedTarget)) return;
  slashDismissed = true;
  renderSlashMenu();
});
input.addEventListener('keydown', event => {
  if (event.isComposing) return;
  if (slashItems.length && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault();
    const direction = event.key === 'ArrowUp' ? -1 : 1;
    slashIndex = (slashIndex + direction + slashItems.length) % slashItems.length;
    highlightSlash(true);
  } else if (slashItems.length && event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    slashDismissed = true;
    renderSlashMenu();
  } else if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    $('#composer').requestSubmit();
  }
});
$('#stop').addEventListener('click', () => send({action: 'stop'}));
$('#new').addEventListener('click', () => send({action: 'new'}));
$('#connect').addEventListener('click', () => send({action: 'connect'}));
$('#workspace-toggle').addEventListener('click', () => {
  const open = $('#workspace-list').hidden;
  setWorkspaceMenu(open, !open);
});
$('#workspace-close').addEventListener('click', () => setWorkspaceMenu(false, true));
$('#workspace-add').addEventListener('click', () => send({action: 'workspace.pick'}));
$('#workspace-replace').addEventListener('click', () => {
  setWorkspaceMenu(false, true);
  send({action: 'workspace.pick', replaceId: chat.workspaceId});
});
$('#workspace-browser').addEventListener('click', () => {
  setWorkspaceMenu(false, true);
  send({action: 'workspace.select', id: null});
});
$('#workspace-retry').addEventListener('click', () => send({action: panelState.stateReady === false ? 'state.retry' : 'connect'}));
$('#workspace-cancel').addEventListener('click', () => closeConfirmation(false));
$('#workspace-accept').addEventListener('click', () => closeConfirmation(true));
$('#workspace-confirm').addEventListener('cancel', event => { event.preventDefault(); closeConfirmation(false); });
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || $('#workspace-list').hidden) return;
  event.preventDefault();
  setWorkspaceMenu(false, true);
});
document.addEventListener('pointerdown', event => {
  if (!$('#workspace').contains(event.target)) setWorkspaceMenu(false);
});
for (const id of ['#agent', '#model', '#effort']) $(id).addEventListener('change', () =>
  send({action: 'settings', agent: $('#agent').value, model: $('#model').value, effort: $('#effort').value || null}));
for (const chip of document.querySelectorAll('.chip')) chip.addEventListener('click', () => submit(chip.textContent));
connectPort();
input.focus();
