import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {chromium} from '../lib/test-chromium.mjs';
import {observeCollection,advanceCollection} from './records-observe.mjs';

test('collection observes short lists, owned loading, table bodies and root replacement', {timeout:30000},async()=>{
  const profile=await mkdtemp(join(tmpdir(),'collection-contract-'));
  const card=n=>`<article class="entry">Object ${n} <b>$${60+n}.00</b></article>`;
  const pages={
    short:`<section><h1>Stock</h1><div id="list">${card(1)+card(2)}</div><button>Load more</button></section><script>document.querySelector('button').onclick=function(){this.disabled=true;document.querySelector('#list').setAttribute('aria-busy','true');setTimeout(()=>{document.querySelector('#list').insertAdjacentHTML('beforeend',${JSON.stringify(card(3)+card(4))});document.querySelector('#list').setAttribute('aria-busy','false');this.remove()},180)}</script>`,
    empty:`<section><h1>Stock</h1><div aria-busy="true" id="list"></div><script>setTimeout(()=>{document.querySelector('#list').innerHTML='${card(1)+card(2)}';document.querySelector('#list').setAttribute('aria-busy','false')},180)</script></section>`,
    owned:`<section><h2>Journal</h2><a rel="next" href="/stories">Next</a></section><section><h2>Stock</h2><div id="list">${card(1)+card(2)}</div><a href="/stock?page=2">Next page</a></section>`,
    table:'<table><thead><tr><th>Name</th><th>Price</th></tr></thead>'+[1,3].map(n=>'<tbody>'+[n,n+1].map(i=>`<tr><td>Object ${i}</td><td>$${60+i}.00</td></tr>`).join('')+'</tbody>').join('')+'</table>',
    nested:'<ul>'+[0,1,2].map(n=>`<li><h2>Room ${n}</h2><div>${card(n*2)+card(n*2+1)}</div></li>`).join('')+'</ul>',
    urls:`<section><h1>Stock</h1><div id="list">${card(1)+card(2)}</div><a rel="next" href="/stock/%ZZ">Next</a><a rel="next" href="/account?action=sign-out">Next</a><a href="/border?page=2&orderby=price">Next page</a></section>`,
    quiet:`<section><h1>Stock</h1><div id="list">${card(1)+card(2)}</div><button onclick="this.disabled=true">Load more</button></section><aside id="clock"></aside><script>setInterval(()=>document.querySelector('#clock').textContent=Date.now(),10)</script>`,
    sibling:`<section><h1>Stock</h1><div id="list">${card(1)+card(2)}</div><div role="progressbar" hidden></div><button>Load more</button></section><script>document.querySelector('button').onclick=function(){this.disabled=true;document.querySelector('[role=progressbar]').hidden=false;document.querySelector('#list').insertAdjacentHTML('beforeend',${JSON.stringify(card(3))});setTimeout(()=>{document.querySelector('#list').insertAdjacentHTML('beforeend',${JSON.stringify(card(4))});document.querySelector('[role=progressbar]').hidden=true;this.remove()},180)}</script>`
  };
  const server=createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><body><main>'+pages[req.url.slice(1)]+'</main></body>');});
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=spawn(chromium,['--headless=new','--window-size=1280,900','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
  let socket;
  try {
    let active;
    for(let i=0;i<100&&!active;i++){active=await readFile(join(profile,'DevToolsActivePort'),'utf8').catch(()=>null);if(!active)await pause(30);}
    assert(active);
    const [port,path]=active.trim().split(/\r?\n/);
    socket=new WebSocket('ws://127.0.0.1:'+port+path);
    await new Promise((done,fail)=>{socket.onopen=done;socket.onerror=fail;});
    const pending=new Map();let id=0;
    socket.onmessage=event=>{const m=JSON.parse(event.data);const entry=pending.get(m.id);if(entry){pending.delete(m.id);m.error?entry.fail(Error(m.error.message)):entry.done(m.result);}};
    const send=(method,params={},sessionId)=>new Promise((done,fail)=>{const next=++id;pending.set(next,{done,fail});socket.send(JSON.stringify({id:next,method,params,sessionId}));});
    const {targetId}=await send('Target.createTarget',{url:'about:blank'});
    const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
    const evaluate=async expression=>{
      const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId);
      assert(!result.exceptionDetails,JSON.stringify(result.exceptionDetails));return result.result.value;
    };
    const open=async name=>{
      await send('Page.navigate',{url:origin+'/'+name},sessionId);
      for(let i=0;i<100;i++){if(await evaluate('location.pathname==='+JSON.stringify('/'+name)+'&&document.readyState==="complete"'))return;await pause(10);}
      throw Error('Page did not load');
    };
    const observe=lock=>evaluate('('+observeCollection.toString()+')('+JSON.stringify(lock)+')');
    const advance=(observation,kind,limit=1000)=>evaluate('('+advanceCollection.toString()+')('+JSON.stringify(observation)+','+JSON.stringify(kind)+','+limit+')');
    await open('short');let observation=await observe();assert.equal(observation.records.length,2);assert(observation.more);
    assert.equal((await advance(observation,'more')).status,'changed');assert.equal((await observe(observation.lock)).records.length,4);
    await open('empty');observation=await observe();assert.equal(observation.records.length,0);assert(observation.busy);
    assert.equal((await advance(observation,'wait')).status,'changed');assert.equal((await observe()).records.length,2);
    await open('owned');observation=await observe();assert.equal(observation.records.length,2);assert.equal(observation.next,origin+'/stock?page=2');
    await open('table');observation=await observe();assert.equal(observation.records.length,4);assert.deepEqual(observation.header,['Name','Price']);
    await open('nested');assert.equal((await observe()).records.length,6);
    await open('urls');observation=await observe();assert.equal(observation.next,origin+'/border?page=2&orderby=price');assert.equal(observation.rejected,2);
    await evaluate('document.querySelector("#list").replaceWith(document.querySelector("#list").cloneNode(true))');
    assert((await observe(observation.lock)).scopeLost);
    await open('quiet');observation=await observe();assert.equal((await advance(observation,'more',80)).status,'timeout');
    await open('sibling');observation=await observe();assert.equal(observation.records.length,2);
    assert.equal((await advance(observation,'more')).status,'changed');assert.equal((await observe(observation.lock)).records.length,4);
  } finally {
    socket?.close();browser.kill('SIGTERM');
    await new Promise(done=>{if(browser.exitCode!==null)done();else browser.once('exit',done);});
    server.closeAllConnections();await new Promise(done=>server.close(done));
    await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:50});
  }
});
