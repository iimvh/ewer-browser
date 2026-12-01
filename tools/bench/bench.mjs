// Measure what the LLM pays per step: snapshot size (tokens) and action latency.
// Usage: node tools/bench/bench.mjs [extensionDir]   (defaults to the source extension; host exe is the installed one)
import {spawn} from 'node:child_process';
import {createHash, randomBytes} from 'node:crypto';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createServer} from 'node:net';
import {createInterface} from 'node:readline';
import {setTimeout as wait} from 'node:timers/promises';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {chromium} from '../lib/test-chromium.mjs';

const home = join(process.env.LOCALAPPDATA, 'EwerBrowser');
const ext = resolve(process.argv[2] || fileURLToPath(new URL('../../apps/extension/src', import.meta.url))), exe = join(home, 'app', 'ewer-browser.exe');
const profile = await mkdtemp(join(tmpdir(), 'ewer-bench-'));
const {key} = JSON.parse(await readFile(join(ext,'manifest.json'),'utf8'));
const extensionId = createHash('sha256').update(Buffer.from(key,'base64')).digest('hex').slice(0,32).replace(/[0-9a-f]/g,c=>String.fromCharCode(97+parseInt(c,16)));
const popupUrl = 'chrome-extension://' + extensionId + '/popup/popup.html';
const l = createServer().listen(0,'127.0.0.1'); await once(l,'listening'); const port=l.address().port; await new Promise(r=>l.close(r));
const env = {...process.env, EWER_BROWSER_PORT:String(port), EWER_BROWSER_TOKEN:randomBytes(32).toString('hex')};
const browser = spawn(chromium, ['--headless=new','--window-size=1280,800','--no-first-run','--no-default-browser-check','--remote-debugging-port=0',
  '--user-data-dir='+profile, '--load-extension='+ext, '--lang=en-US', 'about:blank'], {env,stdio:'ignore'});
async function until(fn, reason, timeout=20000) {
  const deadline=Date.now()+timeout; let last;
  do { try { const v=await fn(); if (v) return v; } catch (e) { last=e.message; } await wait(150); } while (Date.now()<deadline);
  throw Error(reason+(last?': '+last:''));
}
let p, socket, cdp;
const rows=[];
const t0=()=>performance.now();
try {
  const active=await until(()=>readFile(join(profile,'DevToolsActivePort'),'utf8'),'Chrome failed');
  const [dp,path]=active.trim().split(/\r?\n/);
  socket=new WebSocket('ws://127.0.0.1:'+dp+path); await new Promise((r,j)=>{socket.onopen=r;socket.onerror=j});
  const pend=new Map(); let id=0;
  socket.onmessage=e=>{const m=JSON.parse(e.data);pend.get(m.id)?.(m);pend.delete(m.id)};
  cdp=(method,params={},sessionId)=>new Promise((r,j)=>{const s=++id;pend.set(s,m=>m.error?j(Error(m.error.message)):r(m.result));socket.send(JSON.stringify({id:s,method,params,sessionId}))});
  await until(async()=>(await cdp('Target.getTargets')).targetInfos.find(t=>t.url===popupUrl.replace('popup/popup.html','background/worker.js')),'worker missing');
  const pt=await cdp('Target.createTarget',{url:popupUrl});
  const popup=(await cdp('Target.attachToTarget',{...pt,flatten:true})).sessionId;
  const ev=async x=>(await cdp('Runtime.evaluate',{expression:x,returnByValue:true,awaitPromise:true},popup)).result.value;
  await until(()=>ev('document.querySelector("#toggle")?.disabled===false'),'toggle').catch(async e=>{throw Error(e.message+' detail='+await ev('document.body.innerText'))});
  await ev('document.querySelector("#toggle").click()');
  await until(async()=>await ev('document.querySelector("#status").textContent')==='Đã kết nối','connect',10000);
  p=spawn(exe,['mcp'],{env,stdio:['pipe','pipe','inherit']});
  const pending=new Map(); let n=0;
  createInterface({input:p.stdout}).on('line',x=>{const m=JSON.parse(x);pending.get(m.id)?.(m);pending.delete(m.id)});
  const rpc=(method,params={})=>new Promise(r=>{const i=++n;pending.set(i,r);p.stdin.write(JSON.stringify({jsonrpc:'2.0',id:i,method,params})+'\n')});
  await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'bench',version:'1'}});
  const tools=(await rpc('tools/list')).result.tools.map(t=>t.name);
  async function tool(name,args,label=name){
    const s=t0(); const r=(await rpc('tools/call',{name,arguments:args})).result; const ms=t0()-s;
    const text=r.content.filter(c=>c.type==='text').map(c=>c.text).join('\n');
    rows.push({step:label,ms:Math.round(ms),chars:text.length,tokens:Math.round(text.length/3.6),err:!!r.isError});
    if (r.isError) console.error(label,text.slice(0,300));
    if (process.env.DUMP) (await import('node:fs')).appendFileSync(process.env.DUMP,'\n\n===== '+label+' ('+Math.round(ms)+'ms)\n'+text);
    return text;
  }
  // Each step is what an agent needs to see the page after acting: one call now, two before.
  const pages=['https://en.wikipedia.org/wiki/Rust_(programming_language)','https://github.com/cordiverse/cordis','https://docs.rs/releases/search?query=serde'];
  const opened=await tool('open_tab',{url:pages[0]},'open_tab wikipedia (+snapshot)');
  const tab=JSON.parse(opened.split('\n')[0]).tab;
  await tool('snapshot',{tab,find:'Graydon Hoare'},'snapshot find wikipedia');
  await tool('scroll',{tab,pixels:1500},'scroll wikipedia');
  await tool('navigate',{tab,url:pages[1]},'navigate github (+snapshot)');
  let snap=await tool('navigate',{tab,url:pages[2]},'navigate docs.rs (+snapshot)');
  const box=snap.match(/\[(e\d+)\] (?:searchbox|textbox) "Find crate by search query"/i);
  await tool('fill',{tab,uid:box[1],value:'tokio',submit:true},'fill+submit (+changes)');
  snap=await tool('navigate',{tab,url:pages[1]},'navigate github (+snapshot)');
  const link=snap.match(/\[(e\d+)\] link "Issues[^"]*"/i);
  await tool('click',{tab,uid:link[1]},'click Issues (+changes)');
  await tool('navigate',{tab,url:'back'},'back');
  await tool('scroll',{tab,pixels:600},'scroll github');
  console.log('tools:',tools.join(','));
  console.table(rows);
} finally {
  p?.stdin.end(); if (p?.exitCode===null) p.kill();
  if (cdp) await cdp('Browser.close').catch(()=>{});
  socket?.close(); if (browser.exitCode===null) browser.kill();
  await rm(profile,{recursive:true,force:true,maxRetries:8,retryDelay:250}).catch(()=>{});
}
