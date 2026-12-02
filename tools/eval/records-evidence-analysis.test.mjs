import assert from 'node:assert/strict';
import test from 'node:test';
import {analyzeEvidence} from './records-evidence-analysis.mjs';
test('three-way analysis pairs only equally correct repetitions and retains failures',()=>{
  const row=(variant,rep,pass,milliseconds)=>({variant,rep,answer:{pass},case:{caseKey:'example',ambiguity:false},milliseconds,trace:{steps:[]}});
  const e={manifest:{freeze:{variants:{S:{},E0:{},E1500:{}},studySpec:{keys:['example']}}},rows:[
    row('S',1,true,100),row('S',2,true,200),row('E0',1,true,150),row('E0',2,false,1),row('E1500',1,false,1),row('E1500',2,true,300)]};
  const a=analyzeEvidence(e);
  assert.equal(a.length,3);
  assert.equal(a[0].control,'S');assert.equal(a[0].trial,'E0');
  assert.equal(a[0].cases[0].pairedCorrect,1);assert.equal(a[0].cases[0].pairedDifference.median,50);
  assert.deepEqual(a[0].accuracyRegressions,['example']);
  assert.equal(a[2].control,'E0');assert.equal(a[2].trial,'E1500');assert.equal(a[2].cases[0].pairedCorrect,0);
  assert.equal(a[2].cases[0].pairedDifference,null);
});
