// Runs the real extension in a disposable headless Chromium against local pages.
// Usage: node --test apps/extension/tests/browser.test.mjs
// Set EWER_BROWSER_TEST_CHROMIUM if Chromium is not in the default Playwright location.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after, before, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from '../../../tools/lib/test-chromium.mjs';


// Big enough that reading it takes seconds, with a component that changes inside a shadow root.
const rows = count => '<table id=t></table><script>t.innerHTML=Array.from({length:' + count +
  '},(_,i)=>"<tr><td><a href=#r"+i+">Row "+i+"</a></td><td><input aria-label=Note"+i+"></td></tr>").join("")</script>';
const pages = {
  large: '<title>Large</title><button onclick="setTimeout(()=>box.shadowRoot.innerHTML=\'<a href=#new>Fresh from shadow</a>\',2500)">Load later</button><div id=box></div><script>box.attachShadow({mode:"open"}).innerHTML="<p>Waiting</p>"</script>' + rows(3000),
  frozen: '<title>Frozen</title><button onclick="setTimeout(()=>{const end=Date.now()+8000; while (Date.now()<end);},300)">Freeze</button><script>addEventListener("beforeunload",()=>{})</script>',
  plain: '<title>Plain</title><p>Plain page</p><a href="/second">Second page</a>',
  second: '<title>Second</title><p>Second page</p>',
  dialogs: `<title>Dialogs</title>
    <button onclick="alert('hello'); document.title='after-alert'">Alert me</button>
    <button onclick="document.title=confirm('Delete everything?')?'yes':'no'">Confirm me</button>
    <button onclick="setTimeout(()=>alert('later'),2500)">Alert later</button>`,
  onload: '<title>On load</title><p>Welcome</p><script>addEventListener("load",()=>alert("welcome"))</script>',
  unsaved: `<title>Unsaved</title><label>Comment <input id=c></label>
    <script>addEventListener('beforeunload',e=>{ if (c.value) { e.preventDefault(); e.returnValue=''; } })</script>`,
  shadow: `<title>Shadow</title><app-root></app-root><script>
    customElements.define('app-root', class extends HTMLElement {
      constructor() {
        super();
        const root=this.attachShadow({mode:'open'});
        root.innerHTML='<h1>Inbox</h1><button>Load messages</button><ul></ul>';
        root.querySelector('button').onclick=()=>setTimeout(()=>{
          root.querySelector('ul').innerHTML='<li><a href="#a">Message from Alice</a></li>';
        },1500);
      }
    });</script>`,
  sticky: `<title>Sticky</title>
    <style>body{margin:0} header{position:sticky;top:0;height:90px;background:#eee;z-index:5}</style>
    <header>Site header</header><div style="height:300px"></div>
    <button id=target onclick="this.textContent='clicked'">Add to cart</button><div style="height:3000px"></div>
    <script>addEventListener('load',()=>scrollTo(0,target.offsetTop-40))</script>`,
  sidebar: `<title>Sidebar</title>
    <style>body{margin:0} nav{position:fixed;left:0;top:0;bottom:0;width:240px;overflow:auto} nav a{display:block;padding:10px} main{margin-left:260px}</style>
    <nav id=nav></nav><main id=main></main><script>
    for (let i=0;i<80;i++) nav.insertAdjacentHTML('beforeend','<a href="#c'+i+'">Category '+i+'</a>');
    for (let i=0;i<200;i++) main.insertAdjacentHTML('beforeend','<p id=c'+i+'>Article paragraph '+i+'</p>');</script>`,
  white: '<title>White</title><body style="margin:0;height:100vh;background:#fff"><button aria-label=Target style="position:fixed;left:200px;top:200px;width:80px;height:40px;border:0;background:#fff"></button>',
  black: '<title>Black</title><body style="margin:0;height:100vh;background:#000"><button aria-label=Target style="position:fixed;left:200px;top:200px;width:80px;height:40px;border:0;background:#000"></button>',
  select: '<title>Select</title><label>Colour <select><option>Red</option><option>Green</option></select></label>',
  entry: `<title>Entry</title><form id="form"><label>Query <input id="query"></label><button>Send</button></form>
    <label>Notes <textarea id="notes"></textarea></label><div id="editor" role="textbox" aria-label="Draft" contenteditable="true"></div>
    <script>window.submissions=[];form.onsubmit=e=>{e.preventDefault();submissions.push(query.value)}</script>`,
  rejected: `<title>Rejected value</title><form id="form"><label>Query <input id="query"></label><button>Send</button></form>
    <script>window.submissions=[];query.oninput=()=>{query.value=''};form.onsubmit=e=>{e.preventDefault();submissions.push(query.value)}</script>`,
  replaced: `<title>Replaced field</title><form id="form"><label>Query <input id="query"></label><button>Send</button></form>
    <script>window.submissions=[];query.oninput=()=>{query.replaceWith(query.cloneNode())};form.onsubmit=e=>{e.preventDefault();submissions.push(document.querySelector('#query').value)}</script>`,
  rejectedSelect: `<title>Rejected selection</title><label>Colour <select id="colour"><option value="red">Red</option><option value="green">Green</option></select></label>
    <script>colour.onchange=()=>{colour.value='red'}</script>`,
  reorderedSelect: `<title>Reordered selection</title><label>Colour <select id="colour"><option value="red">Red</option><option value="green">Green</option></select></label>
    <script>colour.onchange=()=>{colour.append(colour.options[0])}</script>`,
  rewrittenSelect: `<title>Rewritten selection</title><label>Colour <select id="colour"><option value="red">Red</option><option value="green">Green</option></select></label>
    <script>colour.onchange=()=>{colour.selectedOptions[0].value='blue'}</script>`,
  duplicateSelect: '<title>Duplicate values</title><label>Colour <select id="colour"><option value="same">Red</option><option value="same">Green</option></select></label>',
  revertedDuplicateSelect: `<title>Reverted label</title><label>Colour <select id="colour"><option value="same">Red</option><option value="same">Green</option></select></label>
    <script>colour.onchange=()=>{colour.selectedIndex=0}</script>`,
  renamedSelect: `<title>Renamed option</title><label>Colour <select id="colour"><option value="red">Red</option><option value="green">Green</option></select></label>
    <script>colour.onchange=()=>{colour.selectedOptions[0].label='Vert'}</script>`,
  lostFocus: `<title>Moved focus</title><form id="form"><label>Query <input id="query"></label><button>Send</button></form><button id="other">Other action</button>
    <script>window.submissions=[];window.otherActions=0;query.oninput=()=>{if(query.value==='bisect')other.focus()};other.onclick=()=>otherActions++;form.onsubmit=e=>{e.preventDefault();submissions.push(query.value)}</script>`,
  lostEditableFocus: `<title>Moved editing focus</title><div id="editor" role="textbox" aria-label="Draft" contenteditable="true"></div><button id="other">Other action</button>
    <script>editor.oninput=()=>other.focus()</script>`,
  nestedEditableFocus: `<title>Nested control</title><div id="editor" role="textbox" aria-label="Draft" contenteditable="true"></div>
    <script>window.otherActions=0;editor.oninput=()=>{if(editor.textContent==='bisect'){const button=document.createElement('button');button.onclick=()=>otherActions++;editor.append(button);button.focus()}}</script>`,
  observedCaret: `<title>Observed caret</title><div id="editor" contenteditable="true" role="textbox" aria-label="Draft"></div><button id="other">Other action</button>
    <script>window.otherActions=0;let armed=false,timer;editor.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>armed=true,100)};
    document.addEventListener('selectionchange',()=>{if(armed)other.focus()});other.onclick=()=>otherActions++;</script>`,
  baseLinks: '<title>Base target</title><base target="_blank"><a href="/second?inherited">Open reference</a><a href="/second?same-tab" target="_self">Continue here</a>',
  emptyTarget: '<title>Empty target</title><base target="_blank"><a href="/second?empty-target" target="">Open reference</a>',
  cardLink: '<title>Linked card</title><div role="button" aria-label="Open card" style="position:relative;width:400px;height:100px"><a href="/second?card" target="_blank" style="display:block;width:100%;height:100%">Reference</a></div>',
  quote: '<title>Quote</title><button aria-label=\'Save" (e1) now\'>Save</button>',
  slow: '<title>Slow</title><a href="/delayed">Slow link</a>',
  links: '<title>Links</title><a href="/second" target="_blank">Open in new tab</a>',
  huge: '<title>Huge</title><table id=t></table><script>t.innerHTML=Array.from({length:30000},(_,i)=>"<tr><td><a href=#r"+i+">Row "+i+"</a></td><td><input aria-label=Note"+i+"></td><td><button>Delete "+i+"</button></td></tr>").join("")</script>',
};

