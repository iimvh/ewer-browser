const toggle = document.querySelector('#toggle');
const descriptions = {
  Connected: 'Agent có thể mở và thao tác trong nhóm tab riêng.',
  Offline: 'Kết nối để agent dùng các tab mới trong profile Chrome này.',
  Connecting: 'Đang mở chương trình Browser Kernel trên máy…'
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
    document.querySelector('#status').textContent = ({Connected:'Đã kết nối', Offline:'Chưa kết nối', Connecting:'Đang kết nối'})[status];
    document.querySelector('#detail').textContent = s.detail || descriptions[status];
    document.querySelector('#sessions').replaceChildren(...s.sessions.map(agent => {
      const row = document.createElement('li'), label = document.createElement('strong'), text = document.createElement('small');
      label.textContent = agent.label;
      text.textContent = agent.count + ' tab · ' + (agent.activity === 'Ready' ? 'Sẵn sàng' : agent.activity);
      row.append(label, text);
      return row;
    }));
    toggle.textContent = status === 'Offline' ? 'Kết nối profile này' : 'Ngắt kết nối';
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
  note.textContent = text;
  note.hidden = false;
};
document.querySelector('#chat').addEventListener('click', () => {
  if (!chrome.sidePanel?.open) {
    chatError('Chrome chưa nạp quyền side panel. Mở chrome://extensions và bấm Reload ở Browser Kernel.');
    return;
  }
  chrome.sidePanel.open({windowId}).then(() => window.close(), e => chatError(e.message));
});
