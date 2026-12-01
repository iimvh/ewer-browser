// DOM helpers shared with panel.js, and the History, Skills and MCP bottom sheets. A classic
// script loaded before panel.js. Titles, paths and server details come from disk or agents, so
// they are only ever set as text.
const el = (tag, className = '', text = '') => Object.assign(document.createElement(tag), {className, textContent: text});

const iconPaths = {
  prompt: 'M4 6l4 4-4 4M10.5 14H16', plus: 'M10 4v12M4 10h12', minus: 'M5 10h10',
  compose: 'M9 4H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-4M14.5 3.5l2 2L10 12l-2.5.5.5-2.5z',
  folder: 'M2.5 5.5h5l1.5 2h8.5v8h-15z', folderOpen: 'M2.5 15.5v-10h5l1.5 2h7v2.5M2.5 15.5l2.5-5.5h13l-2.5 5.5z',
  down: 'M5 8l5 5 5-5', right: 'M8 5l5 5-5 5', up: 'M10 16V4M5 9l5-5 5 5', arrowDown: 'M10 4v12M5 11l5 5 5-5',
  stop: 'M6.5 6.5h7v7h-7z', check: 'M4.5 10.5l3.5 3.5 7.5-8', x: 'M5.5 5.5l9 9M14.5 5.5l-9 9',
  globe: 'M10 3a7 7 0 1 0 0 14a7 7 0 1 0 0-14M3 10h14M10 3c-4.5 4-4.5 10 0 14M10 3c4.5 4 4.5 10 0 14',
  alert: 'M10 3.5l7.5 13h-15zM10 8v4M10 14.3v.2', power: 'M10 3v6M6.2 5.5a6 6 0 1 0 7.6 0',
  plug: 'M7 3v4M13 3v4M5 7h10v2a5 5 0 0 1-10 0zM10 14v3', refresh: 'M15.5 8A6 6 0 1 0 16 11M16 4v4h-4',
  spark: 'M10 3l1.7 5.3L17 10l-5.3 1.7L10 17l-1.7-5.3L3 10l5.3-1.7z',
  history: 'M10 6.5V10l2.5 1.8M4 10a6 6 0 1 0 1.8-4.3M4 3.5v3h3',
  search: 'M9 4a5 5 0 1 0 0 10a5 5 0 1 0 0-10M12.8 12.8L16.5 16.5',
  trash: 'M4 6h12M8 6V4h4v2M6 6l.8 10h6.4L14 6', insert: 'M5 14L14 5M7 5h7v7'
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('class', 'icon icon-' + name);
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', iconPaths[name]);
  svg.append(path);
  return svg;
}
// The arrow that follows a suggestion goes after its text; every other icon leads.
for (const node of document.querySelectorAll('[data-icon]')) {
  node[node.dataset.icon === 'right' ? 'append' : 'prepend'](icon(node.dataset.icon));
}

