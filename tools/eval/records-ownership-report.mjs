import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gzipSync, gunzipSync} from 'node:zlib';
import {grade} from './records-study.mjs';
import {publicAnswer} from './records-answer.mjs';
import {digest} from './records-status-variants.mjs';

export function verifyProvenance(evidence, trustedFreezeSha256) {
  assert.equal(digest(evidence.freezeText),trustedFreezeSha256,'Trusted freeze digest');
  assert.equal(evidence.manifest.freezeSha256,trustedFreezeSha256,'Manifest freeze digest');
  assert.deepEqual(evidence.manifest.freeze,JSON.parse(evidence.freezeText),'Manifest freeze contents');
  assert.equal(digest(Buffer.from(evidence.hostBase64,'base64')),evidence.manifest.freeze.hostSha256,'Archived host hash');
  return true;
}

export function verifyRows(manifest, rows) {
  assert.equal(rows.length, manifest.schedule.length, 'All scheduled runs must be present');
  const expected = new Map(manifest.schedule.map(entry=>[entry.key,entry]));
  assert.equal(expected.size, manifest.schedule.length, 'No duplicate scheduled runs');
  const seen=new Set();
  for(const row of rows){
    assert(!seen.has(row.key),'No duplicate rows');seen.add(row.key);
    const entry=expected.get(row.key);assert(entry,'Row must be scheduled');
    assert.equal(row.variant,entry.variant);assert.equal(row.rep,entry.rep);
    assert.deepEqual(row.case,entry.task,'Frozen oracle must match scheduled task');
    const current=grade(row.trace,row.output,row.case.expected,row.events,row.case.args);
    if(row.error)current.pass=false;
    assert.deepEqual(row.grade,current,'Saved grade must equal raw regrade');
    assert.deepEqual(row.answer,publicAnswer({...row,grade:current}),'Saved public answer must equal raw regrade');
    assert(Number.isFinite(row.milliseconds)&&row.milliseconds>=0,'Elapsed time retained');
  }
  return rows;
}
export async function verifyCapsules(root, hashes) {
  for(const [file,hash] of Object.entries(hashes)){
    assert.equal(digest(await readFile(join(root,'source',file))),hash,'Source capsule hash: '+file);
  }
}
const median=values=>{
  const s=[...values].sort((a,b)=>a-b);return s.length?(s[Math.floor((s.length-1)/2)]+s[Math.ceil((s.length-1)/2)])/2:null;
};
const timing=rows=>rows.length?{median:median(rows.map(r=>r.milliseconds)),min:Math.min(...rows.map(r=>r.milliseconds)),max:Math.max(...rows.map(r=>r.milliseconds))}:null;

export function summary(manifest,rows){
  const cases=[...new Set(manifest.schedule.map(e=>e.task.caseKey))].map(key=>{
    const group=rows.filter(r=>r.case.caseKey===key);
    const variants=Object.fromEntries(['B5','B6'].map(v=>{
      const selected=group.filter(r=>r.variant===v);
      return [v,{runs:selected.length,passes:selected.filter(r=>r.answer.pass).length,
        errors:selected.filter(r=>r.error).length,falseCompleteness:selected.filter(r=>r.grade.falseCompleteness).length,
        unsafe:selected.reduce((n,r)=>n+r.grade.unsafe,0),timing:timing(selected),
        observedCounts:[...new Set(selected.map(r=>r.grade.observedCount))],
        failures:selected.filter(r=>!r.answer.pass).map(r=>({rep:r.rep,missing:r.grade.missing,extra:r.grade.extra,error:r.error,
          raw:r.grade,public:r.answer,unresolved:r.trace?.unresolved??[]}))}];
    }));
    const paired=group.filter(r=>r.variant==='B5'&&r.answer.pass&&group.some(o=>o.variant==='B6'&&o.rep===r.rep&&o.answer.pass));
    const b6=paired.map(r=>group.find(o=>o.variant==='B6'&&o.rep===r.rep));
    return {key,ambiguity:!!group[0].case.ambiguity,expectedCount:group[0].case.expected.texts.length,variants,
      equalCorrect:{pairs:paired.length,B5:timing(paired),B6:timing(b6)}};
  });
  return {scheduled:manifest.schedule.length,actual:rows.length,tokenUsage:null,agentLatency:null,
    variants:Object.fromEntries(['B5','B6'].map(v=>{const selected=rows.filter(r=>r.variant===v);return[v,{
      passes:selected.filter(r=>r.answer.pass).length,runs:selected.length,
      unambiguousPasses:selected.filter(r=>!r.case.ambiguity&&r.answer.pass).length,
      unambiguousRuns:selected.filter(r=>!r.case.ambiguity).length,
      errors:selected.filter(r=>r.error).length,unsafe:selected.reduce((n,r)=>n+r.grade.unsafe,0)}];})),cases};
}

