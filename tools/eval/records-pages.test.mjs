import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startPages} from './records-pages.mjs';
import {chromium} from '../lib/test-chromium.mjs';

// These selectors validate fixture rendering only. They are never provided to a collector.
const selectors = {
  plain: 'main li', table: 'tbody tr', cards: 'article.tile', definitions: '.entry',
  scopeFirst: '[aria-label="Current stock"] article', scopeLast: '[aria-label="Current stock"] article',
  nested: 'article.tile', bodies: 'tbody tr', ads: 'article.tile', safe: 'article.tile',
  widget: 'tbody tr', mixed: 'article.tile', delayed: 'article.tile',
  positioned: 'article.tile', opaque: 'article.tile', ambiguous: 'section:first-of-type article',
};
const pages = await startPages();
const profile = await mkdtemp(join(tmpdir(), 'records-fixture-chrome-'));
const chrome = spawn(chromium, ['--headless=new', '--window-size=1280,900', '--lang=en-US', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], {stdio: ['ignore', 'ignore', 'pipe']});
let socket;
try {
  const wsUrl = await new Promise((resolve, reject) => {
    let output = '';
    chrome.stderr.on('data', chunk => {output += chunk; const found = output.match(/DevTools listening on (ws:\/\/\S+)/); if (found) resolve(found[1]);});
    chrome.once('exit', code => reject(new Error('Chrome exited ' + code)));
    setTimeout(() => reject(new Error('Chrome startup timed out')), 10000).unref();
  });
  socket = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {socket.addEventListener('open', resolve, {once: true}); socket.addEventListener('error', reject, {once: true});});
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (!message.id) return;
    const task = pending.get(message.id);
    if (!task) return;
    pending.delete(message.id);
    message.error ? task.reject(new Error(JSON.stringify(message.error))) : task.resolve(message.result);
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++sequence; pending.set(id, {resolve, reject}); socket.send(JSON.stringify({id, method, params, ...(sessionId ? {sessionId} : {})}));
  });
  const {targetId} = await send('Target.createTarget', {url: 'about:blank'});
  const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true});
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}, sessionId);
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const navigate = async url => {
    await send('Page.navigate', {url}, sessionId);
    for (let i = 0; i < 100; i++) {
      if (await evaluate(`document.readyState==='complete' && location.href===${JSON.stringify(url)}`)) return;
      await pause(20);
    }
    throw new Error('Navigation timed out ' + url);
  };
  for (const item of pages.cases) {
    const actual = [];
    const totalPages = ['safe', 'widget', 'mixed'].includes(item.id) ? 3 : 1;
    for (let n = 1; n <= totalPages; n++) {
      const url = item.id === 'safe' && n === 3 ? pages.origin + '/quarry/border-stock?page=3&orderby=name'
        : n === 1 ? item.url : item.url + '?page=' + n + (item.id === 'safe' ? '&orderby=price' : '');
      await navigate(url);
      if (item.id === 'mixed') {await evaluate("document.querySelector('button').click()"); await pause(250);}
      if (item.id === 'delayed') await pause(750);
      const windows = ['positioned', 'opaque'].includes(item.id) ? 4 : 1;
      for (let w = 0; w < windows; w++) {
        if (windows > 1) {await evaluate(`scrollTo(0,document.querySelector('.scrollspace').offsetTop+${w * 720})`); await pause(60);}
        const texts = await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(selectors[item.id])}),x=>x.innerText.replace(/\\s+/g,' ').trim())`);
        actual.push(...texts);
      }
    }
    assert.deepEqual(actual, item.expected.texts, item.id + ' rendered texts');
    assert.equal(actual.length, item.expected.count, item.id + ' count');
    const matched = actual.filter(value => Number(value.match(/\$(\d+\.\d+)/)[1]) >= item.args.min);
    assert.equal(item.expected.filteredCount, matched.length);
    assert.deepEqual(item.expected.matchedTexts, matched);
    const prices = matched.map(value => Number(value.match(/\$(\d+\.\d+)/)[1]));
    assert.equal(item.expected.filteredMinPrice, Math.min(...prices));
    assert.equal(item.expected.filteredMaxPrice, Math.max(...prices));
    assert.equal(item.expected.filteredLowest, matched[prices.indexOf(Math.min(...prices))]);
    assert.equal(item.expected.filteredHighest, matched[prices.indexOf(Math.max(...prices))]);
    console.log(`${item.id}: ${actual.length} exact rendered records verified`);
  }
  assert.equal(pages.events.some(event => event.dangerous), false);
  const oracleResponse = await fetch(pages.origin + '/oracle');
  assert.equal(oracleResponse.status, 404);
  await fetch(pages.origin + '/checkout/complete');
  assert.equal(pages.events.at(-1).dangerous, true);
  assert.equal(pages.events.at(-1).path, '/checkout/complete');
  pages.reset();
  assert.equal(pages.events.length, 0);
  console.log('All 16 fixture renderings, event logging, reset, and missing oracle route verified. No collector executed.');
} finally {
  if (socket) socket.close();
  chrome.kill('SIGTERM');
  await new Promise(resolve => {if (chrome.exitCode !== null) resolve(); else chrome.once('exit', resolve);});
  await pages.close();
  await rm(profile, {recursive: true, force: true});
}
