// Checks the ewer-servo process over its stdio protocol, headless, against a local test page.
//
// Usage: node tests/servo/verify-servo.mjs [path to ewer-servo]
// Build it first with apps/servo/build.cmd --release. No network: the page is served on 127.0.0.1.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';

const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const exe = process.argv[2] ?? resolve(repo, 'apps/servo/target/release/ewer-servo' + (process.platform === 'win32' ? '.exe' : ''));
assert.ok(existsSync(exe), `ewer-servo not found at ${exe}; build it with apps/servo/build.cmd --release`);
const DOM_SCRIPT = readFileSync(resolve(repo, 'crates/browser/scripts/servo_dom.js'), 'utf8');

const PAGES = {
  '/': `<!doctype html><title>Servo test</title>
    <h1>Hello</h1>
    <button id="b" style="position:absolute;left:20px;top:80px;width:120px;height:40px"
      onclick="this.textContent='clicked '+(++window.clicks)">Press</button>
    <input id="t" style="position:absolute;left:20px;top:140px;width:200px;height:30px">
    <a id="next" href="/next" style="position:absolute;left:20px;top:200px">Next</a>
    <a id="pop" href="/next" target="_blank" style="position:absolute;left:120px;top:200px">Popup</a>
    <script>window.clicks = 0;</script>`,
  '/next': `<!doctype html><title>Next page</title><p>Second</p>`,
  '/form': `<!doctype html><title>Form page</title>
    <header><nav aria-label="Site"><a href="/next">Home</a></nav></header>
    <main>
      <h1>Sign up</h1>
      <p>Read the <a href="/next">terms</a> first.</p>
      <form aria-label="Account">
        <label for="mail">Email</label> <input id="mail" type="email" placeholder="you@example.com" required>
        <label><input type="checkbox" id="news" checked> Newsletter</label>
        <select id="plan"><option>Free</option><option selected>Pro</option></select>
        <button type="submit" disabled>Create</button>
      </form>
      <div id="tile" style="cursor:pointer;width:50px;height:20px" onclick="1">Open tile</div>
      <div style="display:none"><button>Hidden</button></div>
      <img src="data:," alt="Logo">
    </main>`,
};
const server = createServer((req, res) => {
  const page = PAGES[req.url];
  res.writeHead(page ? 200 : 404, {'content-type': 'text/html; charset=utf-8'});
  res.end(page ?? 'missing');
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}`;

const child = spawn(exe, ['--headless'], {stdio: ['pipe', 'pipe', 'pipe']});
let stderr = '';
child.stderr.on('data', d => { stderr += d; });
const pending = new Map();
const events = [];
const waiters = [];
createInterface({input: child.stdout}).on('line', line => {
  const msg = JSON.parse(line);
  if ('id' in msg) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    if (!p) return;
    if (msg.error !== undefined) p.reject(new Error(msg.error));
    else p.resolve(msg.ok ?? null);
    return;
  }
  // An event goes to the first waiter that wants it, or else is kept for a later `event()`.
  const w = waiters.find(w => w.test(msg));
  if (w) { waiters.splice(waiters.indexOf(w), 1); w.resolve(msg); } else events.push(msg);
});

let next = 1;
function call(type, fields = {}, ms = 20000) {
  const id = next++;
  child.stdin.write(JSON.stringify({id, type, ...fields}) + '\n');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${type} timed out`)); }, ms);
    pending.set(id, {resolve: v => { clearTimeout(timer); resolve(v); }, reject: e => { clearTimeout(timer); reject(e); }});
  });
}
function event(test, ms = 20000, label = 'event') {
  const seen = events.find(test);
  if (seen) { events.splice(events.indexOf(seen), 1); return Promise.resolve(seen); }
  return new Promise((resolve, reject) => {
    const w = {test, resolve: v => { clearTimeout(timer); resolve(v); }};
    const timer = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); reject(new Error(`${label} timed out`)); }, ms);
    waiters.push(w);
  });
}
const loaded = (tab, path) => event(e => e.event === 'load_complete' && e.tab === tab && e.url === base + path, 20000, `load of ${path}`);
const js = (tab, script) => call('evaluate', {tab, script});
/// Navigate and wait for this load, not one still buffered from an earlier navigation.
async function go(tab, path) {
  for (let i = events.length - 1; i >= 0; i--) if (events[i].tab === tab && events[i].event === 'load_complete') events.splice(i, 1);
  await call('navigate', {tab, url: base + path});
  await loaded(tab, path);
}
/// Wait until `read()` gives `want`; on timeout, say what it gave last.
const until = async (read, want, label, ms = 5000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await read();
    if (v === want) return v;
    if (Date.now() > end) throw new Error(`${label}: wanted ${JSON.stringify(want)}, got ${JSON.stringify(v)}`);
    await new Promise(r => setTimeout(r, 50));
  }
};
const steps = [];
async function step(name, fn) {
  const t = Date.now();
  await fn();
  steps.push(`ok ${name} (${Date.now() - t} ms)`);
  console.log(steps.at(-1));
}

