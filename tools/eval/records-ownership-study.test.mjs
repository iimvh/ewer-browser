import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {verifyRows, verifyCapsules, verifyProvenance} from './records-ownership-report.mjs';
import {digest} from './records-status-variants.mjs';
import {grade} from './records-study.mjs';
import {publicAnswer} from './records-answer.mjs';

const task={id:'literal',args:{min:50.01},expected:{texts:['A $60.00','A $60.00','B $70.00'],matchedTexts:['A $60.00','A $60.00','B $70.00'],filteredCount:3,filteredLowest:'A $60.00',filteredHighest:'B $70.00'}};
const output='Collected 3 records from 1 page(s).\nCompleteness: partial: unknown.\nMatched: 3 of 3.\nLowest number: A $60.00\nHighest number: B $70.00\nMatched records:\n1. A $60.00\n2. A $60.00\n3. B $70.00';
function row(){const r={key:'one',variant:'B5',rep:1,case:structuredClone(task),output,trace:{records:task.expected.texts.map(text=>({text}))},events:[],error:null,milliseconds:1};r.grade=grade(r.trace,r.output,r.case.expected,r.events,r.case.args);r.answer=publicAnswer(r);return r;}
const manifest={schedule:[{key:'one',variant:'B5',rep:1,task}]};
test('evidence rejects missing and duplicate scheduled runs',()=>{
  assert.throws(()=>verifyRows(manifest,[]),/scheduled/);
  assert.throws(()=>verifyRows(manifest,[row(),row()]),/scheduled|duplicate/);
  assert.equal(verifyRows(manifest,[row()]).length,1);
});
test('same-count replacement, multiplicity loss and errors cannot retain passing grades',()=>{
  for(const mutation of [r=>{r.trace.records[1].text='C $60.00';},r=>{r.trace.records.pop();},r=>{r.error='timeout';},r=>{r.case.expected.texts=['other'];}]){
    const r=row();mutation(r);assert.throws(()=>verifyRows(manifest,[r]),/grade|oracle|answer/);
  }
});
test('capsule verification rejects source tampering',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ownership-integrity-'));
  try{
    await mkdir(join(root,'source'));await writeFile(join(root,'source','file.mjs'),'original');
    await verifyCapsules(root,{'file.mjs':digest('original')});
    await writeFile(join(root,'source','file.mjs'),'tampered');
    await assert.rejects(verifyCapsules(root,{'file.mjs':digest('original')}),/hash/);
  }finally{await rm(root,{recursive:true,force:true});}
});
test('provenance binds freeze and host capsule to a trusted freeze digest',()=>{
  const frozen={hostSha256:digest('binary')},freezeText=JSON.stringify(frozen);
  const evidence={manifest:{freeze:frozen,freezeSha256:digest(freezeText)},freezeText,hostBase64:Buffer.from('binary').toString('base64')};
  assert.equal(verifyProvenance(evidence,digest(freezeText)),true);
  const changedHost=structuredClone(evidence);changedHost.hostBase64=Buffer.from('other').toString('base64');
  assert.throws(()=>verifyProvenance(changedHost,digest(freezeText)),/host/i);
  const changedManifest=structuredClone(evidence);changedManifest.manifest.freeze.hostSha256='changed';
  assert.throws(()=>verifyProvenance(changedManifest,digest(freezeText)),/freeze/i);
  const changedFreeze=structuredClone(evidence);changedFreeze.freezeText+=' ';
  assert.throws(()=>verifyProvenance(changedFreeze,digest(freezeText)),/freeze/i);
  assert.throws(()=>verifyProvenance(evidence,'untrusted'),/freeze/i);
});