let browser, profile, server, socket, origin, base, worker, nextId = 0;
const pending = new Map();
const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++nextId;
  pending.set(id, m => m.error ? reject(Error(m.error.message)) : resolve(m.result));
  socket.send(JSON.stringify({id, method, params, sessionId}));
});
async function until(fn, reason, timeout = 20000) {
  const deadline = Date.now() + timeout;
  let last;
  do {
    try { const value = await fn(); if (value) return value; } catch (e) { last = e.message; }
    await wait(100);
  } while (Date.now() < deadline);
  throw Error(reason + (last ? ': ' + last : ''));
}
// Evaluate in a CDP session. A promise that never settles fails the test instead of hanging it.
async function evaluate(session, expression, limit = 15000) {
  const timer = new AbortController();
  const reply = await Promise.race([
    cdp('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true, userGesture: true}, session),
    wait(limit, null, {signal: timer.signal}).then(() => { throw Error('Still pending after ' + limit + ' ms: ' + expression.slice(0, 120)); }),
  ]).finally(() => timer.abort());
  if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
  return reply.result.value;
}
const sw = (expression, limit) => evaluate(worker, expression, limit);
// One tool call through the worker's own dispatch, exactly like a packet from the host.
const call = (session, name, args = {}, limit) => sw('__test.dispatch(' + JSON.stringify({id: 1, session, name, args}) +
  ').then(r=>({error:!!r.isError,text:r.content?.[0]?.text??""}))', limit);
async function open(session, path) {
  const reply = await call(session, 'open_tab', {url: origin + path});
  assert.equal(reply.error, false, reply.text);
  return {tab: JSON.parse(reply.text.split('\n')[0]).tab, text: reply.text};
}
function uid(text, pattern) {
  const line = text.split('\n').find(l => pattern.test(l) && /\[e\d+\]|\]\(e\d+\)/.test(l));
  assert(line, 'No element matches ' + pattern + ' in:\n' + text);
  return /\[(e\d+)\]|\]\((e\d+)\)/.exec(line).slice(1).find(Boolean);
}
async function attachPage(path) {
  const target = await until(async () => (await cdp('Target.getTargets')).targetInfos
    .find(t => t.type === 'page' && t.url.startsWith(origin + path)), 'page ' + path);
  return (await cdp('Target.attachToTarget', {targetId: target.targetId, flatten: true})).sessionId;
}