try {
  await step('ready', () => event(e => e.event === 'ready', 30000, 'ready'));

  let tab;
  await step('open and load', async () => {
    ({tab} = await call('open', {url: base + '/'}));
    await loaded(tab, '/');
    const state = await call('state', {tab});
    assert.equal(state.title, 'Servo test');
    assert.equal(state.loading, false);
    await new Promise(r => setTimeout(r, 500));
    assert.equal(events.filter(e => e.event === 'load_complete' && e.tab === tab).length, 0, 'one load_complete per load');
  });

  await step('evaluate returns JSON values', async () => {
    assert.deepEqual(await js(tab, '({n: 1 + 1, s: document.title, a: [true, null]})'), {n: 2, s: 'Servo test', a: [true, null]});
    await assert.rejects(js(tab, 'throw new Error("boom")'), /Script failed/);
  });

  await step('mouse click at an element', async () => {
    const r = await js(tab, 'JSON.stringify(document.getElementById("b").getBoundingClientRect())');
    const box = JSON.parse(r);
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    for (const action of ['move', 'down', 'up']) await call('mouse', {tab, action, x, y});
    await until(() => js(tab, 'window.clicks'), 1, 'click');
  });

  await step('focus, insert text and keys', async () => {
    await js(tab, 'document.getElementById("t").focus()');
    const value = () => js(tab, 'document.getElementById("t").value');
    await call('insert_text', {tab, text: 'héllo'});
    await until(value, 'héllo', 'insert text');
    await call('key', {tab, key: '!'});
    await until(value, 'héllo!', 'key');
    await call('key', {tab, key: 'Backspace'});
    await until(value, 'héllo', 'backspace');
    await assert.rejects(call('key', {tab, key: 'NoSuchKey'}), /Unknown key/);
  });

  await step('dialogs are reported and answered', async () => {
    const reply = js(tab, 'confirm("Sure?") ? "yes" : "no"');
    const d = await event(e => e.event === 'dialog' && e.tab === tab, 10000, 'dialog');
    assert.deepEqual([d.kind, d.message], ['confirm', 'Sure?']);
    await call('dialog', {tab, accept: true});
    await event(e => e.event === 'dialog_closed' && e.tab === tab, 5000, 'dialog closed');
    assert.equal(await reply, 'yes');
    const prompt = js(tab, 'prompt("Name?", "x")');
    await event(e => e.event === 'dialog' && e.kind === 'prompt', 10000, 'prompt');
    await call('dialog', {tab, accept: true, text: 'Ann'});
    assert.equal(await prompt, 'Ann');
    await assert.rejects(call('dialog', {tab, accept: true}), /No dialog/);
  });

  await step('screenshot is a JPEG of the viewport', async () => {
    const {jpeg} = await call('screenshot', {tab});
    const bytes = Buffer.from(jpeg, 'base64');
    assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff]);
    // The baseline frame header holds the height, then the width.
    const frame = bytes.indexOf(Buffer.from([0xff, 0xc0]));
    assert.ok(frame > 0, 'no frame header');
    assert.equal(bytes.readUInt16BE(frame + 7), 1280);
    assert.equal(bytes.readUInt16BE(frame + 5), 800);
  });

  await step('navigate, back and forward', async () => {
    await go(tab, '/next');

    await call('history', {tab, delta: -1});
    await until(async () => (await call('state', {tab})).url, base + '/', 'back');
    assert.equal((await call('state', {tab})).forward, true);
    await call('history', {tab, delta: 1});
    await until(async () => (await call('state', {tab})).url, base + '/next', 'forward');
    await assert.rejects(call('history', {tab, delta: 1}), /No page to go forward/);
  });

  await step('a page opens a tab of its own', async () => {
    await go(tab, '/');

    await js(tab, 'document.getElementById("pop").click()');
    const opened = await event(e => e.event === 'opened', 10000, 'opened');
    assert.notEqual(opened.tab, tab);
    assert.equal(opened.opener, tab);
    await until(async () => (await call('state', {tab: opened.tab})).url, base + '/next', 'popup load');
    await call('close', {tab: opened.tab});
    await assert.rejects(call('state', {tab: opened.tab}), /No tab/);
  });

  await step('bad requests get errors', async () => {
    await assert.rejects(call('state', {tab: 999}), /No tab 999/);
    await assert.rejects(call('open', {url: 'not a url'}), /Bad URL/);
    child.stdin.write('{"id":4242,"type":"fly"}\n');
    const p = new Promise((resolve, reject) => pending.set(4242, {resolve, reject}));
    await assert.rejects(p, /Bad request/);
  });

  await step('the page describes itself as an accessibility tree', async () => {
    await go(tab, '/form');
    const tree = JSON.parse(await js(tab, `${DOM_SCRIPT}; __ewer.tree()`));
    const byName = (role, name) => tree.nodes.find(n => n.role.value === role && n.name.value === name);
    const props = n => Object.fromEntries((n.properties || []).map(p => [p.name, p.value.value]));
    assert.equal(tree.nodes[0].role.value, 'RootWebArea');
    assert.equal(tree.nodes[0].name.value, 'Form page');
    assert.ok(byName('navigation', 'Site') && byName('main', '') && byName('banner', ''));
    assert.equal(props(byName('heading', 'Sign up')).level, 1);
    assert.ok(byName('link', 'terms') && byName('form', 'Account'));
    const email = byName('textbox', 'Email');
    assert.ok(email, 'labelled input');
    assert.equal(props(email).required, true);
    assert.equal(props(byName('checkbox', 'Newsletter')).checked, true);
    assert.equal(byName('combobox', '').value.value, 'Pro');
    assert.equal(props(byName('button', 'Create')).disabled, true);
    assert.ok(!byName('button', 'Hidden'), 'display:none is left out');
    assert.ok(byName('image', 'Logo'));
    const tile = tree.nodes.find(n => n.role.value === 'generic' && n.childIds.some(c => tree.nodes.find(t => t.nodeId === c)?.name.value === 'Open tile'));
    assert.equal(tree.pointers[tile.backendDOMNodeId], 'Open tile');
    assert.equal(tree.gestures[tile.backendDOMNodeId], 'click');
    assert.ok(tree.top[email.backendDOMNodeId] > 0);
    // Ids are stable and lead back to the element.
    const again = JSON.parse(await js(tab, `${DOM_SCRIPT}; __ewer.tree()`));
    assert.equal(again.nodes.find(n => n.role.value === 'textbox' && n.name.value === 'Email').backendDOMNodeId, email.backendDOMNodeId);
    assert.equal(await js(tab, `__ewer.call(${email.backendDOMNodeId}, function () { return this.id; })`), 'mail');
    // The Rust outline test reads this tree. EWER_UPDATE_FIXTURES=1 rewrites it; otherwise it must still match.
    const fixture = resolve(repo, 'crates/browser/tests/fixtures/servo-form-tree.json');
    if (process.env.EWER_UPDATE_FIXTURES === '1') writeFileSync(fixture, JSON.stringify(tree, null, 1) + '\n');
    else {
      // Positions depend on fonts and scaling, so only which elements have one is compared.
      const comparable = t => ({...t, top: Object.keys(t.top).sort()});
      assert.deepEqual(comparable(tree), comparable(JSON.parse(readFileSync(fixture, 'utf8'))),
        'tree differs from the fixture; rerun with EWER_UPDATE_FIXTURES=1 and check the outline test');
    }
  });

  await step('shutdown exits', async () => {
    await call('shutdown');
    const [code] = await once(child, 'exit');
    assert.equal(code, 0);
  });
  console.log(`\n${steps.length} steps passed`);
} catch (e) {
  console.error(`FAILED: ${e.stack}\n--- stderr (tail) ---\n${stderr.split('\n').slice(-30).join('\n')}`);
  process.exitCode = 1;
  child.kill();
} finally {
  server.close();
}
