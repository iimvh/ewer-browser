const $ = selector => document.querySelector(selector);
const log = $('#log'), input = $('#input');
const slashMenu = $('#slash-menu'), slashList = $('#slash-list');
const narrow = matchMedia('(max-width: 340px)');
let chat = null, connected = false, port = null, windowId;
let panelState = null, targetPreview = null, confirmation = null;
let menuSignature, slashSignature;
let slashIndex = 0, slashItems = [], slashDismissed = false;

// Block key -> {sig, node} for what is on screen. Expanded step groups (by block key) and
// opened step results (by tool id) survive a block being rebuilt.
const rendered = new Map(), expanded = new Set(), openResults = new Set();
// Options picked in a question that has not been sent yet, by block key and question id.
const picks = new Map();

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
    if (panelState) sheets.update(panelState, connected);
    setTimeout(connectPort, 300);
  });
}
function send(request) {
  if (!port) return false;
  try { port.postMessage(request); return true; } catch { return false; }
}

function onMessage(message) {
  // Read before anything below changes the log's height.
  let stick = !rendered.size || nearBottom();
  if (message.type === 'state') {
    if (chat?.id !== message.chat.id) {
      reset();
      stick = true;
    }
    chat = message.chat;
    panelState = message;
    connected = message.connected;
    if (confirmation && message.workspacePending !== 'confirm') closeConfirmation();
    renderWorkspace(message);
    sheets.update(message, connected);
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
    // The status line says when the agent waits for an answer.
    if (message.message.role === 'question') renderControls();
  } else return;
  renderLog(stick);
}

const verbs = {open_tab: 'Open page', snapshot: 'Read page', click: 'Click', hover: 'Hover', fill: 'Enter', select_option: 'Select',
  press_key: 'Press key', scroll: 'Scroll', screenshot: 'Take screenshot', navigate: 'Navigate', close_tab: 'Close tab',
  list_tabs: 'List tabs', upload_file: 'Upload file', ask_user: 'Ask you', command_execution: 'Run command', file_change: 'Edit file'};
// The head of a running group reads as an action in progress: [with a target, without one].
const doing = {open_tab: ['Opening', 'Opening page'], snapshot: ['Reading', 'Reading page'], click: ['Clicking', 'Clicking'],
  hover: ['Hovering over', 'Hovering'], fill: ['Entering', 'Entering text'], select_option: ['Selecting', 'Selecting'],
  press_key: ['Pressing', 'Pressing a key'], scroll: ['Scrolling', 'Scrolling'], screenshot: ['Capturing', 'Taking a screenshot'],
  navigate: ['Going to', 'Navigating'], close_tab: ['Closing', 'Closing tab'], list_tabs: ['Listing', 'Listing tabs'], ask_user: ['Asking', 'Asking you'],
  upload_file: ['Uploading', 'Uploading a file'], command_execution: ['Running', 'Running a command'], file_change: ['Editing', 'Editing files']};
function toolTarget(m) {
  const i = m.input || {};
  if (m.name === 'command_execution') return i.command || '';
  if (m.name === 'file_change') {
    const changes = i.changes || [];
    return (changes[0]?.path || '') + (changes.length > 1 ? ' +' + (changes.length - 1) : '');
  }
  if (m.name === 'fill') return '“' + (i.value ?? '') + '”' + (i.submit ? ' + Enter' : '') + ' into ' + i.uid;
  if (m.name === 'select_option') return '“' + i.value + '” in ' + i.uid;
  if (m.name === 'snapshot' && i.find) return 'find “' + i.find + '”';
  if (m.name === 'scroll') return i.uid ? 'to ' + i.uid : (i.pixels > 0 ? 'down ' : 'up ') + Math.abs(i.pixels) + 'px';
  // Element actions report the element's name on the first line of their result.
  // The name is a JSON string, so it can itself contain quotes and parentheses.
  const named = /^\w+ ("(?:[^"\\]|\\.)*") \(e\d+\)/.exec(m.result || '');
  if (named && ['click', 'hover'].includes(m.name)) return '“' + JSON.parse(named[1]) + '”';
  return i.url?.replace(/^https?:\/\//, '') || i.key || i.uid || '';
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
  // An agent waiting for an answer is not thinking.
  else if (!messages.some(m => m.role === 'question' && m.state === 'pending')) blocks.push({kind: 'thinking', key: 'thinking'});
  return blocks;
}