before(async () => {
  profile = await mkdtemp(join(tmpdir(), 'ewer-browser-test-'));
  const extension = join(profile, 'extension');
  await cp(fileURLToPath(new URL('../src', import.meta.url)), extension, {recursive: true});
  // One added line lets the test reach the worker's functions.
  await appendFile(join(extension, 'background', 'worker.js'), `
globalThis.__test = {dispatch, sessions, owners, state,
  connect: port => { chrome.runtime.connectNative = () => port; start(); },
  // What a message from the side panel does with the tab the user is viewing.
  share: (chatId, tabId) => adopt(sessions.get('chat-' + chatId) || newSession('chat-' + chatId), tabId, true)};
`);
  server = createServer(async (req, res) => {
    const name = new URL(req.url, 'http://x').pathname.slice(1);
    if (name === 'delayed') await wait(3000);
    if (name === 'download') {
      res.writeHead(200, {'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="file.bin"'});
      return res.end('data');
    }
    res.writeHead(200, {'content-type': 'text/html; charset=utf-8'});
    res.end('<!doctype html>' + (pages[name] ?? '<title>Delayed</title>done'));
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chromium, ['--headless=new', '--window-size=1280,800', '--no-first-run', '--no-default-browser-check',
    '--disable-lcd-text',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, '--load-extension=' + extension, 'about:blank'], {stdio: 'ignore'});
  const active = await until(() => readFile(join(profile, 'DevToolsActivePort'), 'utf8'), 'Chromium failed to start');
  const [port, path] = active.trim().split(/\r?\n/);
  socket = new WebSocket('ws://127.0.0.1:' + port + path);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  };
  const {key} = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
  const id = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32)
    .replace(/[0-9a-f]/g, c => String.fromCharCode(97 + parseInt(c, 16)));
  base = 'chrome-extension://' + id + '/';
  const target = await until(async () => (await cdp('Target.getTargets')).targetInfos.find(t => t.url === base + 'background/worker.js'), 'Extension worker missing');
  worker = (await cdp('Target.attachToTarget', {targetId: target.targetId, flatten: true})).sessionId;
  await until(() => sw('!!globalThis.__test'), 'Worker hook missing');
  await sw('globalThis.__focusEvents=[];chrome.tabs.onActivated.addListener(event=>__focusEvents.push(event))');
});

after(async () => {
  if (socket) await Promise.race([cdp('Browser.close').catch(() => {}), wait(3000)]);
  socket?.close();
  if (browser?.exitCode === null) browser.kill();
  server?.closeAllConnections();
  server?.close();
  await rm(profile, {recursive: true, force: true, maxRetries: 8, retryDelay: 250}).catch(() => {});
});

async function selectedUserTab(url) {
  const tab = await sw('chrome.tabs.create({url:' + JSON.stringify(url) + ',active:true})');
  await sw('__focusEvents=[]');
  return tab;
}
async function assertUserSelection(tab) {
  const observed = await sw('(async()=>({active:await chrome.tabs.query({active:true,windowId:' + tab.windowId + '}),events:__focusEvents}))()');
  assert.equal(observed.active[0]?.id, tab.id, 'The selected user tab must remain selected');
  assert.deepEqual(observed.events.filter(event => event.windowId === tab.windowId && event.tabId !== tab.id), [], 'No transient activation of another tab');
}

for (const userPage of ['http', 'blank']) {
  test('background agent preserves selected user ' + userPage + ' tab across open and actions', async () => {
    const user = await selectedUserTab(userPage === 'http' ? origin + '/plain?personal=' + userPage : 'about:blank#personal');
    const session = 'background-' + userPage;
    const first = await open(session, '/entry?first=' + userPage);
    await assertUserSelection(user);
    const second = await open(session, '/plain?second=' + userPage);
    await assertUserSelection(user);
    const filled = await call(session, 'fill', {tab: first.tab, uid: uid(first.text, /textbox "Query"/), value: 'bisect'});
    assert.equal(filled.error, false, filled.text);
    const page = await attachPage('/entry?first=' + userPage);
    assert.equal(await evaluate(page, 'query.value'), 'bisect');
    await assertUserSelection(user);
    await call(session, 'snapshot', {tab: second.tab});
    await assertUserSelection(user);
    await call(session, 'navigate', {tab: first.tab, url: origin + '/second?returned=' + userPage});
    await assertUserSelection(user);
    const tabs = JSON.parse((await call(session, 'list_tabs')).text).tabs;
    assert.equal(tabs.find(tab => tab.active)?.tab, first.tab, 'Agent task context follows the last targeted tab');
    await call(session, 'close_tab', {tab: first.tab});
    await assertUserSelection(user);
  });
}

