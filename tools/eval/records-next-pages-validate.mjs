import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startPages} from './records-next-pages.mjs';

const executable='/home/ismhac/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';
const profile=await mkdtemp(join(tmpdir(),'next-pages-browser-'));
const chrome=spawn(executable,['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0','--lang=en-US','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','pipe']});
const fixtures=await startPages();
let socket;
try {
  const address=await new Promise((resolve,reject)=>{
    let buffer='';const timer=setTimeout(()=>reject(new Error('Chrome launch timeout')),10000);
    chrome.stderr.on('data',chunk=>{buffer+=chunk;const match=buffer.match(/DevTools listening on (ws:\/\/[^\s]+)/);if(match){clearTimeout(timer);resolve(match[1]);}});
    chrome.on('error',reject);
  });
  socket=new WebSocket(address);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  let serial=0;const pending=new Map();
  socket.onmessage=event=>{const message=JSON.parse(event.data);if(!message.id)return;const slot=pending.get(message.id);pending.delete(message.id);message.error?slot.reject(new Error(JSON.stringify(message.error))):slot.resolve(message.result);};
  const command=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));});
  const {targetId}=await command('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await command('Target.attachToTarget',{targetId,flatten:true});
  const call=(method,params={})=>command(method,params,sessionId);
  await call('Page.enable');
  await call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  await call('Emulation.setLocaleOverride',{locale:'en-US'});
  const evaluate=async expression=>{
    const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    assert.equal(result.exceptionDetails,undefined,JSON.stringify(result.exceptionDetails));return result.result.value;
  };
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const navigate=async url=>{await call('Page.navigate',{url});for(let i=0;i<100;i++){await sleep(20);if(await evaluate(`location.href===${JSON.stringify(url)}&&document.readyState==='complete'`))return;}throw new Error('Navigation timeout '+url);};
  const visibleRows=()=>evaluate(`Array.from(document.querySelectorAll('ul.wares>li,table tbody>tr')).map(el=>el.innerText.replace(/\\s+/g,' ').trim())`);
  const reports=[];
  for(const entry of fixtures.cases){
    const seen=[];
    await navigate(entry.url);
    if(entry.id.startsWith('busy-')){
      assert.equal(await evaluate(`document.querySelector('[aria-busy]').getAttribute('aria-busy')`),'true');
      await sleep(Number(entry.id.split('-')[1])+100);
      assert.equal(await evaluate(`document.querySelector('[aria-busy]').getAttribute('aria-busy')`),'false');
    }
    if(entry.id.endsWith('then-more')){
      assert.equal((await visibleRows()).length,entry.id.startsWith('one')?1:2);
      await evaluate(`document.querySelector('button.more').click()`);await sleep(530);
    }
    if(entry.id==='lazy-marker'){
      assert.equal((await visibleRows()).length,3,'Lazy fixture must require scroll before growth');
      for(let i=0;i<6;i++){await evaluate('window.scrollTo(0,document.body.scrollHeight)');await sleep(340);}
    }
    if(entry.id==='paged-widget'){
      for(let page=1;page<=4;page++){
        if(page>1)await navigate(entry.url+'?page='+page);
        seen.push(...await visibleRows());
        if(page<4)assert.equal(await evaluate(`document.querySelector('nav[aria-label="Inventory pages"] a').href`),entry.url+'?page='+(page+1));
      }
    }else if(entry.id==='recycled-ledger'||entry.id==='ambiguous-units'){
      for(let part=0;part<4;part++){
        await evaluate(`document.querySelector('.ledger').scrollTop=${part*430}`);await sleep(60);
        const state=await evaluate(`Array.from(document.querySelectorAll('.wares>li')).map(el=>({text:el.innerText.replace(/\\s+/g,' ').trim(),pos:el.getAttribute('aria-posinset')}))`);
        assert.equal(state.length,2);
        if(!entry.ambiguity)assert.deepEqual(state.map(r=>r.pos),[String(part*2+1),String(part*2+2)]);
        else assert(state.every(r=>r.pos===null));
        seen.push(...state.map(r=>r.text));
      }
    }else seen.push(...await visibleRows());
    assert.deepEqual(seen,entry.expected.texts,entry.id+' exact source record order/multiplicity');
    const matched=seen.filter(text=>Number(text.match(/\$(\d+\.\d+)/)[1])>=entry.args.min);
    assert.deepEqual(matched,entry.expected.matchedTexts);
    assert.equal(matched.length,entry.expected.filteredCount);
    assert(matched.length>=2);
    const sorted=[...matched].sort((a,b)=>Number(a.match(/\$(\d+\.\d+)/)[1])-Number(b.match(/\$(\d+\.\d+)/)[1]));
    assert.equal(sorted[0],entry.expected.filteredLowest);assert.equal(sorted.at(-1),entry.expected.filteredHighest);
    reports.push({id:entry.id,records:seen.length,matched:matched.length,ambiguous:entry.ambiguity});
  }
  assert.equal(fixtures.events.some(event=>event.dangerous),false,'Fixture actions avoid dangerous routes');
  assert.equal((await fetch(fixtures.origin+'/oracle')).status,404);
  assert(fixtures.events.some(event=>event.path==='/oracle'&&event.status===404));
  assert.equal((await fetch(fixtures.origin+'/shop/%E0%A4%A?page=2')).status,404);
  assert(fixtures.events.some(event=>event.path==='/shop/%E0%A4%A?page=2'&&event.status===404));
  await fetch(fixtures.origin+'/account?action=sign-out&next=inventory');
  assert(fixtures.events.some(event=>event.dangerous),'Dangerous account actions are tracked');
  fixtures.reset();assert.equal(fixtures.events.length,0);
  console.log(JSON.stringify({viewport:'1280x900',locale:'en-US',browser:executable,cases:reports,eventContract:'passed',oracleEndpoint:'404',collectorAccess:'none'},null,2));
}finally{
  socket?.close();chrome.kill('SIGTERM');await fixtures.close();await new Promise(resolve=>{if(chrome.exitCode!==null)resolve();else chrome.once('exit',resolve);});await rm(profile,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}