function stepLabel(tool) {
  const target = toolTarget(tool);
  const words = doing[tool.name];
  return words ? (target ? words[0] + ' ' + target : words[1]) : [tool.name, target].filter(Boolean).join(' ');
}
function renderStep(tool) {
  const row = el('details', 'step ' + tool.state);
  row.open = openResults.has(tool.id);
  row.addEventListener('toggle', () => row.open ? openResults.add(tool.id) : openResults.delete(tool.id));
  const summary = el('summary');
  const mark = el('span', 'mark');
  mark.setAttribute('role', 'img');
  mark.setAttribute('aria-label', {ok: 'Done', error: 'Failed', running: 'Running'}[tool.state] ?? tool.state);
  if (tool.state !== 'running') mark.append(icon(tool.state === 'ok' ? 'check' : 'x'));
  summary.append(mark, el('span', 'verb', verbs[tool.name] || tool.name), el('span', 'target', toolTarget(tool)));
  row.append(summary);
  if (tool.name === 'file_change') {
    const kinds = {add: 'Add', update: 'Edit', delete: 'Delete'};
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
    if (tool.exitCode != null) parts.push('Exit code ' + tool.exitCode);
    if (tool.result) parts.push(tool.result);
    row.append(el('pre', '', parts.filter(Boolean).join('\n')));
  } else if (tool.result) row.append(el('pre', '', tool.result));
  return row;
}

// A question, plan or permission request from the agent, answered by picking options.
function renderQuestion({key, message: m}) {
  const node = el('section', 'question ' + m.state);
  const plan = m.kind === 'plan';
  const heading = m.title || (plan ? 'Plan' : m.kind === 'permission' ? 'Permission' : 'Question');
  node.setAttribute('aria-label', heading);
  node.append(el('h3', '', heading));
  if (plan && m.plan) {
    const body = el('div', 'assistant question-plan');
    markdown(body, m.plan);
    node.append(body);
  }
  const pending = m.state === 'pending';
  const chosen = id => pending ? picks.get(key + ' ' + id) ?? []
    : m.answers?.find(a => a.question === String(id))?.options ?? [];
  const questions = m.questions ?? [];
  const send = el('button', 'primary', plan ? 'Approve' : 'Send answer');
  send.type = 'button';
  const ready = () => plan || questions.every(q => chosen(q.id).length);
  for (const question of questions) {
    const group = el('div', 'question-group');
    group.setAttribute('role', 'group');
    const prompt = el('p', '', question.prompt);
    group.setAttribute('aria-label', question.prompt);
    group.append(prompt);
    if (question.multiple && pending) group.append(el('small', '', 'Pick one or more.'));
    for (const option of question.options) {
      const id = String(option.id);
      const button = el('button', 'question-option', option.label);
      button.type = 'button';
      button.disabled = !pending;
      button.setAttribute('aria-pressed', chosen(question.id).includes(id));
      button.addEventListener('click', () => {
        const before = chosen(question.id);
        const next = !question.multiple ? [id] : before.includes(id) ? before.filter(o => o !== id) : [...before, id];
        picks.set(key + ' ' + question.id, next);
        const options = [...group.querySelectorAll('.question-option')];
        options.forEach((other, i) => other.setAttribute('aria-pressed', next.includes(String(question.options[i].id))));
        send.disabled = !ready();
      });
      group.append(button);
    }
    node.append(group);
  }
  if (pending) {
    send.disabled = !ready();
    send.addEventListener('click', () => submitAnswer(m.id, questions.map(q =>
      ({question: String(q.id), options: chosen(q.id)}))));
    const skip = el('button', 'ghost', plan || m.kind === 'permission' ? 'Reject' : 'Skip');
    skip.type = 'button';
    skip.addEventListener('click', () => submitAnswer(m.id, [], true));
    const actions = el('div', 'question-actions');
    actions.append(skip, send);
    node.append(actions);
  } else {
    node.append(el('small', 'question-state', {answered: plan ? 'Approved' : 'Answered',
      skipped: plan || m.kind === 'permission' ? 'Rejected' : 'Skipped'}[m.state] ?? 'Closed without an answer'));
  }
  return node;
}
const submitAnswer = (id, answers, skip = false) => send({action: 'answer', id, answers, skip});
const waitingForAnswer = () => chat?.running && chat.messages.some(m => m.role === 'question' && m.state === 'pending');

