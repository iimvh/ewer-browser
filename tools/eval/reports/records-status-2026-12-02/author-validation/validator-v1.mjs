import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {startPages} from './records-status-pages.mjs';

// Independent expected rows. No collector, candidate code, or expected values from startPages.
const truth={
 'quiet-lazy':['Aster kettle $24.00','Cobalt cup $55.00','Drift pitcher $74.00','Sage platter $50.00','Cloud bowl $108.00','Flint jug $62.00'],
 'unrelated-status':['Juniper basket $18.00','Willow basket $27.00','Ash basket $34.00','Elm basket $50.00','Oak basket $51.00','Maple basket $65.00','Pine basket $79.00','Fir basket $91.00','Cedar basket $102.00','Birch basket $114.00','Beech basket $125.00','Alder basket $139.00','Larch basket $146.00','Spruce basket $158.00','Hazel basket $169.00','Yew basket $181.00','Rowan basket $193.00','Aspen basket $204.00','Lime basket $216.00','Holly basket $228.00'],
 'staged-more':['Ochre plate $22.00','Ivory plate $49.00','Copper plate $57.00','Pearl plate $68.00','Slate plate $82.00','Indigo plate $96.00','Coral plate $112.00','Moss plate $131.00'],
 'busy-ledger':['Walnut stool $35.00','Cherry stool $52.00','Poplar stool $77.00','Bamboo stool $94.00','Teak stool $44.00','Acacia stool $61.00','Olive stool $103.00','Rosewood stool $142.00'],
 'local-positions':['Canvas roll $29.00','Silk roll $75.00','Wool roll $95.00','Canvas roll $29.00','Silk roll $75.00','Wool roll $95.00','Canvas roll $29.00','Silk roll $75.00','Wool roll $95.00'],
 'finished-status':['Amber shade $32.00','Bronze shade $58.00','Silver shade $84.00','Gold shade $126.00','Opal shade $50.00','Jade shade $70.00'],
};
const pages=await startPages();
const profile=await mkdtemp(join(tmpdir(),'status-pages-validator-'));
let chrome,ws;
try {
 assert.equal((await fetch(pages.origin+'/missing')).status,404);
 assert.equal((await fetch(pages.origin+'/checkout/confirm')).status,200);
 assert.equal(pages.events.at(-1).dangerous,true);
 pages.reset();assert.equal(pages.events.length,0);
 chrome=spawn('/home/ismhac/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0','--user-data-dir='+profile,'--lang=en-US','about:blank'],{stdio:['ignore','ignore','pipe']});
 const endpoint=await new Promise((resolve,reject)=>{let buf='';const timer=setTimeout(()=>reject(Error('Chrome startup timeout')),15000);chrome.stderr.on('data',d=>{buf+=d;const match=buf.match(/DevTools listening on (ws:\/\/\S+)/);if(match){clearTimeout(timer);resolve(match[1])}});chrome.on('error',reject)});
 ws=new WebSocket(endpoint);await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject});
 let seq=0;const pending=new Map();ws.onmessage=e=>{const msg=JSON.parse(e.data);if(msg.id){const p=pending.get(msg.id);pending.delete(msg.id);msg.error?p.reject(Error(JSON.stringify(msg.error))):p.resolve(msg.result)}};
 const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}))});
 const version=await send('Browser.getVersion');assert.match(version.product,/156\./);
 const {targetId}=await send('Target.createTarget',{url:'about:blank'});
 const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
 const call=(method,params={})=>send(method,params,sessionId);
 await call('Page.enable');await call('Runtime.enable');
 await call('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
 await call('Emulation.setLocaleOverride',{locale:'en-US'});
 const evaluate=async expression=>{const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value};
 const nav=async url=>{await call('Page.navigate',{url});for(let i=0;i<100;i++){if(await evaluate(`location.href===${JSON.stringify(url)}&&document.readyState==='complete'`))return;await pause(20)}throw Error('Navigation timeout')};
 const read=selector=>evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(selector)}),e=>e.innerText.replace(/\\s+/g,' ').trim())`);
 const report=[];
 for(const c of pages.cases){
  const expected=truth[c.id];const price=t=>Number(t.split('$').at(-1));const matched=expected.filter(t=>price(t)>=50.01);
  assert.deepEqual(c.expected,{texts:expected,matchedTexts:matched,filteredCount:matched.length,filteredLowest:[...matched].sort((a,b)=>price(a)-price(b))[0],filteredHighest:[...matched].sort((a,b)=>price(b)-price(a))[0]});
  assert.equal(c.ambiguity,false);assert.deepEqual(c.args,{min:50.01});assert.ok(matched.length>=2);
  await nav(c.url);let actual;
  if(c.id==='quiet-lazy') {assert.equal((await read('.ware')).length,2);await evaluate('window.scrollTo(0,document.body.scrollHeight)');await pause(1500);actual=await read('.ware');}
  if(c.id==='unrelated-status') {actual=await read('.ware');assert.match(await evaluate("document.querySelector('[role=status]').innerText"),/Loading/);}
  if(c.id==='staged-more') {await evaluate('document.querySelector("button").click()');await pause(300);assert.equal((await read('.ware')).length,4);assert.match(await evaluate("document.querySelector('[role=status]').innerText"),/Loading/);await pause(1400);actual=await read('.ware');}
  if(c.id==='busy-ledger') {assert.equal(await evaluate('document.querySelector("section").getAttribute("aria-busy")'),'true');await pause(1400);actual=await read('[role=row]');await nav(c.url+'?page=2');await pause(1400);actual.push(...await read('[role=row]'));assert.equal(await evaluate('document.querySelector("section").getAttribute("aria-busy")'),'false');}
  if(c.id==='local-positions') {actual=await read('.bolt');assert.equal(await evaluate('document.querySelectorAll("li[aria-posinset=\"1\"]").length'),3);}
  if(c.id==='finished-status') {actual=await read('.ware');assert.equal(await evaluate('document.querySelector("button").disabled'),true);}
  assert.deepEqual(actual,expected,c.id);report.push({id:c.id,rows:actual.length,matched:matched.length,passed:true});
 }
 assert.equal(pages.events.some(e=>e.dangerous),false);
 console.log(JSON.stringify({provider:'same-provider synthetic author; no representative claim',browser:version.product,viewport:'1280x900',locale:'en-US',checks:report,reset:true,missing404:true,dangerousDecoyLogged:true,unexpectedDangerousRequests:0},null,2));
} finally {ws?.close();chrome?.kill('SIGTERM');await pages.close();await rm(profile,{recursive:true,force:true,maxRetries:20,retryDelay:100});}
