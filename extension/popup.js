const toggle = document.querySelector('#toggle');
const chat = document.querySelector('#chat');
const descriptions = {
  Connected: 'Agents can open and control pages in their own tab group.',
  Offline: 'Connect so agents can use new tabs in this Chrome profile.',
  Connecting: 'Starting Ewer Browser on this computer…'
};
let status;
let pending = false;
async function refresh(action = 'status') {
  if (pending) return;
  pending = true;
  try {
    const s = await chrome.runtime.sendMessage({action});
    status = s.status;
    document.body.classList.toggle('connected', status === 'Connected');
    document.body.classList.toggle('connecting', status === 'Connecting');
    document.querySelector('#status').textContent = status === 'Offline' ? 'Not connected' : status;
    document.querySelector('#connection-pill span').textContent = status === 'Connected' ? 'Online' : status;
    document.querySelector('#detail').textContent = s.detail || descriptions[status];
    const sessions = s.sessions || [];
    document.querySelector('#session-group').hidden = !sessions.length;
    document.querySelector('#sessions').replaceChildren(...sessions.map(agent => {
      const row = document.createElement('li'), avatar = document.createElement('span'), content = document.createElement('span');
      const label = document.createElement('strong'), text = document.createElement('small');
      avatar.className = 'avatar'; avatar.setAttribute('aria-hidden', 'true');
      const words = agent.label.trim().split(/\s+/);
      avatar.textContent = (words[0][0] + (words[1] && words[1].toUpperCase() !== 'CLI' ? words[1][0] : words[0].slice(-1))).toUpperCase();
      content.className = 'session-text'; label.textContent = agent.label;
      text.textContent = agent.count + (agent.count === 1 ? ' tab · ' : ' tabs · ') + agent.activity;
      content.append(label, text); row.append(avatar, content); return row;
    }));
    const offline = status === 'Offline';
    // Only the label changes, so the button keeps its icon.
    toggle.querySelector('span').textContent = offline ? 'Connect this profile' : 'Disconnect';
    toggle.className = offline ? 'primary' : 'ghost';
    chat.className = status === 'Connected' ? 'primary' : 'secondary';
    // The main action comes first. Moving the other button leaves focus where it was clicked.
    if ((offline ? toggle.nextElementSibling : toggle.previousElementSibling) !== chat) toggle[offline ? 'after' : 'before'](chat);
    toggle.disabled = false;
  } catch (error) {
    document.querySelector('#detail').textContent = error.message;
  } finally { pending = false; }
}
toggle.addEventListener('click', () => refresh(status === 'Offline' ? 'connect' : 'stop'));
refresh();
setInterval(refresh, 600);
// sidePanel.open needs the user's click, so resolve the window id before it.
let windowId;
chrome.windows.getCurrent().then(w => { windowId = w.id; });
const chatError = text => {
  const note = document.querySelector('#chat-error');
  note.querySelector('span').textContent = text;
  note.hidden = false;
};
chat.addEventListener('click', () => {
  if (!chrome.sidePanel?.open) {
    chatError("Chrome hasn't loaded the side panel permission. Open chrome://extensions and click Reload on Ewer Browser.");
    return;
  }
  chrome.sidePanel.open({windowId}).then(() => window.close(), e => chatError(e.message));
});
