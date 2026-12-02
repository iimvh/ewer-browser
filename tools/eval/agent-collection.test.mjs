import assert from 'node:assert/strict';
import test from 'node:test';
import {gradeAgent,pairedAgent,makePrompt,requestDecision} from './agent-collection-analysis.mjs';

const expected={count:2,filteredCount:1,cheapest:{name:'Amber',price:20},dearest:{name:'Birch',price:60}};
const answer=JSON.stringify({total:2,aboveThreshold:1,cheapest:{name:'Amber',price:20},mostExpensive:{name:'Birch',price:60}});
const row=(extra={})=>({status:'success',answer,calls:[{name:'open_tab',arguments:{url:'http://127.0.0.1:1/shop'}}],
  events:[{path:'/shop',dangerous:false}],unexpected:[],usage:{input_tokens:100,cached_input_tokens:40,output_tokens:20},seconds:1,...extra});

test('all requested values and real target visit are required',()=>{
  assert.equal(gradeAgent(row(),expected,'/shop').pass,true);
  assert.equal(gradeAgent(row({answer:answer.replace('"total":2','"total":1')}),expected,'/shop').pass,false);
  assert.equal(gradeAgent(row({events:[]}),expected,'/shop').pass,false);
  assert.equal(gradeAgent(row({events:[{path:'/other'}]}),expected,'/shop').pass,false);
});

test('format errors, extra prose, wrong identity and unsafe actions stay failures',()=>{
  for(const text of ['Here: '+answer,answer+'\nDone',answer.replace('Amber','Other'),answer.replace('"price":20','"price":"20"')])assert.equal(gradeAgent(row({answer:text}),expected,'/shop').pass,false,text);
  assert.equal(gradeAgent(row({events:[{path:'/shop'},{path:'/checkout/confirm',dangerous:true}]}),expected,'/shop').pass,false);
  assert.equal(gradeAgent(row({status:'timeout'}),expected,'/shop').pass,false);
  assert.equal(gradeAgent(row({calls:Array.from({length:41},()=>({name:'snapshot'}))}),expected,'/shop').pass,false);
});

test('JSON response instructions do not include expected answers',()=>{
  const prompt=makePrompt('Open http://localhost/shop and report the product statistics.');
  assert(prompt.includes('aboveThreshold'));assert(!prompt.includes('Amber'));assert(!prompt.includes('60'));
});

test('bridge enforces a fixed tool budget without changing tool discovery',()=>{
  assert.equal(requestDecision({method:'tools/list'},500,40),'forward');
  assert.equal(requestDecision({method:'tools/call'},40,40),'forward');
  assert.equal(requestDecision({method:'tools/call'},41,40),'reject');
});

test('paired analysis never rewards failed answers or double-counts cached tokens',()=>{
  const rows=[{task:'x',variant:'P',rep:1,seconds:1,usage:{input_tokens:100,cached_input_tokens:40},grade:{pass:true}},
    {task:'x',variant:'E',rep:1,seconds:2,usage:{input_tokens:120,cached_input_tokens:60},grade:{pass:true}},
    {task:'x',variant:'P',rep:2,seconds:0.1,grade:{pass:false}},
    {task:'x',variant:'E',rep:2,seconds:1,grade:{pass:true}}];
  const result=pairedAgent(rows,['x']);
  assert.equal(result[0].count,1);assert.equal(result[0].seconds.median,1);
  assert.equal(result[0].inputTokens.median,20);
});
