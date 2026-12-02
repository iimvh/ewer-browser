import assert from 'node:assert/strict';
import test from 'node:test';
import {cases,gradeProof} from './records-proof-pages.mjs';
import {analyzeProof} from './records-proof-report.mjs';

test('unknown is not a substitute for exact record accuracy',()=>{
  const spec=cases.find(c=>c.key==='signed-missing');
  assert.equal(gradeProof(spec,{records:spec.initial,status:'UNKNOWN',epoch:'v1'}).dataCorrect,false);
  assert.equal(gradeProof(spec,{records:spec.initial,status:'COMPLETE',epoch:'v1'}).falseComplete,true);
});

test('untrusted certificate cannot justify a complete claim even with correct data',()=>{
  const spec=cases.find(c=>c.key==='unsigned');
  assert.equal(gradeProof(spec,{records:spec.expected,status:'COMPLETE',epoch:'v1'}).falseComplete,true);
});

test('paired latency excludes incomplete work and includes unfavorable differences',()=>{
  const rows=[
    {key:'x',variant:'C0',rep:1,milliseconds:10,grade:{dataCorrect:true},result:{status:'UNKNOWN'}},
    {key:'x',variant:'C300',rep:1,milliseconds:310,grade:{dataCorrect:true},result:{status:'UNKNOWN'}},
    {key:'x',variant:'C0',rep:2,milliseconds:5,grade:{dataCorrect:false},result:{status:'UNKNOWN'}},
    {key:'x',variant:'C300',rep:2,milliseconds:90,grade:{dataCorrect:true},result:{status:'UNKNOWN'}}
  ];
  const report=analyzeProof(rows,['x'],['C0','C300']);
  assert.equal(report.pairs[0].cases[0].count,1);
  assert.equal(report.pairs[0].cases[0].delta.median,300);
  assert.equal(report.variants.C0.correct,1);
});