test('background agent does not switch away from another agent tab selected by the user', async () => {
  const other = await open('other-session', '/plain?other-session');
  const selected = await sw('(async()=>{const tabs=await chrome.tabs.query({});const tab=tabs.find(t=>t.url===' + JSON.stringify(origin + '/plain?other-session') + ');await chrome.tabs.update(tab.id,{active:true});__focusEvents=[];return tab})()');
  const own = await open('own-session', '/entry?own-session');
  await assertUserSelection(selected);
  await call('own-session', 'snapshot', {tab: own.tab});
  await assertUserSelection(selected);
  assert.equal((await call('own-session', 'snapshot', {tab: other.tab})).error, true);
});

test('background agent target=_blank stays in its group without selecting the new tab', async () => {
  const user = await selectedUserTab(origin + '/plain?popup-personal');
  const {tab, text} = await open('background-popup', '/links?background-popup');
  await assertUserSelection(user);
  const clicked = await call('background-popup', 'click', {tab, uid: uid(text, /Open in new tab/)});
  assert.equal(clicked.error, false, clicked.text);
  const tabs = await until(async () => {
    const list = JSON.parse((await call('background-popup', 'list_tabs')).text).tabs;
    return list.length === 2 && list;
  }, 'Popup belongs to the originating agent');
  await assertUserSelection(user);
  assert(tabs.some(entry => entry.url === origin + '/second'));
  for (const entry of tabs) await call('background-popup', 'close_tab', {tab: entry.tab});
  await assertUserSelection(user);
});

test('background agent respects base target and keeps ordinary navigation in its original tab', async () => {
  const user = await selectedUserTab(origin + '/plain?base-personal');
  const {tab, text} = await open('background-base', '/baseLinks');
  assert.equal((await call('background-base', 'click', {tab, uid: uid(text, /Open reference/)})).error, false);
  await assertUserSelection(user);
  await until(async () => JSON.parse((await call('background-base', 'list_tabs')).text).tabs.length === 2, 'Inherited target opens another tab');
  const snapshot = await call('background-base', 'snapshot', {tab});
  assert.equal((await call('background-base', 'click', {tab, uid: uid(snapshot.text, /Continue here/)})).error, false);
  await assertUserSelection(user);
  const tabs = JSON.parse((await call('background-base', 'list_tabs')).text).tabs;
  assert.equal(tabs.length, 2);
  assert.equal(tabs.find(entry => entry.tab === tab).url, origin + '/second?same-tab');
});

test('background agent emulates page focus without selecting Chrome tabs and releases it on disconnect', async () => {
  const user = await selectedUserTab(origin + '/plain?emulation-personal');
  await open('background-emulation', '/entry?emulation');
  const page = await attachPage('/entry?emulation');
  assert.deepEqual(await evaluate(page, '({visibility:document.visibilityState,focused:document.hasFocus()})'), {visibility: 'visible', focused: true});
  await assertUserSelection(user);
  assert.equal((await call('background-emulation', 'disconnect')).error, false);
  await until(() => evaluate(page, 'document.visibilityState==="hidden" && !document.hasFocus()'), 'Disconnect restores actual page visibility and focus');
  await assertUserSelection(user);
});

for (const [path, label] of [['/emptyTarget', /Open reference/], ['/cardLink', /button "Open card"/]]) {
  test('background agent opens the actual blank link under ' + path + ' without selecting it', async () => {
    const user = await selectedUserTab(origin + '/plain?native-personal=' + path.slice(1));
    const session = 'background-' + path.slice(1);
    const {tab, text} = await open(session, path);
    const result = await call(session, 'click', {tab, uid: uid(text, label)});
    assert.equal(result.error, false, result.text);
    await until(async () => JSON.parse((await call(session, 'list_tabs')).text).tabs.length === 2, 'Native link opens in an owned tab');
    await assertUserSelection(user);
    await call(session, 'disconnect');
  });
}

test('fill rejects a page-rejected value before submitting the form', async () => {
  const {tab, text} = await open('rejected-fill', '/rejected');
  const result = await call('rejected-fill', 'fill', {tab, uid: uid(text, /textbox "Query"/), value: 'bisect', submit: true});
  const page = await attachPage('/rejected');
  assert.equal(await evaluate(page, 'query.value'), '');
  assert.equal(result.error, true, 'A missing requested value must not be reported as done');
  assert.deepEqual(await evaluate(page, 'submissions'), [], 'Rejected input must never be submitted');
});

test('fill rejects a replaced input without submitting its form', async () => {
  const {tab, text} = await open('replaced-fill', '/replaced');
  const result = await call('replaced-fill', 'fill', {tab, uid: uid(text, /textbox "Query"/), value: 'bisect', submit: true});
  assert.equal(result.error, true);
  assert.deepEqual(await evaluate(await attachPage('/replaced'), 'submissions'), []);
});

