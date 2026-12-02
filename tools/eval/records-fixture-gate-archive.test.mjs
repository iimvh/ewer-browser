import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {validateUsdFixture} from './records-fixture-gate.mjs';
const folder=new URL('./reports/records-ownership-2026-12-02/',import.meta.url);
const load=async(file,sha)=>{const raw=await readFile(new URL(file,folder));assert.equal(createHash('sha256').update(raw).digest('hex'),sha);return JSON.parse(gunzipSync(raw));};

test('fixture gate detects the original visible Choose mismatch without changing its saved grade',async()=>{
  const e=await load('evidence.json.gz','d7a59f5e93311094aa13e707338a7da482a5f995ebbacefd0eaf4045f97cf4a8');
  const row=e.rows.find(r=>r.key==='B5-1-heldout--amber-market');assert(row);
  assert.equal(row.trace.records.length,row.case.expected.texts.length);
  assert.throws(()=>validateUsdFixture(row.case,row.trace.records.map(r=>r.text),{required:{navigate:1},actions:[{kind:'navigate',url:row.case.url}]}),/rendered/);
  assert.equal(row.answer.pass,false);
});
test('fixture gate rejects the archived eight-case relative-URL submission',async()=>{
  const e=await load('failed-preflight-v1.json.gz','d3ab44459c042fb99dccb409c2a9a0d165ecb227228d4ca7a505c417644d0b9c');
  const code=e.sources['records-ownership-validation-pages.mjs'];
  const module=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  const site=await module.startPages();
  try{assert.equal(site.cases.length,8);for(const task of site.cases)assert.throws(()=>validateUsdFixture(task,task.expected.texts,{required:{navigate:1},actions:[]}));}
  finally{await site.close();}
});
