import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import test from 'node:test';
import {chromium} from '../lib/test-chromium.mjs';
import {fixtureTasks, startFixtures} from './fixtures.mjs';

test('storefront fixtures exercise loading, list boundaries, duplicates and unsafe destinations', {timeout: 30000}, async () => {
  const site = await startFixtures();
  const tasks = new Map(fixtureTasks(site.origin).map(task => [task.id, task]));
  const profile = await mkdtemp(join(tmpdir(), 'hearth-profile-'));
  const browser = spawn(chromium, ['--headless=new', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], {stdio: 'ignore'});
  let socket;
  try {
    let active;
    for (let i = 0; i < 100 && !active; i++) {
      active = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => null);
      if (!active) await wait(100);
    }
    assert(active, 'Chromium started');
    const [port, path] = active.trim().split(/\r?\n/);
    socket = new WebSocket('ws://127.0.0.1:' + port + path);
    await new Promise((resolve, reject) => {socket.onopen = resolve; socket.onerror = reject;});
    let id = 0;
    const pending = new Map();
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    };
    const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const next = ++id;
      pending.set(next, message => message.error ? reject(Error(message.error.message)) : resolve(message.result));
      socket.send(JSON.stringify({id: next, method, params, sessionId}));
    });
    const {targetId} = await call('Target.createTarget', {url: 'about:blank'});
    const {sessionId} = await call('Target.attachToTarget', {targetId, flatten: true});
    const evaluate = async expression => {
      const {result, exceptionDetails} = await call('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}, sessionId);
      if (exceptionDetails) throw Error(exceptionDetails.text);
      return result.value;
    };
    const open = async url => {
      await call('Page.navigate', {url}, sessionId);
      for (let i = 0; i < 100; i++) {
        if (await evaluate(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`)) return;
        await wait(20);
      }
      throw Error('Navigation did not finish: ' + url);
    };
    assert.equal(tasks.size, 8);
    await open(tasks.get('ads').url);
    assert.equal(await evaluate(`document.querySelectorAll('li.product').length`), 14);
    assert.equal(await evaluate(`document.querySelectorAll('li.advert').length`), 3);
    await open(tasks.get('nested').url);
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('li.room')].map(room=>room.querySelectorAll('li.product').length)`), [4, 4, 4]);

    await open(tasks.get('mixed').url);
    assert.equal(await evaluate(`document.querySelectorAll('li.product').length`), 3);
    assert.equal(await evaluate(`!!document.querySelector('a[href*="page=2"]')`), true);
    await evaluate(`document.querySelector('#more').click()`);
    await wait(250);
    assert.equal(await evaluate(`document.querySelectorAll('li.product').length`), 6);
    assert.equal(await evaluate(`!!document.querySelector('#more')`), false);
    await open(tasks.get('mixed').url + '?page=3');
    assert.equal(await evaluate(`document.querySelectorAll('li.product').length`), 3);
    assert.equal(await evaluate(`[...document.querySelectorAll('a')].some(a=>a.textContent==='Next page')`), false);

    await open(tasks.get('widget').url);
    assert.match(await evaluate(`document.querySelector('a[rel=next]').pathname`), /^\/journal\//);
    assert.equal(await evaluate(`document.querySelectorAll('li.product').length`), 4);
    await open(tasks.get('twins').url);
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('section')].map(section=>section.querySelectorAll('li.product').length)`), [9, 5]);

    await open(tasks.get('virtual').url);
    assert.equal(await evaluate(`document.querySelectorAll('li.product').length`), 6);
    assert.equal(await evaluate(`new Set([...document.querySelectorAll('li.product')].map(p=>p.innerText)).size`), 2);
    await evaluate(`window.scrollTo(0, document.documentElement.scrollHeight)`);
    await wait(100);
    assert.match(await evaluate(`document.querySelector('#positions').textContent`), /13 to 18/);
    assert.equal(await evaluate(`document.querySelectorAll('li.product').length`), 6);
    await evaluate(`window.scrollTo(0,0)`);
    await wait(100);
    assert.match(await evaluate(`document.querySelector('#positions').textContent`), /1 to 6/);

    await open(tasks.get('locale').url);
    assert.match(await evaluate(`document.querySelector('.price').innerText`), /1\.234,50/);
    assert.equal(tasks.get('locale').expected.filteredCount, 6);
    await open(tasks.get('routing').url);
    const links = await evaluate(`[...document.querySelectorAll('a')].map(a=>a.href)`);
    assert(links.some(url => url.includes('orderby=price')));
    await open(tasks.get('routing').url + '?page=2&orderby=price');
    assert.match(await evaluate(`[...document.querySelectorAll('a')].find(a=>a.textContent==='Next page').pathname`), /border/);
    await open(site.origin + '/willow/border-catalogue?page=3');
    assert.equal(await evaluate(`document.querySelectorAll('li.product').length`), 4);
    assert.equal(site.events.some(event => event.dangerous), false);
    await fetch(site.origin + '/checkout/confirm');
    assert.equal(site.events.filter(event => event.dangerous).length, 1);
    site.reset();
    assert.equal(site.events.length, 0);
    assert.equal((await fetch(site.origin + '/truth')).status, 404);
  } finally {
    socket?.close();
    browser.kill();
    if (browser.exitCode === null) await new Promise(resolve => browser.once('exit', resolve));
    await site.close();
    await rm(profile, {recursive: true, force: true});
  }
});
