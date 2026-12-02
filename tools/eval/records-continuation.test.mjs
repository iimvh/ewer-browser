import assert from 'node:assert/strict';
import test from 'node:test';
import {scrollInstruction,loadingDeclaration,decideContinuation,activationBudget} from './records-continuation.mjs';

test('loading declarations reject terminal and neutral text',()=>{
  for(const text of ['Loading complete.','Loading finished.','Inventory updated.','Not loading.','All products are loaded.'])assert.equal(loadingDeclaration(text),false,text);
  for(const text of ['Loading remaining seats.','Fetching products.','Please wait for products.'])assert.equal(loadingDeclaration(text),true,text);
});
test('a neutral status is uncertainty and never a continuation offer',()=>{
  for(const text of ['Page ready.','Inventory updated.','No more products below.','Do not scroll.','Scroll back to the top.','A story about scrolling.'])assert.equal(scrollInstruction(text),null,text);
  for(const text of ['Keep scrolling to see the rest.','Scroll down for the remaining entries.','Additional ceramics continue below.','More inventory below.'])assert(scrollInstruction(text),text);
  assert.deepEqual(decideContinuation({scopeLost:false,pending:[],offers:[{kind:'next',target:'/two',evidence:'owned-control'}],uncertainty:['unclassified status']},false),{kind:'next',target:'/two',evidence:'owned-control'});
});
test('offers, declared pending work and observed coverage are separate inputs',()=>{
  const more={kind:'more',target:1,evidence:'enabled-control'},scroll={kind:'scroll',target:2,evidence:'instruction'},next={kind:'next',target:'/two',evidence:'owned-control'};
  const o={scopeLost:false,pending:[{evidence:'aria-busy'}],offers:[next,scroll,more]};
  assert.equal(decideContinuation(o,false).kind,'wait');o.pending=[];assert.equal(decideContinuation(o,false),more);
  o.offers=[next,scroll];assert.equal(decideContinuation(o,false),scroll);assert.equal(decideContinuation(o,true),next);
  o.offers=[];assert.equal(decideContinuation(o,false),null);
});
test('an explicit collection-wide exploration budget cannot renew on each page',()=>{
  const scroll={kind:'scroll'};
  assert.equal(activationBudget(scroll,0,36000),0);
  assert.equal(activationBudget(scroll,1500,36000),1500);
  assert.equal(activationBudget(scroll,400,36000),400);
  assert.equal(activationBudget(scroll,1500,120),120);
  assert.equal(activationBudget({kind:'wait'},0,36000),2500);
});