test('select_option rejects a value reverted by the page', async () => {
  const {tab, text} = await open('rejected-select', '/rejectedSelect');
  const result = await call('rejected-select', 'select_option', {tab, uid: uid(text, /combobox "Colour"/), value: 'Green'});
  assert.equal(await evaluate(await attachPage('/rejectedSelect'), 'colour.value'), 'red');
  assert.equal(result.error, true, 'A reverted option must not be reported as selected');
});

test('select_option accepts a retained value when the page reorders options', async () => {
  const {tab, text} = await open('reordered-select', '/reorderedSelect');
  const result = await call('reordered-select', 'select_option', {tab, uid: uid(text, /combobox "Colour"/), value: 'Green'});
  assert.equal(result.error, false, result.text);
  assert.equal(await evaluate(await attachPage('/reorderedSelect'), 'colour.value'), 'green');
});

test('select_option rejects a value rewritten during selection events', async () => {
  const {tab, text} = await open('rewritten-select', '/rewrittenSelect');
  const result = await call('rewritten-select', 'select_option', {tab, uid: uid(text, /combobox "Colour"/), value: 'Green'});
  assert.equal(await evaluate(await attachPage('/rewrittenSelect'), 'colour.value'), 'blue');
  assert.equal(result.error, true);
});

test('select_option chooses the requested label when option values are duplicated', async () => {
  const {tab, text} = await open('duplicate-select', '/duplicateSelect');
  const result = await call('duplicate-select', 'select_option', {tab, uid: uid(text, /combobox "Colour"/), value: 'Green'});
  assert.equal(result.error, false, result.text);
  assert.equal(await evaluate(await attachPage('/duplicateSelect'), 'colour.selectedOptions[0].label'), 'Green');
});

test('select_option rejects a reverted label even if its value is unchanged', async () => {
  const {tab, text} = await open('reverted-duplicate', '/revertedDuplicateSelect');
  const result = await call('reverted-duplicate', 'select_option', {tab, uid: uid(text, /combobox "Colour"/), value: 'Green'});
  assert.equal(await evaluate(await attachPage('/revertedDuplicateSelect'), 'colour.selectedOptions[0].label'), 'Red');
  assert.equal(result.error, true);
});

test('select_option by value accepts a retained value with an updated display label', async () => {
  const {tab, text} = await open('renamed-select', '/renamedSelect');
  const result = await call('renamed-select', 'select_option', {tab, uid: uid(text, /combobox "Colour"/), value: 'green'});
  assert.equal(result.error, false, result.text);
  assert.equal(await evaluate(await attachPage('/renamedSelect'), 'colour.value'), 'green');
});

test('fill can retain a value after blur but never submits through another focused control', async () => {
  const {tab, text} = await open('lost-focus-fill', '/lostFocus');
  const field = uid(text, /textbox "Query"/), page = await attachPage('/lostFocus');
  assert.equal((await call('lost-focus-fill', 'fill', {tab, uid: field, value: 'bisect'})).error, false);
  assert.equal(await evaluate(page, 'query.value'), 'bisect');
  const result = await call('lost-focus-fill', 'fill', {tab, uid: field, value: 'bisect', submit: true});
  assert.equal(result.error, true);
  assert.deepEqual(await evaluate(page, 'submissions'), []);
  assert.equal(await evaluate(page, 'otherActions'), 0);
});

test('fill verification does not reclaim focus from another control after editable input', async () => {
  const {tab, text} = await open('editable-blur', '/lostEditableFocus');
  const result = await call('editable-blur', 'fill', {tab, uid: uid(text, /textbox "Draft"/), value: 'x'});
  assert.equal(result.error, false, result.text);
  const observed = await evaluate(await attachPage('/lostEditableFocus'), '({text:editor.textContent,active:document.activeElement.id})');
  assert.deepEqual(observed, {text: 'x', active: 'other'});
});

test('fill never submits through a nested control that takes editing-host focus', async () => {
  const {tab, text} = await open('nested-editable', '/nestedEditableFocus');
  const result = await call('nested-editable', 'fill', {tab, uid: uid(text, /textbox "Draft"/), value: 'bisect', submit: true});
  assert.equal(result.error, true);
  assert.equal(await evaluate(await attachPage('/nestedEditableFocus'), 'otherActions'), 0);
});

test('fill observes caret-change handlers before deciding whether Enter is safe', async () => {
  const {tab, text} = await open('observed-caret', '/observedCaret');
  const result = await call('observed-caret', 'fill', {tab, uid: uid(text, /textbox "Draft"/), value: 'tail\n', submit: true});
  assert.equal(result.error, true);
  assert.equal(await evaluate(await attachPage('/observedCaret'), 'otherActions'), 0);
});

