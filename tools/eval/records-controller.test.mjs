import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {sources} from './records-variants.mjs';

const summary=await import('data:text/javascript;base64,'+Buffer.from(sources('B1').collect).toString('base64'));
const source=(await readFile(new URL('./records-controller.mjs',import.meta.url),'utf8')).replace('export async function','async function');
const record=(name,position=null)=>({text:name+' $60',cells:null,position,size:null});
const observation=(records,extra={})=>({records,lock:{child:'article',parent:'div',document:'one'},
  header:null,declared:null,busy:false,more:null,next:null,scroll:null,statedSize:null,scopeLost:false,rejected:0,...extra});

async function run(read) {
  const observe=()=>{}, advance=()=>{}, state={signal:null};
  const evaluate=async(_,__,fn,...args)=>fn===observe?read(args[0]):{status:'changed'};
  const noop=async()=>{};
  const collect=Function('evaluate','observeCollection','advanceCollection','caption','ready','pageInfo','navigateTo','currentFrame','summarize','message',
    source+'\nreturn collect;')(evaluate,observe,advance,noop,noop,async()=>({url:'http://store/one'}),async()=>({loaderId:'two'}),noop,summary.summarize,x=>x);
  const output=await collect(1,state,{min:50.01});
  return {output,trace:globalThis.__recordsTrace};
}

test('local ARIA numbering does not drop distinct visible occurrences',async()=>{
  const result=await run(()=>observation([record('A',1),record('B',2),record('C',1),record('D',2)]));
  assert.match(result.output,/Collected 4 records/);
  assert.deepEqual(result.trace.records.map(r=>r.text),['A $60','B $60','C $60','D $60']);
  assert(result.trace.unresolved.includes('nonunique logical positions'));
});

test('temporary identity loss preserves previously observed data',async()=>{
  let calls=0;
  const result=await run(()=>++calls===1?observation([record('A',1),record('B',2)],{more:1}):observation([record('A'),record('C')]));
  assert.match(result.output,/Collected 3 records/);
  assert.deepEqual(result.trace.records.map(r=>r.text),['A $60','B $60','C $60']);
});

test('new positional metadata does not erase earlier unpositioned observations',async()=>{
  let calls=0;
  const result=await run(()=>++calls===1?observation([record('A'),record('B')],{more:1}):observation([record('A',1),record('C',2)]));
  assert.match(result.output,/Collected 3 records/);
});

test('a refreshed document lock protects against a later replacement collection',async()=>{
  let calls=0;
  const result=await run(lock=>{
    calls++;
    if(calls===1)return observation([record('A')],{next:'http://store/two'});
    if(calls===2)return observation([record('B')],{lock:{child:'article',parent:'div',document:'two'},more:1});
    if(lock.document==='two')return observation([],{scopeLost:true});
    return observation([record('Unrelated')]);
  });
  assert.match(result.output,/Collected 2 records/);
  assert(!result.output.includes('Unrelated'));
  assert(result.trace.unresolved.includes('collection changed'));
});