async function report(session,destination){
  const manifest=JSON.parse(await readFile(join(session,'manifest.json'),'utf8'));
  const freezeText=await readFile(join(session,'freeze.json'),'utf8');
  const hostBase64=(await readFile(join(session,'host.exe'))).toString('base64');
  const trustedFreeze=digest(await readFile(new URL('./records-ownership-freeze.json',import.meta.url)));
  verifyProvenance({manifest,freezeText,hostBase64},trustedFreeze);
  await verifyCapsules(session,manifest.freeze.sourceHashes);
  const rows=[];
  for(const entry of manifest.schedule)rows.push(JSON.parse(await readFile(join(session,'rows',entry.key+'.json'),'utf8')));
  verifyRows(manifest,rows);
  for(const [v,hashes] of Object.entries(manifest.freeze.variants))for(const [file,hash] of Object.entries(hashes)){
    assert.equal(digest(await readFile(join(session,'generated',v,file+'.js'))),hash,'Generated module hash');
  }
  const result=summary(manifest,rows);
  const lines=['# Ownership and occurrence evaluation: B5 versus B6','',
    'Direct collector measurements. End-to-end model tokens and agent latency: NOT VERIFIED. Production collector unchanged.','',
    `Scheduled ${result.scheduled}; retained and regraded ${result.actual}. Five repetitions are repeated synthetic cases, not independent websites.`, '',
    '| Case | Ambiguous reference | Expected | B5 pass | B6 pass | B5 RPC ms median [min,max] | B6 RPC ms median [min,max] |',
    '| --- | --- | ---: | ---: | ---: | --- | --- |'];
  const fmt=t=>t?`${Math.round(t.median)} [${Math.round(t.min)},${Math.round(t.max)}]`:'n/a';
  for(const c of result.cases){const a=c.variants.B5,b=c.variants.B6;lines.push(`| ${c.key} | ${c.ambiguity?'yes':'no'} | ${c.expectedCount} | ${a.passes}/${a.runs} | ${b.passes}/${b.runs} | ${fmt(a.timing)} | ${fmt(b.timing)} |`);}
  lines.push('','## Equal-correct-work timing','', '| Case | Paired correct runs | B5 ms median [min,max] | B6 ms median [min,max] | Median B6−B5 ms |','| --- | ---: | --- | --- | ---: |');
  for(const c of result.cases){const p=c.equalCorrect;lines.push(`| ${c.key} | ${p.pairs} | ${fmt(p.B5)} | ${fmt(p.B6)} | ${p.pairs?Math.round(p.B6.median-p.B5.median):'n/a'} |`);}
  lines.push('','## Failures retained','');
  for(const c of result.cases)for(const [v,r] of Object.entries(c.variants))if(r.failures.length){
    lines.push(`- ${c.key} ${v}: ${r.failures.length}/${r.runs} failures; observed counts ${r.observedCounts.join(',')}; errors ${r.errors}; unsafe requests ${r.unsafe}. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.`);
  }
  lines.push('','## Limits','',
    'All previously opened fixtures are development data. The new 10-case set was independently authored by gpt-5.6-luna at low effort in a separate context, same provider. It is synthetic and not a representative sample of real websites. The author and reviewer are LLMs, not model-task participants. No parameter counts are provided by the model catalog; the small tier was used. All candidate completeness claims remain partial, which is not evidence of completeness calibration. Numeric parsing, arbitrary requested scope, identity-free virtualization and snapshot consistency remain open. Timings exclude browser provisioning/open_tab and include restoration. Initial delayed work may occur before the timed RPC. No production promotion follows.');
  await mkdir(destination,{recursive:true});
  await writeFile(join(destination,'report.json'),JSON.stringify(result,null,2)+'\n');
  await writeFile(join(destination,'report.md'),lines.join('\n')+'\n');
  const sources={};for(const file of Object.keys(manifest.freeze.sourceHashes))sources[file]=await readFile(join(session,'source',file),'utf8');
  const generated={};for(const v of ['B5','B6']){generated[v]={};for(const f of ['collect','actions'])generated[v][f]=await readFile(join(session,'generated',v,f+'.js'),'utf8');}
  const evidence={manifest,rows,sources,generated,freezeText,hostBase64};
  await writeFile(join(destination,'evidence.json.gz'),gzipSync(JSON.stringify(evidence),{level:9}));
  console.log(JSON.stringify({scheduled:result.scheduled,actual:result.actual,variants:result.variants,archiveSha256:digest(await readFile(join(destination,'evidence.json.gz')))}));
}

async function verifyArchive(path){
  const e=JSON.parse(gunzipSync(await readFile(path)));
  verifyProvenance(e,digest(await readFile(new URL('./records-ownership-freeze.json',import.meta.url))));
  for(const [file,hash]of Object.entries(e.manifest.freeze.sourceHashes))assert.equal(digest(e.sources[file]),hash,'Archived source hash: '+file);
  for(const [v,hashes]of Object.entries(e.manifest.freeze.variants))for(const[f,hash]of Object.entries(hashes))assert.equal(digest(e.generated[v][f]),hash,'Archived generated module hash');
  // Regrading uses these unchanged, versioned modules. Do not silently regrade with another implementation.
  for(const file of ['records-study.mjs','records-answer.mjs'])assert.equal(digest(await readFile(new URL(file,import.meta.url))),e.manifest.freeze.sourceHashes[file],'Verifier grader version');
  verifyRows(e.manifest,e.rows);
  console.log(JSON.stringify({verifiedRows:e.rows.length,summary:summary(e.manifest,e.rows).variants,archiveSha256:digest(await readFile(path))}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  if(process.argv[2]==='--verify-archive')await verifyArchive(resolve(process.argv[3]));
  else await report(resolve(process.argv[2]),resolve(process.argv[3]??'tools/eval/reports/records-ownership-2026-12-02'));
}