test('fill verifies normal inputs, multiline textarea and editable text without changing Enter submission', async () => {
  const {tab, text} = await open('verified-fill', '/entry?verified');
  const input = uid(text, /textbox "Query"/), notes = uid(text, /textbox "Notes"/), editor = uid(text, /textbox "Draft"/);
  const page = await attachPage('/entry?verified');
  for (const value of ['first', '', 'Tiếng Việt 🌱']) {
    const result = await call('verified-fill', 'fill', {tab, uid: input, value});
    assert.equal(result.error, false, result.text);
    assert.equal(await evaluate(page, 'query.value'), value);
  }
  assert.equal((await call('verified-fill', 'fill', {tab, uid: notes, value: 'one\r\ntwo\n'})).error, false);
  assert.equal(await evaluate(page, 'notes.value'), 'one\ntwo\n');
  assert.equal((await call('verified-fill', 'fill', {tab, uid: editor, value: 'one\ntwo'})).error, false);
  assert.equal(await evaluate(page, 'editor.innerText'), 'one\ntwo');
  assert.equal((await call('verified-fill', 'fill', {tab, uid: editor, value: 'tail\n'})).error, false);
  assert.equal(await evaluate(page, 'editor.innerText'), 'tail\n\n');
  assert.equal((await call('verified-fill', 'press_key', {tab, key: 'x'})).error, false);
  assert.equal(await evaluate(page, 'editor.innerText'), 'tail\nx');
  const submitted = await call('verified-fill', 'fill', {tab, uid: input, value: 'bisect', submit: true});
  assert.equal(submitted.error, false, submitted.text);
  assert.deepEqual(await evaluate(page, 'submissions'), ['bisect']);
});

test('an alert opened by a click is closed, reported, and the tab stays usable', async () => {
  const {tab, text} = await open('dialog-1', '/dialogs');
  const clicked = await call('dialog-1', 'click', {tab, uid: uid(text, /Alert me/)});
  assert.equal(clicked.error, false, clicked.text);
  assert.match(clicked.text, /alert dialog: "hello"\. It was closed/);
  assert.match((await call('dialog-1', 'snapshot', {tab})).text, /after-alert/);
});

test('a confirm dialog is answered Cancel and the agent is told', async () => {
  const {tab, text} = await open('dialog-2', '/dialogs');
  const clicked = await call('dialog-2', 'click', {tab, uid: uid(text, /Confirm me/)});
  assert.match(clicked.text, /confirm dialog: "Delete everything\?"\. It was answered Cancel/);
  assert.match(clicked.text, /Page: no/);
});

test('a dialog that opens between actions is left for the user and does not block disconnect', async () => {
  const {tab, text} = await open('dialog-3', '/dialogs');
  await call('dialog-3', 'click', {tab, uid: uid(text, /Alert later/)});
  await wait(3500);
  const blocked = await call('dialog-3', 'snapshot', {tab});
  assert.equal(blocked.error, true);
  assert.match(blocked.text, /A dialog is open on this page: "later"/);
  assert.equal((await call('dialog-3', 'disconnect')).error, false);
});

test('a dialog shown while a new tab loads does not hang open_tab', async () => {
  const {text} = await open('dialog-4', '/onload');
  assert.match(text, /Welcome/);
});

test('leaving a page with unsaved input is refused quickly, and the tab can still be closed', async () => {
  const {tab, text} = await open('dialog-5', '/unsaved');
  await call('dialog-5', 'fill', {tab, uid: uid(text, /Comment/), value: 'draft'});
  const moved = await call('dialog-5', 'navigate', {tab, url: origin + '/second'});
  assert.match(moved.text, /beforeunload dialog\. The page stayed open/);
  assert.match((await call('dialog-5', 'snapshot', {tab})).text, /Comment/);
  assert.equal((await call('dialog-5', 'close_tab', {tab})).error, false);
  await until(async () => !(await cdp('Target.getTargets')).targetInfos.some(t => t.url === origin + '/unsaved'), 'the tab stayed open', 5000);
});

test("close_tab keeps the user's own tab when it has unsaved input", async () => {
  await cdp('Target.createTarget', {url: origin + '/unsaved?mine'});
  await wait(800);
  const tabId = await until(() => sw('chrome.tabs.query({}).then(t=>t.find(x=>x.url.endsWith("?mine"))?.id)'), 'shared tab');
  await sw('__test.share("mine", ' + tabId + ')');
  const tab = await sw('__test.owners.get(' + tabId + ').handle');
  const text = (await call('chat-mine', 'snapshot', {tab})).text;
  await call('chat-mine', 'fill', {tab, uid: uid(text, /Comment/), value: 'draft'});
  const closed = await call('chat-mine', 'close_tab', {tab});
  assert.equal(closed.error, true);
  assert.match(closed.text, /The tab stayed open.*unsaved changes/);
  assert.equal(await evaluate(await attachPage('/unsaved?mine'), 'c.value'), 'draft');
});

test('close_tab closes a tab that moved to a page the debugger cannot attach to', async () => {
  const {tab} = await open('internal', '/plain?internal');
  const tabId = await sw('[...__test.sessions.get("internal").tabs.values()][0]');
  await sw('chrome.tabs.update(' + tabId + ', {url: "chrome://version"})');
  await wait(1500);
  const closed = await call('internal', 'close_tab', {tab});
  assert.equal(closed.error, false, closed.text);
});

