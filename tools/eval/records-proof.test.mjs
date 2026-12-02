import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {collectProof} from './records-proof.mjs';

const row=(id,text=id)=>({id,text,occurrence:id});
const snapshot=(extra={})=>({scope:'stock',epoch:'v1',view:'one',records:[row('a')],pending:false,offers:[],certificate:null,...extra});
function adapter(sequence){
  let index=0;
  const calls=[];
  return {calls,observe:async()=>sequence[Math.min(index,sequence.length-1)],
    execute:async(action,limit)=>{calls.push({action,limit});index++;return {unconfirmedMilliseconds:action.kind==='probe'?limit:0};},
    verify:async certificate=>certificate?.valid?certificate:null};
}
const options={scope:'stock',nonce:'n',totalMilliseconds:1000,operationMilliseconds:30,explorationMilliseconds:40};
const certificate=(entries,extra={})=>({valid:true,scope:'stock',nonce:'n',epoch:'v1',entries:entries.map(r=>({id:r.id,hash:createHash('sha256').update(r.text).digest('hex')})),...extra});

test('quiet DOM and unsigned totals never establish completeness',async()=>{
  const a=adapter([snapshot({total:1})]);
  const result=await collectProof(a,options);
  assert.equal(result.status,'UNKNOWN');assert.equal(result.records.length,1);
  assert.equal(a.calls.filter(c=>c.action.kind==='probe').length,2);
  assert.equal(result.explorationRemaining,0);
});

test('a verified bound manifest certifies exact payload coverage without waiting',async()=>{
  const a=adapter([snapshot({certificate:certificate([{id:'a',text:'a'}]),pending:true})]);
  const result=await collectProof(a,options);
  assert.equal(result.status,'COMPLETE');assert.equal(a.calls.length,0);
});

test('known missing records stay an accuracy failure even after the budget ends',async()=>{
  const a=adapter([snapshot({certificate:certificate([{id:'a',text:'a'},{id:'b',text:'b'}])})]);
  const result=await collectProof(a,options);
  assert.equal(result.status,'INCOMPLETE');assert.deepEqual(result.missing,['b']);
});

test('wrong scope, nonce or epoch invalidates a verified manifest',async()=>{
  for(const extra of [{scope:'other'},{nonce:'old'},{epoch:'old'}]){
    const a=adapter([snapshot({certificate:certificate([{id:'a',text:'a'}],extra)})]);
    assert.equal((await collectProof(a,options)).status,'UNKNOWN');
  }
});

test('epoch replacement removes prior records and prior completion evidence',async()=>{
  const a=adapter([snapshot({offers:[{kind:'more',target:'more'}]}),snapshot({epoch:'v2',records:[row('b')]})]);
  const result=await collectProof(a,{...options,explorationMilliseconds:0});
  assert.deepEqual(result.records.map(r=>r.text),['b']);assert.equal(result.epochChanges,1);
});

test('same text with distinct IDs is retained; conflicting IDs cannot certify',async()=>{
  const a=adapter([snapshot({records:[row('a','same'),row('b','same')],certificate:certificate([{id:'a',text:'same'},{id:'b',text:'same'}])})]);
  assert.equal((await collectProof(a,options)).records.length,2);
  const b=adapter([snapshot({records:[row('a','x'),row('a','y')],certificate:certificate([{id:'a',text:'y'}])})]);
  assert.notEqual((await collectProof(b,options)).status,'COMPLETE');
});

test('identity-free occurrences do not collapse by matching text',async()=>{
  const a=adapter([snapshot({records:[{id:null,text:'same',occurrence:'x'},{id:null,text:'same',occurrence:'y'}]})]);
  const result=await collectProof(a,options);
  assert.equal(result.records.length,2);assert.equal(result.status,'UNKNOWN');
});

test('an unchanged pending declaration is not an unlimited retry source',async()=>{
  const a=adapter([snapshot({pending:true})]);
  const result=await collectProof(a,options);
  assert.equal(result.status,'UNKNOWN');
  assert.equal(a.calls.filter(c=>c.action.kind==='wait').length,1);
});

test('page cycles terminate without replenishing exploration',async()=>{
  const a=adapter([snapshot({offers:[{kind:'next',target:'two'}]}),snapshot({view:'two',records:[row('b')],offers:[{kind:'next',target:'one'}]}),snapshot({offers:[{kind:'next',target:'two'}]})]);
  const result=await collectProof(a,options);
  assert.equal(a.calls.filter(c=>c.action.kind==='next').length,2);
  assert.equal(result.explorationRemaining,0);
});

test('scope loss stops and cannot certify retained old-scope rows',async()=>{
  const a=adapter([snapshot({offers:[{kind:'more',target:'more'}]}),snapshot({scope:'other'})]);
  const result=await collectProof(a,options);
  assert.equal(result.reason,'scope_lost');assert.equal(result.status,'UNKNOWN');
});

test('an unresolved observation obeys the total deadline',async()=>{
  const started=performance.now();
  const result=await collectProof({observe:()=>new Promise(()=>{}),execute:async()=>{},verify:async()=>null},{...options,totalMilliseconds:30});
  assert.equal(result.reason,'deadline');assert.equal(result.status,'UNKNOWN');
  assert(performance.now()-started<300);
});

test('an unresolved action is bounded by its operation limit',async()=>{
  const started=performance.now();
  const a=adapter([snapshot({offers:[{kind:'more',target:'more'}]})]);
  a.execute=()=>new Promise(()=>{});
  const result=await collectProof(a,{...options,explorationMilliseconds:0,totalMilliseconds:800});
  assert(performance.now()-started<400);
  assert.equal(result.trace.filter(e=>e.type==='action').length,1);
});

test('new DOM nodes with unchanged logical records cannot renew a page cycle',async()=>{
  let reads=0,actions=0;
  const a={observe:async()=>snapshot({view:String(reads%2),records:[{id:String(reads%2),text:'same',occurrence:String(reads++)}],offers:[{kind:'next',target:'next'}]}),
    execute:async()=>{actions++;return {};},verify:async()=>null};
  const result=await collectProof(a,{...options,explorationMilliseconds:0});
  assert.equal(actions,2);assert.equal(result.reason,'no_action');
});