// The worker runs these itself, so a skill with the same name can never be started.
const builtInCommands = new Set(['model', 'effort', 'new', 'clear', 'status', 'compact']);
const cursorCommands = new Set(['model', 'effort', 'new', 'clear', 'resume', 'mcp']);
const agentName = name => ({claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor'})[name] ?? name;
const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');

const sheets = (() => {
  const $ = selector => document.querySelector(selector);
  const dialog = $('#sheet'), list = $('#sheet-list'), query = $('#sheet-query');
  const titles = {history: 'History', skills: 'Skills', mcp: 'MCP servers'};
  const footers = {
    history: 'Opening a chat restores its agent, model and workspace.',
    skills: 'Insert adds the command to your message. Edit skills in their folders, then rescan.',
    mcp: 'Ewer Browser tools are always on. Switches apply to your next message. Turned-on servers can be used while the agent reads web pages. Edit servers in their config file, then rescan.'
  };
  const cursorFooter = 'Switches change Cursor’s own setting for this folder, also in its terminal. Servers that are on run without asking, even while the agent reads web pages. Servers from Cursor plugins are not listed here.';
  const taken = () => state?.chat.agent === 'cursor' ? cursorCommands : builtInCommands;
  let api, state = null, connected = false, requested = null;
  let kind = null, opener = null, scope = 'workspace', confirming = null, painted = '';
  // Expanded rows survive rebuilds and rescans.
  const openTools = new Set(), openDetails = new Set();

  const locked = () => Boolean(state?.chat.running || state?.workspacePending || state?.stateReady === false);

  // The library the worker holds, only when it belongs to the chat's agent and workspace.
  function library() {
    const found = state?.library;
    return found && found.status !== 'idle' && found.agent === state.chat.agent &&
      (found.workspaceId ?? null) === (state.chat.workspaceId ?? null) ? found : null;
  }
  // Asks once per agent and workspace until the worker answers; `retry` also reloads after an error.
  function requestLibrary(retry = false) {
    if (!connected || !state?.librarySupported) return;
    const found = library();
    if (found && !(retry && found.status === 'error')) return;
    const key = state.chat.agent + '|' + state.chat.workspaceId;
    if (!found && requested === key) return;
    if (api.send({action: 'library.refresh'})) requested = key;
  }
  // What `/name` can start, resolved the way the worker does: workspace first, built-ins win.
  function skills() {
    const found = library();
    if (!connected || found?.status !== 'ready') return [];
    const names = new Set();
    return found.skills.filter(s => s.scope === 'global' || found.workspaceStatus.status === 'ok')
      .sort((a, b) => (a.scope === 'global') - (b.scope === 'global'))
      .filter(s => !taken().has(s.name.toLowerCase()) && !names.has(s.name) && names.add(s.name));
  }

  function button(className, label, focus, onClick, iconName) {
    const node = el('button', className, label);
    node.type = 'button';
    if (focus) node.dataset.focus = focus;
    if (iconName) node.prepend(icon(iconName));
    node.addEventListener('click', onClick);
    return node;
  }
  function stateView(iconName, title, text, action) {
    const node = el('div', 'sheet-state');
    const tile = el('span', 'state-icon');
    tile.append(icon(iconName));
    node.append(tile, el('h3', '', title));
    if (text) node.append(el('p', '', text));
    if (action) node.append(action);
    return node;
  }
  // Updates arrive often while a turn streams, so the list is rebuilt only when what it shows
  // changed, keeping scroll position and focus.
  function paint(signature, build) {
    const next = JSON.stringify(signature);
    if (next === painted) return;
    painted = next;
    const scroll = list.scrollTop;
    const focus = list.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
    list.replaceChildren(...build());
    list.scrollTop = scroll;
    if (focus == null) return;
    const target = [...list.querySelectorAll('[data-focus]')].find(node => node.dataset.focus === focus && !node.disabled);
    (target ?? $('#sheet-close')).focus({preventScroll: true});
  }

  function when(time, day) {
    const date = new Date(time);
    if (day !== 'Earlier') return date.toLocaleTimeString('en-US', {hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
    const year = date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
    return date.toLocaleDateString('en-US', {month: 'short', day: 'numeric', year});
  }
  function dayOf(time) {
    const day = new Date();
    if (new Date(time).toDateString() === day.toDateString()) return 'Today';
    day.setDate(day.getDate() - 1);
    return new Date(time).toDateString() === day.toDateString() ? 'Yesterday' : 'Earlier';
  }
  function focusEntry(key) {
    [...list.querySelectorAll('[data-focus]')].find(node => node.dataset.focus === key)?.focus();
  }
  function chatRow(entry, day, busy) {
    const row = el('div', entry.current ? 'chat-item current' : 'chat-item');
    const text = el('span', 'chat-text');
    if (confirming === entry.id) {
      row.classList.add('confirming');
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', 'Delete ' + entry.title);
      text.append(el('strong', '', 'Delete this chat?'),
        el('small', '', entry.current ? 'A new chat opens in its place.' : entry.title));
      const cancel = button('ghost', 'Cancel', 'cancel:' + entry.id, () => {
        confirming = null;
        render();
        focusEntry('delete:' + entry.id);
      });
      const accept = button('primary confirm-delete', 'Delete', 'confirm:' + entry.id, () => {
        if (!api.send({action: 'history.delete', id: entry.id})) return;
        confirming = null;
        query.focus();
        render();
      });
      accept.disabled = busy;
      row.append(text, cancel, accept);
      return row;
    }
    const open = button('chat-open', '', 'open:' + entry.id, () => {
      if (entry.current || api.send({action: 'history.open', id: entry.id})) close();
    });
    open.disabled = busy;
    open.title = entry.title;
    const place = entry.workspaceId ? entry.workspaceName ?? 'Unavailable folder' : 'Browser';
    text.append(el('strong', '', entry.title),
      el('small', '', [agentName(entry.agent), place, when(entry.updatedAt, day)].join(' · ')));
    open.append(icon(entry.workspaceId ? 'folder' : 'globe'), text);
    const remove = button('icon-button chat-delete', '', 'delete:' + entry.id, () => {
      confirming = entry.id;
      render();
      focusEntry('cancel:' + entry.id);
    }, 'trash');
    remove.title = 'Delete chat';
    remove.setAttribute('aria-label', 'Delete ' + entry.title);
    remove.disabled = busy;
    row.append(open);
    if (entry.current) row.append(el('span', 'tag', 'Current'));
    row.append(remove);
    return row;
  }
  function renderHistory() {
    const entries = state?.history ?? [];
    if (!entries.some(entry => entry.id === confirming)) confirming = null;
    const needle = query.value.trim().toLowerCase();
    const found = entries.filter(entry => entry.title.toLowerCase().includes(needle));
    const busy = locked();
    $('#sheet-search').hidden = false;
    $('#sheet-lock').textContent = busy && entries.length ? 'Chats can be opened or deleted when the current work finishes.' : '';
    paint(['history', found, needle, busy, confirming, new Date().toDateString()], () => {
      if (!entries.length) return [stateView('history', 'No chats yet', 'A chat appears here after you send a message.')];
      if (!found.length) return [stateView('search', 'No matching chats', 'Try another title.')];
      let group;
      return found.flatMap(entry => {
        const day = dayOf(entry.updatedAt);
        const row = chatRow(entry, day, busy);
        if (day === group) return [row];
        group = day;
        return [el('h3', 'group-label', day), row];
      });
    });
  }

  function skillRow(skill, found) {
    const row = el('div', 'skill-item');
    const text = el('div', 'skill-text');
    text.append(el('code', '', '/' + skill.name));
    if (skill.description) text.append(el('p', '', skill.description));
    row.title = skill.path;
    const builtIn = taken().has(skill.name.toLowerCase());
    if (builtIn) text.append(el('small', '', 'A built-in command uses this name.'));
    else if (skill.scope === 'global' && found.workspaceStatus.status === 'ok' &&
        found.skills.some(s => s.scope === 'workspace' && s.name === skill.name)) {
      text.append(el('small', '', 'The workspace skill with this name runs instead.'));
    }
    const insert = button('icon-button insert', '', 'insert:' + skill.id, () => {
      const back = opener;
      close(false);
      api.insert(skill.name);
      // A running turn disables the composer, so focus goes back where it came from.
      if (document.activeElement !== $('#input')) back?.focus();
    }, 'insert');
    insert.title = 'Insert /' + skill.name;
    insert.setAttribute('aria-label', 'Insert /' + skill.name);
    insert.disabled = builtIn;
    row.append(text, insert);
    return row;
  }

  // Cursor's servers show the state Cursor reports, and its switch changes that state.
  const cursorStates = {ready: ['connected', 'On · ready'], loading: ['checking', 'On · starting'],
    needs_auth: ['unchecked', 'On · sign in with Cursor'], error: ['failed', 'On · failed to start'],
    disabled: ['off', 'Off'], needs_approval: ['off', 'Off · not approved yet'], unknown: ['off', 'State unknown']};

  function cursorCard(server, busy) {
    const [status, label] = server.pending ? ['checking', 'Saving…'] : cursorStates[server.state] ?? cursorStates.unknown;
    const card = el('div', 'server');
    Object.assign(card.dataset, {id: server.id, status});
    const head = el('div', 'server-row');
    const tile = el('span', 'server-icon');
    tile.append(icon(status === 'failed' ? 'alert' : 'plug'));
    const text = el('div', 'server-text');
    text.append(el('strong', '', server.name), el('code', '', server.summary));
    const toggle = button('switch', '', 'switch:' + server.id, () =>
      api.send({action: 'mcp.toggle', id: server.id, fingerprint: server.fingerprint, enabled: !server.enabled}));
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-checked', String(server.enabled));
    toggle.setAttribute('aria-label', 'Turn on ' + server.name);
    const folder = Boolean(state.chat.workspaceId);
    toggle.disabled = busy || server.pending || !folder || !server.supported && !server.enabled;
    toggle.title = !folder ? 'Choose a workspace to change this.' : busy ? 'Locked while work is in progress'
      : server.supported ? '' : server.reason ?? 'This server is not supported.';
    head.append(tile, text, toggle);
    const line = el('div', 'server-status');
    const open = openDetails.has(server.id);
    const details = button('link', open ? 'Hide details' : 'Details', 'details:' + server.id, () => {
      if (!openDetails.delete(server.id)) openDetails.add(server.id);
      render();
    });
    details.setAttribute('aria-expanded', String(open));
    line.append(el('span', 'dot'), el('span', status === 'checking' ? 'label shimmer' : 'label', label), details);
    card.append(head, line);
    if (!server.supported && server.reason) card.append(el('p', 'server-reason', server.reason));
    if (open) {
      const detail = el('div', 'server-detail');
      detail.append(el('code', '', server.detail), el('small', '', 'From ' + server.source));
      card.append(detail);
    }
    return card;
  }

  function serverCard(server, found, busy) {
    if (found.agent === 'cursor') return cursorCard(server, busy);
    const probe = server.enabled ? server.probe : null;
    const status = !server.supported ? 'unsupported' : server.changed ? 'changed'
      : !server.enabled ? 'off' : probe?.state ?? 'on';
    const tools = probe?.tools ?? [];
    const labels = {unsupported: 'Not supported', changed: 'Changed since you turned it on', off: 'Off', on: 'On',
      checking: 'Checking…', failed: 'Failed to start', unchecked: 'On · checked by the agent',
      connected: 'Connected · ' + plural(tools.length, 'tool')};
    const card = el('div', 'server');
    Object.assign(card.dataset, {id: server.id, status});
    const head = el('div', 'server-row');
    const tile = el('span', 'server-icon');
    tile.append(icon(['failed', 'changed'].includes(status) ? 'alert' : 'plug'));
    const text = el('div', 'server-text');
    text.append(el('strong', '', server.name), el('code', '', server.summary));
    const unavailable = server.scope === 'workspace' && found.workspaceStatus.status !== 'ok';
    const toggle = button('switch', '', 'switch:' + server.id, () =>
      api.send({action: 'mcp.toggle', id: server.id, fingerprint: server.fingerprint, enabled: !server.enabled}));
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-checked', String(server.enabled));
    toggle.setAttribute('aria-label', 'Turn on ' + server.name);
    toggle.disabled = !server.supported || busy || unavailable && !server.enabled;
    toggle.title = !server.supported ? server.reason ?? 'This server is not supported.'
      : busy ? 'Locked while work is in progress' : unavailable ? 'The workspace folder is unavailable.' : '';
    head.append(tile, text, toggle);

    const line = el('div', 'server-status');
    line.append(el('span', 'dot'), el('span', status === 'checking' ? 'label shimmer' : 'label', labels[status]));
    const disclosure = (set, name, closed, opened) => {
      const node = button('link', set.has(server.id) ? opened : closed, name + ':' + server.id, () => {
        if (!set.delete(server.id)) set.add(server.id);
        render();
      });
      node.setAttribute('aria-expanded', String(set.has(server.id)));
      return node;
    };
    // A changed definition is shown without asking, so it is reviewed before it runs again.
    if (status !== 'changed') line.append(disclosure(openDetails, 'details', 'Details', 'Hide details'));
    if (status === 'connected' && tools.length) line.append(disclosure(openTools, 'tools', 'View tools', 'Hide tools'));
    if (status === 'failed') {
      const retry = button('link', 'Retry', 'retry:' + server.id, () => api.send({action: 'mcp.retry', id: server.id}));
      line.append(retry);
    }
    // Its switch shows off, but the saved choice is still reported each turn until removed.
    if (server.changed) {
      const off = button('link', 'Turn off', 'off:' + server.id, () =>
        api.send({action: 'mcp.toggle', id: server.id, fingerprint: server.fingerprint, enabled: false}));
      off.disabled = busy;
      line.append(off);
    }
    card.append(head, line);
    if (status === 'unsupported' && server.reason) card.append(el('p', 'server-reason', server.reason));
    if (status === 'failed' && probe.message) card.append(el('pre', 'server-error', probe.message));
    if (status === 'connected' && openTools.has(server.id)) card.append(el('pre', 'server-tools', tools.join('\n')));
    if (status === 'changed' || openDetails.has(server.id)) {
      const detail = el('div', 'server-detail');
      detail.append(el('code', '', server.detail), el('small', '', 'From ' + server.source));
      card.append(detail);
    }
    return card;
  }

  function renderLibrary() {
    const found = library();
    const supported = Boolean(state?.librarySupported);
    const ready = connected && supported && found?.status === 'ready';
    const here = ready && scope === 'workspace';
    const noWorkspace = here && (!state.chat.workspaceId || found.workspaceStatus.status === 'none');
    const broken = here && !noWorkspace && found.workspaceStatus.status === 'error';
    const browsing = ready && !noWorkspace;
    const items = ready ? found[kind].filter(item => item.scope === scope) : [];
    const path = browsing ? found.sources?.[kind]?.[scope] : null;
    const needle = kind === 'skills' ? query.value.trim().toLowerCase() : '';
    const busy = locked();
    const canPick = connected && Boolean(state?.workspaceSupported) && !busy;

    $('#sheet-refresh').disabled = !connected || !supported || found?.status === 'loading';
    $('#sheet-tabs').hidden = !ready;
    for (const tab of $('#sheet-tabs').children) {
      tab.setAttribute('aria-pressed', String(tab.dataset.scope === scope));
      tab.lastElementChild.textContent = ready ? found[kind].filter(item => item.scope === tab.dataset.scope).length : '';
    }
    $('#sheet-source').hidden = !path;
    $('#sheet-source').lastElementChild.textContent = path ?? '';
    $('#sheet-source').title = path ?? '';
    $('#sheet-search').hidden = !(browsing && kind === 'skills');
    $('#sheet-foot').hidden = !browsing;
    const refused = browsing && kind === 'mcp' && !busy ? found.mcpNotice ?? '' : '';
    $('#sheet-lock').textContent = browsing && kind === 'mcp' && busy ? 'Switches are locked while work is in progress.' : refused;
    $('#sheet-lock').classList.toggle('refused', Boolean(refused));

    paint([kind, scope, connected, supported, found && [found.status, found.error, found.workspaceStatus, found.problems,
      found.skills, found.mcp], needle, busy, canPick, [...openTools], [...openDetails], state?.chat.workspaceId], () => {
      if (!connected) return [stateView('plug', 'Not connected', 'Connect to read skills and MCP servers on this computer.',
        button('primary', 'Connect', 'connect', () => api.send({action: 'connect'}), 'power'))];
      if (!supported) return [stateView('alert', 'Update needed', 'Update Ewer Browser to see local skills and MCP servers.')];
      if (!found || found.status === 'loading') {
        const loading = el('div', 'sheet-loading');
        loading.setAttribute('role', 'status');
        loading.append(el('span', 'loading-line'), el('p', 'shimmer', 'Reading from this computer…'));
        return [loading];
      }
      if (found.status === 'error') return [stateView('alert', 'Could not read the library', found.error,
        button('primary', 'Try again', 'rescan', () => api.send({action: 'library.refresh'}), 'refresh'))];
      const choose = label => {
        const node = button('primary', label, 'pick', () => api.pickFolder(), 'plus');
        node.disabled = !canPick;
        return node;
      };
      if (noWorkspace) return [stateView('folder', 'No workspace selected',
        'Choose a folder to see its skills and MCP servers. Global ones are still available.', choose('Choose folder'))];
      const problems = found.problems.filter(p => p.kind === kind && p.scope === scope).map(problem => {
        const node = el('div', 'problem');
        const text = el('div');
        text.append(el('code', '', problem.path), el('p', '', problem.message));
        node.append(icon('alert'), text);
        return node;
      });
      if (broken) return [stateView('alert', 'Folder unavailable',
        found.workspaceStatus.error?.message ?? 'Could not read this folder.', choose('Choose folder again')), ...problems];
      const shown = items.filter(item => (item.name + ' ' + (item.description ?? '')).toLowerCase().includes(needle));
      const rows = shown.map(item => kind === 'skills' ? skillRow(item, found) : serverCard(item, found, busy));
      if (!items.length) rows.push(kind === 'skills'
        ? stateView('spark', 'No skills found', 'Add a skill folder with a SKILL.md file, then rescan.')
        : stateView('plug', 'No MCP servers found', 'Add a server to the config file, then rescan.'));
      else if (!rows.length) rows.push(stateView('search', 'No matching skills', 'Try another name.'));
      return [...problems, ...rows];
    });
  }

  function render() {
    if (!kind) return;
    $('#sheet-sub').textContent = kind === 'history' ? 'Saved in this Chrome profile'
      : 'For ' + agentName(state?.chat.agent ?? 'claude') + ' · read from this computer';
    $('#sheet-foot').textContent = kind === 'mcp' && state?.chat.agent === 'cursor' ? cursorFooter : footers[kind];
    if (kind === 'history') renderHistory();
    else renderLibrary();
  }

  function finish(restore) {
    const back = opener;
    kind = null;
    opener = null;
    back?.setAttribute('aria-expanded', 'false');
    if (dialog.open) dialog.close();
    if (restore) back?.focus();
  }
  function close(restore = true) {
    if (kind) finish(restore);
  }
  function open(next, from) {
    if (dialog.open) return;
    kind = next;
    opener = from;
    confirming = null;
    painted = '';
    query.value = '';
    query.placeholder = next === 'history' ? 'Search chats' : 'Search skills';
    query.setAttribute('aria-label', query.placeholder);
    dialog.dataset.kind = next;
    $('#sheet-title').textContent = titles[next];
    $('#sheet-refresh').hidden = next === 'history';
    $('#sheet-tabs').hidden = $('#sheet-source').hidden = true;
    $('#sheet-foot').hidden = false;
    list.replaceChildren();
    from.setAttribute('aria-expanded', 'true');
    dialog.showModal();
    if (next !== 'history') requestLibrary(true);
    render();
    list.scrollTop = 0;
    (next !== 'mcp' && !$('#sheet-search').hidden ? query : $('#sheet-close')).focus();
  }

  function update(nextState, online) {
    state = nextState;
    connected = online;
    if (!connected || !state.librarySupported || library()) requested = null;
    if (kind && kind !== 'history') requestLibrary();
    render();
  }

  $('#sheet-close').addEventListener('click', () => close());
  $('#sheet-refresh').addEventListener('click', () => api.send({action: 'library.refresh'}));
  query.addEventListener('input', () => { list.scrollTop = 0; render(); });
  for (const tab of $('#sheet-tabs').children) tab.addEventListener('click', () => {
    scope = tab.dataset.scope;
    render();
    list.scrollTop = 0;
  });
  // Clicks on the scrim land on the dialog itself, above its box.
  dialog.addEventListener('click', event => {
    if (event.target === dialog && event.clientY < dialog.getBoundingClientRect().top) close();
  });
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (!confirming) return close();
    const id = confirming;
    confirming = null;
    render();
    focusEntry('delete:' + id);
  });
  // Chrome can close a modal dialog on its own (a repeated Escape, for example).
  dialog.addEventListener('close', () => { if (!dialog.open) close(); });

  return {init: value => { api = value; }, open, close, update, requestLibrary, skills};
})();