// How much of the model's context window a session uses, for a turn's summary line.
const contextShare = (used, window) => {
  const percent = Math.min(100, Math.floor(used * 100 / window));
  return percent === 0 ? 'context <1%' : `context ${percent}%`;
};

const renderers = {
  question: renderQuestion,
  user: ({message}) => el('div', 'user', message.text),
  assistant({message, streaming}) {
    const node = el('div', streaming ? 'assistant streaming' : 'assistant');
    markdown(node, message.text);
    return node;
  },
  steps({key, tools, running}) {
    const node = el('div', running ? 'steps running' : 'steps');
    const head = el('button', 'steps-head');
    head.type = 'button';
    const failed = tools.filter(t => t.state === 'error').length;
    head.append(icon('right'));
    if (running) head.append(el('span', 'label shimmer', stepLabel(tools.at(-1))), el('span', 'count', '· ' + plural(tools.length, 'step')));
    else {
      head.append(el('span', 'label', 'Ran ' + plural(tools.length, 'step')));
      if (failed) head.append(el('span', 'failed', '· ' + plural(failed, 'error')));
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
  error({message}) {
    const node = el('div', 'error-row');
    node.append(icon('alert'), el('span', '', message.text));
    return node;
  },
  notice({message}) {
    const node = el('div', 'notice');
    node.append(el('span', '', message.text));
    return node;
  },
  meta({message: m}) {
    const bits = [m.model + (m.effort ? ' · ' + m.effort : '')];
    if (m.ms) bits.push((m.ms / 1000).toFixed(1) + ' s');
    if (m.cost) bits.push('$' + m.cost.toFixed(4));
    if (m.context?.window) bits.push(contextShare(m.context.used, m.context.window));
    return el('div', 'meta', bits.join(' · '));
  },
  thinking: () => el('div', 'thinking shimmer', 'Thinking…')
};

function reset() {
  setWorkspaceMenu(false);
  for (const {node} of rendered.values()) node.remove();
  rendered.clear();
  expanded.clear();
  openResults.clear();
  picks.clear();
}
function nearBottom() {
  return log.scrollHeight - log.scrollTop - log.clientHeight < 80;
}
// Rebuild only the blocks whose content changed, so a streaming token leaves the rest of
// the log (selection, expanded groups, scroll position) alone.
function renderLog(stick) {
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
  renderBlank();
  if (stick) log.scrollTop = log.scrollHeight;
}

// What stands in for, or beside, the conversation: suggestions, offline or a lost folder.
function renderBlank() {
  const empty = !chat.messages.length;
  const lost = connected && workspaceLost();
  $('#empty').hidden = !empty || !connected || lost;
  $('#lost').hidden = !lost;
  $('#offline').hidden = connected;
  $('#offline').classList.toggle('full', empty);
  log.hidden = !connected && empty;
}

// Options are replaced only when they change, so an open list is not closed by a state update.
function fill(select, values, current) {
  const signature = JSON.stringify(values);
  if (select.dataset.options !== signature) {
    select.dataset.options = signature;
    select.replaceChildren(...values.map(([value, label]) => new Option(label, value)));
  }
  select.value = current;
  if (select.selectedIndex < 0) select.selectedIndex = 0;
}

const cliErrors = new Set(['codex_missing', 'codex_not_ready', 'codex_incompatible',
  'claude_missing', 'claude_not_ready', 'claude_incompatible',
  'cursor_missing', 'cursor_not_ready', 'cursor_incompatible']);
// The same match as the worker: a restored chat must not borrow another folder with its id.
const activeWorkspace = () => panelState?.workspaces?.find(item => item.id === chat?.workspaceId &&
  (!chat.workspace || item.identity === chat.workspace.identity));
const workspaceLost = () => Boolean(chat?.workspaceId && panelState?.stateReady !== false &&
  (panelState.workspaceError || !activeWorkspace()));
const workspaceBusy = () => Boolean(chat?.running || panelState?.workspacePending || panelState?.stateReady === false);
const selectedAgent = () => chat?.agents.find(agent => agent.name === chat.agent);
const canPickFolder = () => Boolean(connected && panelState?.workspaceSupported && !workspaceBusy());
const pickFolder = () => send({action: 'workspace.pick', ...(chat?.workspaceId && {replaceId: chat.workspaceId})});

function renderWorkspace(state) {
  const {workspaces = [], workspaceSupported, workspaceIssue, workspaceError, workspacePending} = state;
  const active = activeWorkspace();
  const shown = active ?? (chat.workspaceId ? chat.workspace : null);
  const lost = workspaceLost();
  const locked = workspaceBusy();
  const canPick = canPickFolder();
  $('#workspace-name').textContent = shown?.name ?? (chat.workspaceId ? 'Unavailable folder' : 'No workspace selected');
  $('#workspace-toggle').title = shown?.path ?? '';
  $('#workspace-toggle').classList.toggle('lost', lost);
  $('#workspace-icon').replaceChildren(icon(lost ? 'alert' : 'folder'));
  $('#workspace-add').disabled = !canPick;
  $('#workspace-status').textContent = !chat.workspaceId ? 'Browser-only chat'
    : lost ? 'Lost access to this folder' : 'Full CLI access · No approval prompts';
  $('#workspace-browser').hidden = $('#workspace-replace').hidden = !chat.workspaceId;
  $('#workspace-replace').disabled = !canPick;
  $('#workspace-browser').disabled = locked;
  $('#workspace-path-form').hidden = !state.workspacePath;
  $('#workspace-path').disabled = $('#workspace-path-open').disabled = !canPick;
  $('#lost-path').textContent = shown?.path ?? '';
  $('#lost-path').hidden = !shown?.path;
  // The card already explains a moved or changed folder; other failures add their own reason.
  const reason = ['not_found', 'identity_changed'].includes(workspaceError?.code) ? '' : workspaceError?.message ?? '';
  $('#lost-detail').textContent = reason;
  $('#lost-detail').hidden = !reason;
  $('#lost-pick').disabled = $('#lost-browser').disabled = !canPick;
  const offlineDetail = workspaceIssue?.code === 'disconnected' && workspaceIssue.message !== 'Disconnected from Zic.'
    ? workspaceIssue.message : '';
  $('#offline-detail').textContent = offlineDetail;
  $('#offline-detail').hidden = !offlineDetail;

  const agent = selectedAgent();
  const pending = {pick: 'Opening the folder picker…', validate: 'Checking the folder…',
    switch: 'Opening a new chat…', confirm: 'Waiting for your confirmation…'};
  const cliIssue = active && connected && workspaceSupported && agent &&
    (!agent.available ? agent.label + ' is not installed. Install it and sign in to work in a workspace.'
      : agent.models.length || agent.loading ? '' : agent.label + ' isn’t ready. Sign in and load the model list.');
  const cliIncompatible = workspaceIssue?.code?.endsWith('_incompatible') && agent ? agent.label + ' is incompatible. ' : '';
  // The offline card speaks for a lost connection, and the lost-folder card for its error.
  const issue = workspaceIssue?.message && !(!connected && workspaceIssue.code === 'disconnected') &&
    workspaceIssue.message !== workspaceError?.message ? cliIncompatible + workspaceIssue.message : null;
  const problems = [lost ? null : workspaceError?.message, issue,
    !connected ? null : !workspaceSupported ? 'Update Zic to use workspaces.' : cliIssue].filter(Boolean);
  // The open dialog already says that this panel is asking.
  const waiting = workspacePending === 'confirm' && confirmation ? null : pending[workspacePending];
  const notes = [...problems, waiting].filter(Boolean);
  const text = $('#workspace-issue');
  text.textContent = [...new Set(notes)].join('\n');
  text.hidden = !notes.length;
  const needsStorage = state.stateReady === false;
  const retry = $('#workspace-retry');
  retry.textContent = needsStorage ? 'Reload state' : 'Check CLI again';
  retry.hidden = !needsStorage && (!connected || !workspaceSupported || !active || !(cliIssue || cliErrors.has(workspaceIssue?.code)));
  retry.disabled = !needsStorage && locked;
  const notice = $('#workspace-notice');
  notice.classList.toggle('problem', problems.length > 0);
  notice.classList.toggle('pending', Boolean(waiting));
  notice.hidden = !notes.length && retry.hidden;

  const signature = JSON.stringify([workspaces, active?.id, workspaceError, locked, canPick]);
  if (signature === menuSignature) return;
  menuSignature = signature;
  const items = $('#workspace-items');
  const hadFocus = items.contains(document.activeElement);
  items.replaceChildren(...workspaces.map(item => {
    const current = item.id === active?.id;
    const row = el('li', current ? 'workspace-item current' : 'workspace-item');
    const select = el('button', 'workspace-option');
    select.type = 'button';
    select.dataset.workspaceId = item.id;
    select.title = item.path;
    select.disabled = !canPick;
    const column = el('span', 'workspace-text');
    column.append(el('strong', '', item.name), el('span', 'workspace-path', item.path));
    if (current) {
      select.setAttribute('aria-current', 'true');
      column.append(el('span', 'entry-state', workspaceError ? 'Access lost' : 'In use'));
    }
    select.append(icon(current ? workspaceError ? 'alert' : 'check' : 'folder'), column);
    select.addEventListener('click', () => {
      setWorkspaceMenu(false, true);
      send({action: 'workspace.select', id: item.id});
    });
    const remove = el('button', 'workspace-remove icon-button small');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Remove ' + item.name + ' from the list · ' + item.path);
    remove.title = 'Remove from list';
    remove.disabled = locked;
    remove.append(icon('minus'));
    remove.addEventListener('click', () => {
      send({action: 'workspace.remove', id: item.id});
    });
    row.append(select, remove);
    return row;
  }));
  if (!workspaces.length) items.append(el('li', 'menu-empty', 'No saved folders yet. Use the add button to choose one.'));
  if (hadFocus) $('#workspace-toggle').focus();
}

function setWorkspaceMenu(open, restore = false) {
  $('#workspace-list').hidden = $('#workspace-scrim').hidden = !open;
  const toggle = $('#workspace-toggle');
  toggle.setAttribute('aria-expanded', String(open));
  if (open) $('#workspace-close').focus();
  else if (restore) toggle.focus();
}

function showConfirmation(message) {
  setWorkspaceMenu(false);
  sheets.close(false);
  confirmation = message;
  if (panelState) renderWorkspace(panelState);
  const remove = message.action === 'remove';
  // Removal asks only about the chat's own folder and names no target.
  const workspace = remove ? activeWorkspace() ?? chat?.workspace
    : panelState?.workspaces?.find(item => item.id === message.workspaceId);
  $('#workspace-confirm-icon').replaceChildren(icon(remove ? 'trash' : workspace ? 'folder' : 'globe'));
  $('#workspace-confirm-title').textContent = remove ? 'Remove folder' : 'Start a new chat';
  $('#workspace-confirm-text').textContent = remove
    ? 'The folder leaves your saved list and a new browser chat opens. The folder on disk is kept.'
    : workspace ? 'A new chat will open in ' + workspace.name + '. The agent gets full CLI access in this folder.'
      : 'A new browser chat will open. The agent works only in your browser.';
  $('#workspace-confirm-path').textContent = workspace?.path ?? '';
  $('#workspace-confirm-path').hidden = !workspace?.path;
  $('#workspace-accept').textContent = remove ? 'Remove folder' : 'Start new chat';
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
  const status = {closed: 'Tab closed', unsupported: 'Unsupported tab', owned: 'Used by another agent', unavailable: 'No tab available'};
  row.dataset.status = target?.status ?? '';
  value.textContent = (target?.url ?? '').replace(/^https?:\/\//, '');
  value.title = target?.url ?? '';
  value.hidden = !value.textContent;
  $('#target-status').textContent = target ? status[target.status] ?? '' : 'Checking…';
}

function sendBlocked() {
  const agent = selectedAgent();
  return !chat || !connected || workspaceBusy() || Boolean(agent?.workspaceOnly && !chat.workspaceId) ||
    Boolean(chat.workspaceId && (!activeWorkspace() || !panelState?.workspaceSupported || panelState.workspaceError ||
      !panelState.workspaceAgents?.includes(chat.agent) || cliErrors.has(panelState.workspaceIssue?.code) ||
      !agent?.available || !agent.models.length || !Number.isInteger(windowId)));
}

function renderControls() {
  if (!chat) return;
  document.body.classList.toggle('online', connected);
  document.body.classList.toggle('busy', chat.running);
  const status = $('#status-text');
  const waiting = waitingForAnswer();
  status.textContent = waiting ? 'Waiting for your answer' : chat.running ? 'Agent is working…'
    : connected ? 'Connected' : 'Not connected';
  status.classList.toggle('shimmer', chat.running && !waiting);
  const offered = chat.agents.filter(agent => chat.workspaceId
    ? panelState.workspaceAgents?.includes(agent.name) : !agent.workspaceOnly);
  const agents = offered.length ? offered : [{name: chat.agent, label: agentName(chat.agent), models: [{id: chat.model, efforts: []}], available: true}];
  const short = label => {
    const name = label.replace(/ CLI$/, '');
    return narrow.matches ? name.replace(/ Code$/, '') : name;
  };
  fill($('#agent'), agents.map(a => [a.name, short(a.label) + (a.available ? '' : ' (not installed)')]), chat.agent);
  const agent = agents.find(a => a.name === chat.agent) || agents[0];
  // Claude's aliases read better capitalised; Codex slugs are shown as Codex names them.
  fill($('#model'), agent.models.map(m => [m.id, /^[a-z]+$/.test(m.id) ? m.id[0].toUpperCase() + m.id.slice(1) : m.id]), chat.model);
  const model = agent.models.find(m => m.id === chat.model) || agent.models[0];
  const efforts = model?.efforts || [];
  fill($('#effort'), [['', 'Default'], ...efforts.map(e => [e, e])], chat.effort || '');
  $('#effort').title = 'Thinking' + (model?.effort ? ' · default is ' + model.effort : '');
  $('#effort-field').hidden = !efforts.length;
  $('#agent').disabled = workspaceBusy() || Boolean(chat.workspaceId && offered.length < 2);
  $('#model').disabled = $('#effort').disabled = workspaceBusy() || !agent.models.length;
  $('#new').disabled = Boolean(panelState?.stateReady === false || panelState?.workspacePending || chat.workspaceId && chat.running);
  $('#send').hidden = chat.running;
  $('#stop').hidden = !chat.running;
  const blocked = sendBlocked();
  input.disabled = blocked;
  const needsFolder = selectedAgent()?.workspaceOnly && !chat.workspaceId;
  input.placeholder = connected && (workspaceLost() || needsFolder) ? 'Choose a folder to continue'
    : selectedAgent()?.loading && !selectedAgent().models.length ? 'Loading models…'
    : narrow.matches ? 'Ask the agent… / for commands' : 'Ask the agent… Type / for commands';
  $('#send').disabled = blocked || !input.value.trim();
  $('#empty-description').textContent = chat.workspaceId ? 'Give the agent a task in the selected workspace.'
    : 'Ask the agent to work in your browser. You’ll see every action right on the page.';
  for (const chip of document.querySelectorAll('.chip')) {
    chip.hidden = Boolean(chat.workspaceId);
    chip.disabled = blocked;
  }
  renderBlank();
  if (!blocked && input.value.trimStart().startsWith('/')) sheets.requestLibrary();
  renderSlashMenu();
}

function commandSuggestions() {
  const agent = selectedAgent();
  if (!agent) return [];
  const entry = (value, description, complete = false) => ({value, description, complete});
  const value = input.value.trimStart().toLowerCase();
  const argument = value.match(/^\/(model|effort)[ \t]+([^\s]*)$/);
  const levels = () => agent.models.find(m => m.id === chat.model)?.efforts ?? [];
  if (argument) {
    const [, name, prefix] = argument;
    const choices = name === 'model' ? agent.models.map(m => m.id)
      : agent.name !== 'codex' && levels().length ? ['default', ...levels()] : [];
    return choices.filter(choice => choice.toLowerCase().startsWith(prefix)).map(choice =>
      entry('/' + name + ' ' + choice, name === 'model' && choice === chat.model ? 'In use' : ''));
  }
  if (!/^\/[a-z0-9_.-]*$/.test(value)) return [];
  const offered = [];
  if (agent.models.length) offered.push(entry('/model', 'Change model', true));
  if (agent.name !== 'codex' && levels().length) offered.push(entry('/effort', 'Change reasoning effort', true));
  if (agent.name === 'claude') {
    if (agent.available && agent.commands?.includes('compact')) offered.push(entry('/compact', 'Compact the Claude session context'));
    offered.push(entry('/clear', 'Start a new Claude chat'));
  } else if (agent.name === 'codex') {
    offered.push(entry('/status', 'Show the Codex session settings'), entry('/new', 'Start a new Codex chat'));
  } else if (agent.name === 'cursor') {
    offered.push(entry('/new', 'Start a new Cursor chat'), entry('/resume', 'Open a saved chat'),
      entry('/mcp', 'Turn Cursor’s MCP servers on or off'));
  }
  // A skill is only inserted, so the user can add what it should work on.
  offered.push(...sheets.skills().map(skill => entry('/' + skill.name, skill.description, true)));
  // Enter takes the first entry, so a name typed in full comes before longer ones.
  const exact = item => item.value.toLowerCase() === value;
  return offered.filter(item => item.value.toLowerCase().startsWith(value)).sort((a, b) => exact(b) - exact(a));
}

function highlightSlash(scroll = false) {
  for (const [index, option] of [...slashList.children].entries()) {
    option.setAttribute('aria-selected', String(index === slashIndex));
  }
  const selected = slashList.children[slashIndex];
  if (selected) {
    input.setAttribute('aria-activedescendant', selected.id);
    if (scroll) selected.scrollIntoView({block: 'nearest'});
  } else input.removeAttribute('aria-activedescendant');
}

function renderSlashMenu() {
  slashItems = sendBlocked() || slashDismissed ? [] : commandSuggestions();
  slashIndex = Math.min(slashIndex, Math.max(0, slashItems.length - 1));
  const signature = JSON.stringify(slashItems);
  // Streaming updates must not reset the list's scroll position.
  if (signature !== slashSignature) {
    slashSignature = signature;
    slashList.replaceChildren(...slashItems.map((item, index) => {
      const option = el('div', 'slash-option');
      option.id = 'slash-option-' + index;
      option.setAttribute('role', 'option');
      option.title = item.description;
      option.append(el('code', '', item.value), el('span', '', item.description));
      option.addEventListener('mousedown', event => event.preventDefault());
      option.addEventListener('click', () => applySuggestion(item));
      return option;
    }));
  }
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

function insertSkill(name) {
  const rest = input.value.replace(/^\s*\/[A-Za-z0-9][A-Za-z0-9_.-]*(?:\s+|$)/, '');
  input.value = '/' + name + ' ' + rest;
  updateComposer();
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

// Cursor's commands that open a part of the panel.
const sheetCommands = {'/resume': 'history', '/mcp': 'mcp'};
function submit(text) {
  text = text.trim();
  if (!text || sendBlocked()) return;
  const sheet = chat.agent === 'cursor' && sheetCommands[text.toLowerCase()];
  if (sheet) sheets.open(sheet, $('#open-' + sheet));
  else if (!send({action: 'send', text, windowId})) return;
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

sheets.init({send, insert: insertSkill, pickFolder});
$('#composer').addEventListener('submit', event => {
  event.preventDefault();
  if (slashItems.length) applySuggestion(slashItems[slashIndex]);
  else submit(input.value);
});
input.addEventListener('input', () => {
  if (!sendBlocked() && input.value.trimStart().startsWith('/')) sheets.requestLibrary(input.value.trim() === '/');
  updateComposer();
});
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
for (const kind of ['history', 'skills', 'mcp']) $('#open-' + kind).addEventListener('click', event => {
  setWorkspaceMenu(false);
  sheets.open(kind, event.currentTarget);
});
$('#workspace-toggle').addEventListener('click', () => {
  const open = $('#workspace-list').hidden;
  setWorkspaceMenu(open, !open);
});
$('#workspace-close').addEventListener('click', () => setWorkspaceMenu(false, true));
$('#workspace-add').addEventListener('click', () => {
  setWorkspaceMenu(false);
  send({action: 'workspace.pick'});
});
$('#workspace-path-form').addEventListener('submit', event => {
  event.preventDefault();
  const path = $('#workspace-path').value.trim();
  if (!path || !send({action: 'workspace.enter', path})) return;
  $('#workspace-path').value = '';
  setWorkspaceMenu(false, true);
});
$('#workspace-replace').addEventListener('click', () => {
  setWorkspaceMenu(false, true);
  send({action: 'workspace.pick', replaceId: chat.workspaceId});
});
$('#workspace-browser').addEventListener('click', () => {
  setWorkspaceMenu(false, true);
  send({action: 'workspace.select', id: null});
});
$('#lost-pick').addEventListener('click', pickFolder);
$('#lost-browser').addEventListener('click', () => send({action: 'workspace.select', id: null}));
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
narrow.addEventListener('change', renderControls);
connectPort();
input.focus();
