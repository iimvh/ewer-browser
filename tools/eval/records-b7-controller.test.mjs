import assert from 'node:assert/strict';
import test from 'node:test';
import {sources} from './records-b7-variants.mjs';
const source=sources('B7').actions;
const start=source.indexOf('async function collect(tabId,state,args) {'),end=source.indexOf('\nasync function runAction',start);
assert(start>=0&&end>start);
const summary=await import('data:text/javascript;base64,'+Buffer.from(sources('S').collect).toString('base64'));

test('an exhausted uncertain scroll probe does not block owned Next',async()=>{
  const observe=()=>{},advance=()=>{};
  let page=1,navigations=0;
  const record=name=>({text:name+' $60.00',cells:null,position:null,size:null});
  const observation=()=>({records:page===1?[record('A'),record('B')]:[record('C'),record('D')],
    lock:{child:'article',parent:'div',document:String(page)},header:null,declared:null,busy:false,more:null,
    next:page===1?'http://store/two':null,scroll:page===1?1:null,statusContinuation:page===1,statedSize:null,
    scopeLost:false,rejected:0,ambiguous:false});
  const evaluate=async(_,__,fn)=>fn===observe?observation():{status:'boundary',moved:false,dataChanged:false,busy:false,milliseconds:80};
  const noop=async()=>{};
  const navigate=async(_,url)=>{navigations++;page=url.endsWith('two')?2:1;return {loaderId:String(page)};};
  const collect=Function('evaluate','observeCollection','advanceCollection','caption','ready','pageInfo','navigateTo','currentFrame','summarize','message',
    source.slice(start,end)+'\nreturn collect;')(evaluate,observe,advance,noop,noop,async()=>({url:'http://store/one'}),navigate,noop,summary.summarize,x=>x);
  const output=await collect(1,{signal:null},{min:50.01});
  assert.match(output,/Collected 4 records/);
  assert.equal(navigations,2);
  assert.deepEqual(globalThis.__recordsTrace.records.map(r=>r.text),['A $60.00','B $60.00','C $60.00','D $60.00']);
});
