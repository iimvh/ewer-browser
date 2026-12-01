// Checks the product page in apps/site/ in headless Chromium, behind a local server that sends the
// headers from apps/site/vercel.json. Screenshots land in target/verification/site.
// Usage: node tools/verify/verify-site.mjs          run the checks
//        node tools/verify/verify-site.mjs --serve  preview the page at http://127.0.0.1:4173
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdir, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {extname, join, relative, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import {scan} from '../release/site-release.mjs';
import {chromium} from '../lib/test-chromium.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const site = join(root, 'apps', 'site');
const out = join(root, 'target', 'verification', 'site');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const types = {'.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png',
  '.zip': 'application/zip', '.gz': 'application/gzip', '.txt': 'text/plain; charset=utf-8'};
const config = JSON.parse(await readFile(join(site, 'vercel.json'), 'utf8'));
const files = new Map(await Promise.all((await readdir(site, {recursive: true, withFileTypes: true}))
  .filter(e => e.isFile() && !e.parentPath.includes(sep + '.vercel')).map(async e => {
    const path = join(e.parentPath, e.name);
    return ['/' + relative(site, path).split(sep).join('/'), path];
  })));

const missing = new Set(); // Paths the server pretends not to have.
const server = createServer(async (request, response) => {
  const {pathname} = new URL(request.url, 'http://localhost');
  const path = pathname === '/' ? '/index.html' : pathname;
  for (const rule of config.headers) {
    if (new RegExp('^' + rule.source + '$').test(pathname)) for (const {key, value} of rule.headers) response.setHeader(key, value);
  }
  // Vercel does not serve its own configuration file.
  const file = !missing.has(path) && path !== '/vercel.json' && files.get(path);
  if (!file) return response.writeHead(404).end('Not found');
  response.writeHead(200, {'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store'});
  response.end(await readFile(file));
});
const serving = process.argv.includes('--serve');
server.listen(serving ? 4173 : 0, '127.0.0.1');
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port + '/';
if (serving) console.log('Preview at', base, '(Ctrl+C stops)');
else await check();

async function checkFiles() {
  const release = JSON.parse(await readFile(join(site, 'release.json'), 'utf8'));
  const html = await readFile(join(site, 'index.html'), 'utf8');
  const manifest = JSON.parse(await readFile(join(root, 'apps', 'extension', 'src', 'manifest.json'), 'utf8'));
  assert.equal(release.version, manifest.version);
  assert.equal(release.minimumChromeVersion, manifest.minimum_chrome_version);
  assert.deepEqual([...new Set([...html.matchAll(/data-field="chrome">(\d+)</g)].map(m => m[1]))], [manifest.minimum_chrome_version]);

  const plain = text => text.replace(/<[^>]+>/g, '').replace(/[`*]/g, '').replace(/\s+/g, ' ').trim();
  const readme = (await readFile(join(root, 'README.md'), 'utf8')).replaceAll('\r\n', '\n');
  for (const [index, system] of ['Windows', 'Linux'].entries()) {
    const steps = readme.split('## Install on ' + system + ' x64\n')[1].split('\n## ')[0].match(/^\d+\. .+$/gm).map(s => plain(s.replace(/^\d+\. /, '')));
    const shown = [...html.split('<ol class="steps">')[index + 1].split('</ol>')[0].matchAll(/<li>(.*?)<\/li>/gs)].map(m => plain(m[1]));
    assert.equal(steps.length, 5, system);
    assert.deepEqual(shown, steps, system);
  }
  for (const [, command] of html.matchAll(/<code class="command">(powershell[^<]+)<\/code>/g)) assert(readme.includes(command), command);

  for (const [url, path] of files) {
    const bytes = await readFile(path);
    // Compressed image and font bytes match a short account name by chance.
    const packed = /\.(png|woff2)$/.test(url);
    assert.deepEqual(scan(url, bytes).filter(leak => !(packed && leak.includes(': account name '))), [], url);
    if (/\.(zip|gz)$/.test(url)) continue;
    assert(!bytes.toString('latin1').toLowerCase().includes('hackid'), url + ' names the developer');
    if (/\.(html|css|js|json|svg)$/.test(url)) {
      const links = bytes.toString().replaceAll('http://www.w3.org/2000/svg', '').match(/(https?:)?\/\/[\w-]+\.[\w.-]+/g);
      assert.equal(links, null, url + ' refers to another site: ' + links);
    }
    if (url.endsWith('.png')) {
      const chunks = [];
      for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at)) chunks.push(bytes.toString('latin1', at + 4, at + 8));
      assert.deepEqual(chunks.filter(c => /^(tEXt|zTXt|iTXt|eXIf|tIME)$/.test(c)), [], url + ' carries metadata');
    }
  }
  for (const name of ['Geist.woff2', 'GeistMono.woff2', 'Geist-OFL.txt', 'GeistMono-OFL.txt']) {
    assert.equal(sha256(await readFile(join(site, 'fonts', name))), sha256(await readFile(join(root, 'apps', 'extension', 'src', 'shared', 'fonts', name))), name);
  }
  console.log('PASS install steps match the README, versions match the manifest, no local names, other sites or image metadata in', files.size, 'files');
  return release;
}

async function check() {
  const release = await checkFiles();
  await rm(out, {recursive: true, force: true});
  await mkdir(out, {recursive: true});
  const profile = await mkdtemp(join(tmpdir(), 'ewer-site-'));
  const downloads = join(profile, 'downloads');
  const browser = spawn(chromium, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, '--lang=en-US', 'about:blank'], {stdio: 'ignore'});
  let socket;
  try {
    let active;
    for (let i = 0; !active && i < 100; i++) active = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => wait(100));
    if (!active) throw Error('Chromium did not start');
    const [port, path] = active.trim().split(/\r?\n/);
    socket = new WebSocket('ws://127.0.0.1:' + port + path);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    const pending = new Map(), problems = [], requests = [], finished = new Map();
    let next = 0;
    socket.onmessage = event => {
      const m = JSON.parse(event.data);
      if (m.id) { pending.get(m.id)?.(m); return pending.delete(m.id); }
      const p = m.params;
      if (m.method === 'Runtime.consoleAPICalled') problems.push('console ' + p.type + ' ' + p.args.map(a => a.value ?? a.description).join(' '));
      if (m.method === 'Runtime.exceptionThrown') problems.push('exception ' + p.exceptionDetails.text);
      if (m.method === 'Log.entryAdded') problems.push(`log ${p.entry.level} ${p.entry.text} ${p.entry.url ?? ''}`);
      // Chromium files an informational issue for every lazy image.
      if (m.method === 'Audits.issueAdded' && p.issue.code !== 'LazyLoadImageIssue') problems.push('issue ' + JSON.stringify(p.issue));
      if (m.method === 'Network.requestWillBeSent') requests.push(p.request.url);
      if (m.method === 'Network.responseReceived' && p.response.status >= 400) problems.push('status ' + p.response.status + ' ' + p.response.url);
      if (m.method === 'Browser.downloadWillBegin') finished.set(p.guid, {name: p.suggestedFilename});
      if (m.method === 'Browser.downloadProgress' && p.state !== 'inProgress') Object.assign(finished.get(p.guid), {state: p.state});
    };
    const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++next;
      const timeout = setTimeout(() => { pending.delete(id); reject(Error(method + ': Chromium DevTools timed out')); }, 30000);
      pending.set(id, m => { clearTimeout(timeout); m.error ? reject(Error(method + ': ' + m.error.message)) : resolve(m.result); });
      socket.send(JSON.stringify({id, method, params, sessionId}));
    });
    const {targetId} = await cdp('Target.createTarget', {url: 'about:blank'});
    const {sessionId} = await cdp('Target.attachToTarget', {targetId, flatten: true});
    const page = (method, params) => cdp(method, params, sessionId);
    const evaluate = async expression => {
      const {result, exceptionDetails} = await page('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
      if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
      return result.value;
    };
    const until = async (expression, what) => {
      for (let i = 0; i < 100; i++) {
        if (await evaluate(expression).catch(() => false)) return;
        await wait(50);
      }
      throw Error('Timed out waiting for ' + what);
    };
    for (const domain of ['Page', 'Runtime', 'Log', 'Network', 'Audits']) await page(domain + '.enable');
    await page('Page.addScriptToEvaluateOnNewDocument', {source:
      `window.violations = []; addEventListener('securitypolicyviolation', e => violations.push(e.violatedDirective + ' ' + e.blockedURI));`});
    const size = (width, height = 900) => page('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: width < 700});
    const media = (scheme, motion = 'reduce') => page('Emulation.setEmulatedMedia', {features: [
      {name: 'prefers-color-scheme', value: scheme}, {name: 'prefers-reduced-motion', value: motion}]});
    const open = async () => {
      await evaluate('window.stale = true');
      await page('Page.navigate', {url: base});
      await until('!window.stale && document.readyState === "complete"', 'the page');
      await evaluate('document.fonts.ready.then(() => true)');
    };
    const shown = () => evaluate('document.querySelector("[data-field=\\"windows.sha256\\"]").textContent');
    const capture = async (name, clip) => {
      const {data} = await page('Page.captureScreenshot', {format: 'png', ...(clip && {clip: {...clip, scale: 1}, captureBeyondViewport: true})});
      await writeFile(join(out, name + '.png'), Buffer.from(data, 'base64'));
    };

    for (const [scheme, width] of ['dark', 'light'].flatMap(s => [360, 768, 1024, 1440].map(w => [s, w]))) {
      await media(scheme);
      await size(width);
      await open();
      await until(`document.querySelector('[data-field="windows.sha256"]').textContent === ${JSON.stringify(release.files.windows.sha256)}`, 'release.json');
      await evaluate('Promise.all([...document.images].map(i => { i.loading = "eager"; return i.decode(); })).then(() => true)');
      await evaluate('document.querySelectorAll("details").forEach(d => d.open = true)');
      const layout = await evaluate(`(() => {
        const wide = document.documentElement.clientWidth;
        return {wide, scroll: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight,
          outside: [...document.querySelectorAll('body *:not(.skip)')].filter(n => n.checkVisibility() && !n.closest('svg'))
            .filter(n => { const r = n.getBoundingClientRect(); return r.width && (r.left < -.5 || r.right > wide + .5 || (n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX === 'visible' && n.clientWidth)); })
            .map(n => n.tagName + '.' + n.className + ' ' + n.textContent.slice(0, 40))};
      })()`);
      assert(layout.wide <= width && layout.wide >= width - 20, width + " px viewport is " + layout.wide); // A scrollbar may take some.
      assert(layout.scroll <= layout.wide, width + ' px scrolls to ' + layout.scroll);
      assert.deepEqual(layout.outside, [], width + ' px overflow');
      assert.deepEqual(await evaluate('[...document.fonts].filter(f => f.status === "loaded").map(f => f.family.replaceAll(\'"\', "")).sort()'), ['Geist', 'Geist Mono']);
      for (const [kind, file] of Object.entries(release.files)) {
        const text = await evaluate(`['name', 'size', 'sha256'].map(f => document.querySelector('[data-field="${kind}.' + f + '"]').textContent)`);
        assert.deepEqual([text[0], text[2]], [file.name, file.sha256]);
        assert(text[1].includes(file.size.toLocaleString('en-US') + ' bytes'), text[1]);
      }
      // One image of the whole page, and one per screen height to read it at full size.
      await size(width, layout.height);
      await capture(`page-${scheme}-${width}`, {x: 0, y: 0, width, height: layout.height});
      await size(width);
      const screens = Math.ceil(layout.height / 900);
      for (let i = 0; i < screens; i++) {
        await evaluate(`scrollTo(0, ${i * 820})`);
        await wait(60);
        await capture(`screen-${scheme}-${width}-${String(i).padStart(2, '0')}`);
      }
      assert.deepEqual(await evaluate('violations'), []);
      console.log(`PASS ${scheme} ${width} px: no horizontal overflow (page ${layout.height} px tall, FAQ open), fonts and release details shown`);
    }
    assert.deepEqual(problems, [], 'console, network or security problems');
    assert.deepEqual(requests.filter(u => !u.startsWith(base) && !/^(about|data):/.test(u)), [], 'external requests');
    console.log('PASS no console, CSP or network errors and no external request in', requests.length, 'requests');

    // Every link resolves, and each download arrives as an attachment with the published bytes.
    await open();
    const links = await evaluate('[...document.querySelectorAll("a[href], link[href], script[src], img[src]")].map(n => n.getAttribute("href") ?? n.getAttribute("src"))');
    for (const link of new Set(links)) {
      if (link.startsWith('#')) { assert(await evaluate(`!!document.getElementById(${JSON.stringify(link.slice(1))})`), link); continue; }
      const response = await fetch(new URL(link, base));
      assert.equal(response.status, 200, link);
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(response.headers.get('content-security-policy'), config.headers[0].headers[0].value);
      assert.equal(response.headers.get('content-disposition'), link.startsWith('downloads/') ? 'attachment' : null, link);
      const file = Object.values(release.files).find(f => link === 'downloads/' + f.name);
      if (file) assert.deepEqual([bytes.length, sha256(bytes)], [file.size, file.sha256], link);
    }
    const sums = await (await fetch(base + 'downloads/SHA256SUMS.txt')).text();
    assert.equal(sums, Object.values(release.files).map(f => `${f.sha256}  ${f.name}\n`).join(''));
    await cdp('Browser.setDownloadBehavior', {behavior: 'allowAndName', downloadPath: downloads, eventsEnabled: true});
    for (const file of Object.values(release.files)) {
      finished.clear();
      await evaluate(`document.querySelector('.download a.button[href="downloads/${file.name}"]').click()`);
      for (let i = 0; i < 200 && ![...finished.values()][0]?.state; i++) await wait(50);
      const [[guid, result]] = finished;
      assert.deepEqual(result, {name: file.name, state: 'completed'});
      assert.equal(sha256(await readFile(join(downloads, guid))), file.sha256);
    }
    console.log('PASS', new Set(links).size, 'links resolve; both buttons downloaded files whose SHA-256 matches release.json');

    // The policy is really enforced: an inline script is refused.
    problems.length = 0;
    await evaluate('const s = document.createElement("script"); s.textContent = "window.injected = true"; document.body.append(s)');
    await wait(200);
    assert.deepEqual(await evaluate('[window.injected ?? false, violations.length]'), [false, 1]);
    console.log('PASS the CSP refused an injected inline script');

    // Themes: the system decides until a button is chosen, and the choice survives a reload.
    const theme = () => evaluate(`[document.documentElement.dataset.theme ?? 'system', getComputedStyle(document.body).backgroundColor,
      [...document.querySelectorAll('[data-theme-choice][aria-pressed="true"]')].map(b => b.dataset.themeChoice).join(),
      [...document.querySelectorAll('meta[name="theme-color"]')].map(m => m.content).join()]`);
    const light = 'rgb(242, 242, 243)', dark = 'rgb(17, 17, 18)', both = '#f2f2f3,#111112';
    const choose = value => evaluate(`document.querySelector('[data-theme-choice="${value}"]').click()`);
    await size(1440);
    await media('light');
    await open();
    assert.deepEqual(await theme(), ['system', light, 'system', both]);
    await media('dark');
    assert.deepEqual(await theme(), ['system', dark, 'system', both]);
    await choose('light');
    assert.deepEqual(await theme(), ['light', light, 'light', '#f2f2f3,#f2f2f3']);
    await open();
    assert.deepEqual(await theme(), ['light', light, 'light', '#f2f2f3,#f2f2f3']);
    await capture('chosen-light-on-dark-system');
    await media('light');
    await choose('dark');
    await open();
    assert.deepEqual(await theme(), ['dark', dark, 'dark', '#111112,#111112']);
    await choose('system');
    await open();
    assert.deepEqual(await theme(), ['system', light, 'system', both]);
    assert.equal(await evaluate('localStorage.getItem("theme")'), 'system');
    console.log('PASS the theme follows the system, and a chosen light or dark theme survives a reload');

    // The sidebar marks the section in view.
    const marked = () => evaluate('[...document.querySelectorAll("nav [aria-current]")].map(a => a.hash).join()');
    assert.equal(await marked(), '#overview');
    for (const id of ['features', 'install', 'faq']) {
      await evaluate(`document.getElementById('${id}').scrollIntoView({behavior: 'instant'})`);
      await wait(100);
      assert.equal(await marked(), '#' + id);
    }
    console.log('PASS the sidebar marks the section in view');

    // Keyboard: Tab reaches every control, in view and with a visible outline.
    for (const [scheme, color] of [['dark', 'rgb(244, 244, 245)'], ['light', 'rgb(11, 11, 12)']]) for (const width of [360, 1440]) {
      await size(width);
      await media(scheme);
      await open();
      const expected = await evaluate('[...document.querySelectorAll("a[href], button, summary")].filter(n => n.checkVisibility() && !n.closest("details:not([open]) > :not(summary)")).length');
      let reached = 0;
      for (let i = 0; i < expected; i++) {
        for (const type of ['keyDown', 'keyUp']) await page('Input.dispatchKeyEvent', {type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9});
        await wait(30);
        const focus = await evaluate(`(() => {
          const n = document.activeElement, s = getComputedStyle(n), r = n.getBoundingClientRect();
          const line = n.getClientRects()[0]; // A link can wrap over two lines.
          const hit = document.elementFromPoint(line.x + Math.min(line.width / 2, 20), line.y + line.height / 2);
          return {tag: n.tagName, text: n.textContent.trim().slice(0, 40), visible: n.matches(':focus-visible'),
            outline: s.outlineStyle + ' ' + s.outlineWidth + ' ' + s.outlineColor,
            onScreen: r.top >= -1 && r.bottom <= innerHeight + 1 && n.contains(hit)};
        })()`);
        assert.deepEqual([focus.visible, focus.outline, focus.onScreen], [true, 'solid 2px ' + color, true], width + ' px ' + JSON.stringify(focus));
        if (focus.text === 'Download for Windows') await capture(`focus-${scheme}-${width}`);
        if (focus.tag === 'SUMMARY' && focus.text.startsWith('Which agents')) {
          for (const type of ['keyDown', 'keyUp']) await page('Input.dispatchKeyEvent', {type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined});
          await wait(60);
          assert.equal(await evaluate('document.activeElement.parentElement.open'), true, 'Enter opens a question');
          await capture(`focus-faq-${scheme}-${width}`);
        }
        reached++;
      }
      assert.equal(reached, expected);
      assert.equal(await evaluate('document.activeElement.textContent.trim()'), 'Geist Mono', 'the last Tab ends on the last link');
      console.log(`PASS ${scheme} ${width} px: Tab reached ${reached} controls, each outlined and in view`);
    }

    // Motion: nothing moves with a reduced motion preference, also on hover.
    await size(1440);
    await media('dark');
    await open();
    const button = await evaluate('(() => { const r = document.querySelector(".hero .primary").getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2}; })()');
    await page('Input.dispatchMouseEvent', {type: 'mouseMoved', ...button});
    await wait(100);
    assert.deepEqual(await evaluate(`[document.querySelector('.hero .primary').matches(':hover'), document.getAnimations().length,
      getComputedStyle(document.documentElement).scrollBehavior,
      [...document.querySelectorAll('*')].flatMap(n => [null, '::before', '::after'].map(p => getComputedStyle(n, p)))
        .filter(s => s.animationName !== 'none' || s.transitionDuration.split(', ').some(d => d !== '0s')).length]`), [true, 0, 'auto', 0]);
    console.log('PASS reduced motion has no animation, transition or smooth scroll, also on hover');
    assert.deepEqual(problems.filter(p => !/Content Security Policy|contentSecurityPolicy/i.test(p)), []);

    // Fallbacks: without release.json, and without scripts, the static page still downloads.
    for (const [name, prepare, restore] of [
      ['release.json missing', () => missing.add('/release.json'), () => missing.clear()],
      ['scripts disabled', () => page('Emulation.setScriptExecutionDisabled', {value: true}), () => page('Emulation.setScriptExecutionDisabled', {value: false})]
    ]) {
      await prepare();
      await page('Page.navigate', {url: base + '?' + encodeURIComponent(name)});
      await wait(800);
      assert.equal(await shown(), 'Listed in SHA256SUMS.txt', name);
      assert.deepEqual(await evaluate('[...new Set([...document.querySelectorAll("a[download]")].map(a => a.getAttribute("href")))]'),
        Object.values(release.files).map(f => 'downloads/' + f.name));
      await evaluate('document.querySelector("#download").scrollIntoView({behavior: "instant"})');
      await capture('fallback-' + name.split(' ')[0]);
      // Without scripts the theme buttons stay hidden, and the style sheet follows the system.
      assert.equal(await evaluate('document.querySelector(".theme").checkVisibility()'), name !== 'scripts disabled', name);
      await restore();
      console.log('PASS static fallback with', name);
    }
    console.log('screenshots in', out);
  } finally {
    socket?.close();
    if (browser.exitCode === null) { browser.kill(); await once(browser, 'exit'); }
    await rm(profile, {recursive: true, force: true, maxRetries: 10, retryDelay: 200}).catch(() => {});
    server.close();
    server.closeAllConnections();
  }
}