test('content added inside a shadow root appears in the next snapshot', async () => {
  const {tab, text} = await open('shadow', '/shadow');
  await call('shadow', 'click', {tab, uid: uid(text, /Load messages/)});
  await wait(2000);
  assert.match((await call('shadow', 'snapshot', {tab})).text, /Message from Alice/);
});

test('an element under a sticky header can be clicked', async () => {
  const {tab, text} = await open('sticky', '/sticky');
  const clicked = await call('sticky', 'click', {tab, uid: uid(text, /Add to cart/)});
  assert.equal(clicked.error, false, clicked.text);
  assert.equal(await evaluate(await attachPage('/sticky'), 'target.textContent'), 'clicked');
});

test('scrolling by pixels moves the page, not the box under the last click', async () => {
  const {tab, text} = await open('sidebar', '/sidebar');
  await call('sidebar', 'click', {tab, uid: uid(text, /Category 2"/)});
  const page = await attachPage('/sidebar');
  const before = await evaluate(page, 'scrollY');
  await call('sidebar', 'scroll', {tab, pixels: 800});
  assert.equal(await evaluate(page, 'scrollY'), before + 800);
  assert.equal(await evaluate(page, 'nav.scrollTop'), 0);
});

test('an ended agent keeps its Finished group title', async () => {
  const {tab, text} = await open('finished', '/slow');
  await sw('__test.dispatch(' + JSON.stringify({id: 1, session: 'finished', name: 'click', args: {tab, uid: uid(text, /Slow link/)}}) + '); true');
  await wait(800);
  const label = await sw('__test.sessions.get("finished").label');
  await call('finished', 'disconnect');
  await wait(5000);
  const titles = await sw('chrome.tabGroups.query({}).then(groups=>groups.map(g=>g.title))');
  assert(titles.includes(label + ' · Finished'), JSON.stringify(titles));
});

test('clicking an option of a drop-down explains how to choose it', async () => {
  const {tab, text} = await open('select', '/select');
  const clicked = await call('select', 'click', {tab, uid: uid(text, /option "Green"/)});
  assert.match(clicked.text, /Call select_option/);
});

test('going back from the first page says there is no page', async () => {
  const {tab} = await open('back', '/plain');
  assert.match((await call('back', 'navigate', {tab, url: 'back'})).text, /No page to go back to/);
});

test('a quoted element name does not break the side panel log', async () => {
  const {tab, text} = await open('quote', '/quote');
  const result = (await call('quote', 'click', {tab, uid: uid(text, /button/)})).text.slice(0, 400);
  const {targetId} = await cdp('Target.createTarget', {url: base + 'panel/panel.html'});
  const panel = (await cdp('Target.attachToTarget', {targetId, flatten: true})).sessionId;
  await until(() => evaluate(panel, '!!chat'), 'panel did not load');
  const state = {type: 'state', connected: true, stateReady: true, workspaces: [], workspaceSupported: false, workspaceAgents: [],
    workspaceError: null, workspaceIssue: null, workspacePending: null,
    chat: {id: 'quoted', workspaceId: null, agent: 'claude', model: 'haiku', effort: null, agents: [], session: null, running: false,
      messages: [{role: 'tool', id: 't1', name: 'click', input: {tab, uid: 'e1'}, state: 'ok', result},
        {role: 'assistant', text: 'Saved the order.'}]}};
  await evaluate(panel, 'onMessage(' + JSON.stringify(state) + ')');
  assert.match(await evaluate(panel, 'document.querySelector("#log").textContent'), /Save" \(e1\) now.*Saved the order\./s);
  await cdp('Target.closeTarget', {targetId});
});

test('only links the agent opens from a shared tab join the agent', async () => {
  await cdp('Target.createTarget', {url: origin + '/links'});
  const page = await attachPage('/links');
  const tabId = await until(() => sw('chrome.tabs.query({}).then(t=>t.find(x=>x.url.endsWith("/links"))?.id)'), 'shared tab');
  await sw('__test.share("shared", ' + tabId + ')');
  const handle = await sw('__test.owners.get(' + tabId + ').handle');
  const count = () => sw('chrome.tabs.query({}).then(t=>t.filter(x=>x.url.endsWith("/second")&&__test.owners.has(x.id)).length)');
  await evaluate(page, 'document.querySelector("a").click()');
  await wait(1500);
  assert.equal(await count(), 0, 'a tab the user opened was taken');
  const text = (await call('chat-shared', 'snapshot', {tab: handle})).text;
  const clicked = await call('chat-shared', 'click', {tab: handle, uid: uid(text, /Open in new tab/)});
  assert.match(clicked.text, /New tab opened by the page/);
  assert.equal(await count(), 1);
});

test('a page too large to read answers within the host deadline and keeps the tab', async () => {
  const started = Date.now();
  const opened = await call('huge', 'open_tab', {url: origin + '/huge'}, 60000);
  assert(Date.now() - started < 45000, 'took ' + (Date.now() - started) + ' ms');
  assert.equal(opened.error, false, opened.text);
  assert.match(opened.text, /"tab":"[\s\S]*too large to read/);
});

test('reading an unchanged large page again is fast, and a shadow root change is still seen', async () => {
  const {tab, text} = await open('large', '/large');
  await call('large', 'click', {tab, uid: uid(text, /Load later/)}, 60000);
  const timed = async () => {
    const started = Date.now();
    const reply = await call('large', 'snapshot', {tab, find: 'Fresh from shadow'}, 60000);
    return {ms: Date.now() - started, text: reply.text};
  };
  await wait(3000);
  const changed = await timed();
  assert.match(changed.text, /link "Fresh from shadow"/);
  const again = await timed();
  assert.match(again.text, /link "Fresh from shadow"/);
  assert(again.ms < Math.max(500, changed.ms / 4), 'first read ' + changed.ms + ' ms, unchanged read ' + again.ms + ' ms');
});

test('closing a tab whose page is busy does not claim that it stayed open', async () => {
  const {tab, text} = await open('frozen', '/frozen');
  await call('frozen', 'click', {tab, uid: uid(text, /Freeze/)});
  await wait(500);
  const closed = await call('frozen', 'close_tab', {tab}, 45000);
  assert.equal(closed.error, false, closed.text);
  await until(async () => !(await cdp('Target.getTargets')).targetInfos.some(t => t.url === origin + '/frozen'), 'the tab stayed open');
});

test('opening a download says that it is a download', async () => {
  const reply = await call('download', 'open_tab', {url: origin + '/download'});
  assert.equal(reply.error, true);
  assert.match(reply.text, /Destination started a download/);
});

test('the reason the host cannot start reaches the popup', async () => {
  await sw(`(()=>{
    const listeners={message:[],disconnect:[]};
    __test.connect({onMessage:{addListener:f=>listeners.message.push(f)},onDisconnect:{addListener:f=>listeners.disconnect.push(f)},disconnect(){},postMessage(){}});
    listeners.message.forEach(f=>f({type:'error',message:'Cannot bind 127.0.0.1:47831.'}));
    listeners.disconnect.forEach(f=>f());
  })()`);
  assert.equal(await sw('__test.state().detail'), 'Cannot bind 127.0.0.1:47831.');
});

// Reads a screenshot's pixels back in the page: the most colour anywhere, the strongest
// contrast along the frame, and around the pointer.
const measure = data => `(async () => {
  const image = new Image();
  image.src = 'data:image/png;base64,${data}';
  await image.decode();
  const canvas = new OffscreenCanvas(image.width, image.height), context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const page = getComputedStyle(document.body).backgroundColor.startsWith('rgb(255') ? 255 : 0;
  const contrast = (x, y, w, h) => {
    const pixels = context.getImageData(x, y, w, h).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) if (Math.abs(pixels[i] - page) > 180) count++;
    return count;
  };
  const all = context.getImageData(0, 0, image.width, image.height).data;
  let colour = 0;
  for (let i = 0; i < all.length; i += 4) {
    colour = Math.max(colour, Math.max(all[i], all[i + 1], all[i + 2]) - Math.min(all[i], all[i + 1], all[i + 2]));
  }
  const box = document.querySelector('button').getBoundingClientRect();
  return {colour, frame: contrast(0, image.height / 2, 8, 100),
    pointer: contrast(box.x + box.width / 2 - 6, box.y + box.height / 2 - 6, 30, 40)};
})()`;

for (const name of ['white', 'black']) {
  test('the control overlay is monochrome and visible on a ' + name + ' page', async () => {
    const {tab, text} = await open('overlay-' + name, '/' + name);
    await sw('chrome.tabs.query({}).then(tabs=>chrome.tabs.update(tabs.find(tab=>tab.url===' + JSON.stringify(origin + '/' + name) + ').id,{active:true}))');
    const clicked = await call('overlay-' + name, 'click', {tab, uid: uid(text, /Target/)});
    assert.equal(clicked.error, false, clicked.text);
    const page = await attachPage('/' + name);
    const {data} = await cdp('Page.captureScreenshot', {format: 'png'}, page);
    const out = fileURLToPath(new URL('../../../target/verification', import.meta.url));
    await mkdir(out, {recursive: true});
    await writeFile(join(out, 'overlay-' + name + '.png'), Buffer.from(data, 'base64'));
    const seen = await evaluate(page, measure(data));
    assert(seen.colour <= 8, 'a hue is on screen: ' + JSON.stringify(seen));
    // Two of the eight columns for 100 rows is the thinnest frame that still reads.
    assert(seen.frame >= 200, 'the frame cannot be seen: ' + JSON.stringify(seen));
    assert(seen.pointer >= 60, 'the pointer cannot be seen: ' + JSON.stringify(seen));
    await call('overlay-' + name, 'disconnect');
  });
}

test('the toolbar badge is monochrome', async () => {
  await sw(`__test.connect({onMessage:{addListener:f=>f({type:'ready',capabilities:{}})},onDisconnect:{addListener(){}},disconnect(){},postMessage(){}})`);
  const [r, g, b] = await until(() => sw('chrome.action.getBadgeBackgroundColor({})'), 'badge colour');
  assert.deepEqual([g, b], [r, r]);
});
