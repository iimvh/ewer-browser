import assert from 'node:assert/strict';
import test from 'node:test';
import {validateUsdFixture} from './records-fixture-gate.mjs';
const task={url:'http://127.0.0.1/shop',args:{min:50.01},expected:{texts:['A $20.00','B $60.00','B $60.00','C $80.00'],
  matchedTexts:['B $60.00','B $60.00','C $80.00'],filteredCount:3,filteredLowest:'B $60.00',filteredHighest:'C $80.00'}};
const proof={required:{click:1,navigate:1},actions:[{kind:'navigate',url:task.url},{kind:'click'}]};
test('fixture gate rejects omitted visible control text and duplicate loss',()=>{
  assert.equal(validateUsdFixture(task,task.expected.texts,proof),true);
  assert.throws(()=>validateUsdFixture(task,['A $20.00 Choose','B $60.00','B $60.00','C $80.00'],proof),/rendered/);
  assert.throws(()=>validateUsdFixture(task,['A $20.00','B $60.00','C $80.00'],proof),/rendered/);
});
test('fixture gate rejects relative URLs, filtered full-list oracles and numeric extrema',()=>{
  for(const change of [t=>t.url='/shop',t=>t.expected.texts=t.expected.matchedTexts,t=>t.expected.filteredHighest=80]){
    const changed=structuredClone(task);change(changed);assert.throws(()=>validateUsdFixture(changed,task.expected.texts,proof));
  }
});
test('fixture gate requires reference actions and checks the saved matched subset',()=>{
  assert.throws(()=>validateUsdFixture(task,task.expected.texts,{required:{click:1},actions:[]}),/reference/);
  const changed=structuredClone(task);changed.expected.matchedTexts=['C $80.00'];
  assert.throws(()=>validateUsdFixture(changed,task.expected.texts,proof),/matched/);
});
