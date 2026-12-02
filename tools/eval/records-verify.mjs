import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {resolve,join} from 'node:path';
import {grade} from './records-study.mjs';
import {publicAnswer} from './records-answer.mjs';
import {digest} from './records-variants.mjs';

const folders=process.argv.slice(2);
if(!folders.length)folders.push('tools/eval/reports/records-next-2026-12-02','tools/eval/reports/records-status-2026-12-02');
for(const folder of folders){
  const base=resolve(folder),packed=await readFile(join(base,'raw.jsonl.gz'));
  const rows=gunzipSync(packed).toString().trim().split('\n').map(line=>JSON.parse(line));
  const manifests=JSON.parse(await readFile(join(base,'manifests.json'))),summary=JSON.parse(await readFile(join(base,'summary.json')));
  assert.equal(rows.length,summary.primaryCalls+(summary.diagnosticCalls??0));
  const keys=new Set();
  for(const row of rows){
    const key=[row.session,row.variant,row.rep,row.case.id].join('/');assert(!keys.has(key),key+' duplicated');keys.add(key);
    const result=grade(row.trace,row.output,row.case.expected,row.events,row.case.args);
    if(row.error)result.pass=false;
    assert.deepEqual(result,row.grade,key+' original grade');
    assert.deepEqual(publicAnswer(row),row.publicAnswer,key+' public grade');
  }
  const snapshots=JSON.parse(gunzipSync(await readFile(join(base,'sources.json.gz'))));
  for(const manifest of manifests){
    const group=rows.filter(row=>row.session===manifest.session);
    const ids=new Set(group.map(row=>row.case.id));
    assert.equal(group.length,ids.size*Object.keys(manifest.variants).length*manifest.repetitions);
    for(const variant of Object.keys(manifest.variants)){
      const source=snapshots.find(s=>s.session===manifest.session&&s.variant===variant);assert(source);
      for(const key of ['collect','actions'])assert.equal(digest(source[key]),manifest.variants[variant][key]);
      for(const id of ids)assert.equal(group.filter(r=>r.variant===variant&&r.case.id===id).length,manifest.repetitions);
    }
  }
  const report=await readFile(join(base,'report.md'),'utf8');assert(report.includes(digest(packed)));
  console.log(JSON.stringify({folder,rows:rows.length,sha256:digest(packed),unique:true,grades:true,sources:true}));
}
