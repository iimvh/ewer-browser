import assert from 'node:assert/strict';
import test from 'node:test';
import {sources} from './records-evidence-variants.mjs';
import {decideContinuation,activationBudget} from './records-continuation.mjs';
const source=sources('E1500').actions;
const start=source.indexOf('async function collect(tabId,state,args) {'),end=source.indexOf('\nasync function runAction',start);
assert(start>=0&&end>start);
const summary=await import('data:text/javascript;base64,'+Buffer.from(sources('S').collect).toString('base64'));

test('the controller spends one exploration budget across pages and skips neutral statuses',async()=>{
  const observe=()=>{},advance=()=>{};
  let page=1,stage=0,navigations=0;
  const limits=[];
  const observation=()=>({records:[{text:'Object '+page+' $60.00',cells:null,position:null,size:null}],
    lock:{child:'article',parent:'div',document:String(page)},header:null,declared:null,
    offers:stage===0?[{kind:'scroll',target:1,evidence:{kind:'instruction'}}]:page===1?[{kind:'next',target:'http://store/two',evidence:'owned-navigation'}]:[],
    pending:[],uncertainty:[{kind:'unclassified-cue',text:'Page ready.'}],
    next:stage!==0&&page===1?'http://store/two':null,scroll:stage===0?1:null,statedSize:null,scopeLost:false,rejected:0,ambiguous:false});
  const evaluate=async(_,__,fn,found,kind,limit)=>{
    if(fn===observe)return observation();
    limits.push(limit);stage++;
    return {status:'changed',dataChanged:true,moved:false,busy:false,milliseconds:900,unconfirmedMilliseconds:900};
  };
  const noop=async()=>{};
  const navigate=async(_,url)=>{navigations++;page=url.endsWith('two')?2:1;stage=0;return {loaderId:String(page)};};
  const collect=Function('evaluate','observeCollection','advanceCollection','caption','ready','pageInfo','navigateTo','currentFrame','summarize','message','decideContinuation','activationBudget',
    source.slice(start,end)+'\nreturn collect;')(evaluate,observe,advance,noop,noop,async()=>({url:'http://store/one'}),navigate,noop,summary.summarize,x=>x,decideContinuation,activationBudget);
  const output=await collect(1,{signal:null},{min:50.01});
  assert.match(output,/Collected 2 records/);assert.equal(navigations,2);
  assert.deepEqual(limits,[1500,600]);
  assert.equal(globalThis.__recordsTrace.explorationRemaining,0);
  assert.equal(globalThis.__recordsTrace.steps.length,2);
});
