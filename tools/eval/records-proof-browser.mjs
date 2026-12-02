import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {verify as verifySignature} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {chromium} from '../lib/test-chromium.mjs';

export function observeProofDOM(){
  const root=document.querySelector('main[data-scope]');
  if(!root)return {scope:null,epoch:null,view:location.href,records:[],pending:false,offers:[],certificate:null};
  const memory=globalThis.__proofMemory??={nodes:new WeakMap(),next:1};
  const records=[...root.querySelectorAll('#list>article')].map(element=>{
    if(!memory.nodes.has(element))memory.nodes.set(element,memory.next++);
    return {id:element.getAttribute('data-record-id'),text:element.innerText,occurrence:String(memory.nodes.get(element))};
  });
  const offers=[...root.querySelectorAll('button[data-continuation]')].filter(e=>!e.disabled&&e.getClientRects().length).map((e,i)=>({kind:e.dataset.continuation,target:'control:'+i}));
  let certificate=null;
  try{certificate=JSON.parse(root.querySelector('#inventory-proof')?.textContent??'null');}catch{}
  return {scope:root.dataset.scope,epoch:root.dataset.epoch,view:root.dataset.page,records,
    pending:root.getAttribute('aria-busy')==='true',offers,certificate};
}

export async function executeProofDOM(action,limit){
  const root=document.querySelector('main[data-scope]'),started=performance.now();
  const signature=()=>JSON.stringify({scope:root?.dataset.scope,epoch:root?.dataset.epoch,page:root?.dataset.page,
    busy:root?.getAttribute('aria-busy'),records:[...(root?.querySelectorAll('#list>article')??[])].map(e=>[e.getAttribute('data-record-id'),e.innerText]),
    controls:[...(root?.querySelectorAll('button[data-continuation]')??[])].map(e=>[e.disabled,e.dataset.continuation])});
  const before=signature();
  return new Promise(resolve=>{
    let finished=false,timer;
    const finish=status=>{if(finished)return;finished=true;observer.disconnect();clearTimeout(timer);
      const elapsed=performance.now()-started;resolve({status,elapsed,unconfirmedMilliseconds:action.kind==='probe'?elapsed:0});};
    const observer=new MutationObserver(()=>{if(signature()!==before)finish('changed');});
    observer.observe(document.body,{childList:true,subtree:true,characterData:true,attributes:true});
    timer=setTimeout(()=>finish('timeout'),limit);
    if(action.kind==='next'||action.kind==='more'){
      const index=Number(action.target.split(':')[1]);
      const button=[...root.querySelectorAll('button[data-continuation]')].filter(e=>!e.disabled&&e.getClientRects().length)[index];
      if(button)button.click();else finish('lost');
    }
    if(signature()!==before)finish('changed');
  });
}

export async function startProofBrowser(){
  const profile=await mkdtemp(join(tmpdir(),'ewer-proof-'));
  const browser=spawn(chromium,['--headless=new','--window-size=1280,900','--no-first-run','--disable-background-timer-throttling',
    '--disable-renderer-backgrounding','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
  let socket;
  const pending=new Map();let id=0;
  const send=(method,params={},sessionId)=>new Promise((done,fail)=>{
    const next=++id;
    const timer=setTimeout(()=>{pending.delete(next);fail(Error('CDP timeout: '+method));},5000);
    pending.set(next,{done:value=>{clearTimeout(timer);done(value);},fail:error=>{clearTimeout(timer);fail(error);}});
    socket.send(JSON.stringify({id:next,method,params,sessionId}));
  });
  const close=async()=>{
    for(const entry of pending.values())entry.fail(Error('Browser closed'));pending.clear();socket?.close();
    if(browser.exitCode===null){browser.kill();await new Promise(done=>browser.once('exit',done));}
    await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  };
  try{
    let active;
    for(let i=0;i<200&&!active;i++){active=await readFile(join(profile,'DevToolsActivePort'),'utf8').catch(()=>null);if(!active)await pause(25);}
    assert(active,'Chromium did not start');
    const [port,path]=active.trim().split(/\r?\n/);
    socket=new WebSocket('ws://127.0.0.1:'+port+path);
    await new Promise((done,fail)=>{socket.onopen=done;socket.onerror=fail;});
    socket.onmessage=event=>{const message=JSON.parse(event.data),entry=pending.get(message.id);if(!entry)return;
      pending.delete(message.id);message.error?entry.fail(Error(message.error.message)):entry.done(message.result);};
    const version=await send('Browser.getVersion');
    return {version,close,async open(url,publicKey){
      const {targetId}=await send('Target.createTarget',{url:'about:blank'});
      const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
      const evaluate=async expression=>{
        const result=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},sessionId);
        assert(!result.exceptionDetails,JSON.stringify(result.exceptionDetails));return result.result.value;
      };
      await send('Page.navigate',{url},sessionId);
      let loaded=false;
      for(let i=0;i<100;i++){loaded=await evaluate('typeof window.startFixture==="function"&&document.readyState==="complete"');if(loaded)break;await pause(10);}
      assert(loaded,'Fixture did not load');
      return {evaluate,close:()=>send('Target.closeTarget',{targetId}),adapter:{
        observe:()=>evaluate('('+observeProofDOM.toString()+')()'),
        execute:(action,limit)=>evaluate('('+executeProofDOM.toString()+')('+JSON.stringify(action)+','+limit+')'),
        verify:async certificate=>{
          if(!certificate?.signature||typeof certificate.payload!=='string')return null;
          if(!verifySignature(null,Buffer.from(certificate.payload),publicKey,Buffer.from(certificate.signature,'base64')))return null;
          return JSON.parse(certificate.payload);
        }
      }};
    }};
  }catch(error){await close();throw error;}
}
