import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp,rm,copyFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {gzipSync,gunzipSync} from 'node:zlib';
import {digest} from './records-ownership-variants.mjs';
import {verifyRows,verifyProvenance} from './records-ownership-report.mjs';
import {verifyTaskOracles} from './records-ownership-oracles.mjs';

const median=values=>{const s=[...values].sort((a,b)=>a-b);return s.length?(s[Math.floor((s.length-1)/2)]+s[Math.ceil((s.length-1)/2)])/2:null;};
const times=rows=>rows.length?{median:median(rows.map(r=>r.milliseconds)),min:Math.min(...rows.map(r=>r.milliseconds)),max:Math.max(...rows.map(r=>r.milliseconds))}:null;

export function summarizeControlled(e){
  const variants=Object.keys(e.manifest.freeze.variants);
  const keys=e.manifest.freeze.studySpec.keys;
  const cases=keys.map(key=>({key,variants:Object.fromEntries(variants.map(v=>{
    const rows=e.rows.filter(r=>r.variant===v&&r.case.caseKey===key);
    return[v,{runs:rows.length,passes:rows.filter(r=>r.answer.pass).length,errors:rows.filter(r=>r.error).length,
      unsafe:rows.reduce((n,r)=>n+r.grade.unsafe,0),timing:times(rows),correctTiming:times(rows.filter(r=>r.answer.pass)),
      counts:[...new Set(rows.map(r=>r.grade.observedCount))],expected:rows[0]?.grade.expectedCount,
      stops:[...new Set(rows.map(r=>r.trace?.stop??r.error))],
      phases:Object.fromEntries(['harvest','advance','navigation','restoration'].map(p=>[p,median(rows.map(r=>r.trace?.phases?.[p]??0))]))}];
  }))}));
  return {scheduled:e.manifest.schedule.length,retained:e.rows.length,cases,
    variants:Object.fromEntries(variants.map(v=>{const rows=e.rows.filter(r=>r.variant===v);return[v,{runs:rows.length,passes:rows.filter(r=>r.answer.pass).length,
      errors:rows.filter(r=>r.error).length,unsafe:rows.reduce((n,r)=>n+r.grade.unsafe,0)}];})),
    modelTokenUsage:null,totalAgentLatency:null};
}

export async function verifyControlled(e,base=new URL('./',import.meta.url)){
  const f=e.manifest.freeze;
  const trusted=JSON.parse(await readFile(new URL(f.studySpec.name+'-freeze.json',base),'utf8'));
  assert.deepEqual(f,trusted,'Versioned trusted freeze');
  verifyProvenance(e,digest(e.freezeText));
  for(const[file,hash]of Object.entries(f.sourceHashes))assert.equal(digest(e.sources[file]),hash,'Source capsule hash: '+file);
  for(const[v,hashes]of Object.entries(f.variants))for(const[file,hash]of Object.entries(hashes))assert.equal(digest(e.generated[v][file]),hash,'Generated module hash');
  assert.equal(digest(e.driver),e.manifest.executedDriverSha256,'Executed driver hash');
  const planned=f.studySpec.keys.length*Object.keys(f.variants).length*f.repetitions;
  assert.equal(e.manifest.schedule.length,planned,'Preregistered factorial schedule count');
  for(const v of Object.keys(f.variants))for(let rep=1;rep<=f.repetitions;rep++){
    const keys=e.manifest.schedule.filter(s=>s.variant===v&&s.rep===rep).map(s=>s.task.caseKey).sort();
    assert.deepEqual(keys,[...f.studySpec.keys].sort(),'Every factorial cell includes every preregistered case');
  }
  verifyRows(e.manifest,e.rows);
  const temp=await mkdtemp(join(tmpdir(),'ewer-source-oracles-'));
  try{
    const folder=join(temp,'tools','eval');await mkdir(folder,{recursive:true});await mkdir(join(temp,'tools','lib'));
    await copyFile(new URL('../lib/test-chromium.mjs',base),join(temp,'tools','lib','test-chromium.mjs'));
    for(const[file,text]of Object.entries(e.sources)){assert(/^[a-zA-Z0-9_.-]+$/.test(file));await writeFile(join(folder,file),text);}
    await verifyTaskOracles(e,folder,f.studySpec.keys);
  }finally{await rm(temp,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
  return summarizeControlled(e);
}

async function report(session,destination){
  const manifest=JSON.parse(await readFile(join(session,'manifest.json'),'utf8'));
  const rows=[];for(const s of manifest.schedule)rows.push(JSON.parse(await readFile(join(session,'rows',s.key+'.json'),'utf8')));
  const sources={};for(const f of Object.keys(manifest.freeze.sourceHashes))sources[f]=await readFile(join(session,'source',f),'utf8');
  const generated={};for(const v of Object.keys(manifest.freeze.variants)){generated[v]={};for(const f of ['collect','actions'])generated[v][f]=await readFile(join(session,'generated',v,f+'.js'),'utf8');}
  const e={manifest,rows,sources,generated,freezeText:await readFile(join(session,'freeze.json'),'utf8'),
    hostBase64:(await readFile(join(session,'host.exe'))).toString('base64'),driver:await readFile(join(session,'executed-driver.mjs'),'utf8')};
  const summary=await verifyControlled(e);
  await mkdir(destination,{recursive:true});
  await writeFile(join(destination,'evidence.json.gz'),gzipSync(JSON.stringify(e),{level:9}));
  await writeFile(join(destination,'report.json'),JSON.stringify(summary,null,2)+'\n');
  const variants=Object.keys(manifest.freeze.variants),fmt=t=>t?`${Math.round(t.median)} [${Math.round(t.min)},${Math.round(t.max)}]`:'n/a';
  const lines=['# Controlled collector comparison','',`Retained and regraded ${summary.retained}/${summary.scheduled} scheduled calls. No scored LLM tasks. Token and total agent latency remain unmeasured.`, '',
    '| Case | '+variants.map(v=>v+' correct').join(' | ')+' |','| --- | '+variants.map(()=>'---:').join(' | ')+' |'];
  for(const c of summary.cases)lines.push('| '+c.key+' | '+variants.map(v=>`${c.variants[v].passes}/${c.variants[v].runs}`).join(' | ')+' |');
  lines.push('','## Full collector RPC milliseconds','', '| Case | '+variants.join(' | ')+' |','| --- | '+variants.map(()=>'---').join(' | ')+' |');
  for(const c of summary.cases)lines.push('| '+c.key+' | '+variants.map(v=>fmt(c.variants[v].timing)).join(' | ')+' |');
  lines.push('','Timings are descriptive medians and ranges. Incomplete work is not an equal-correct-work comparison. Phase counters, correct-only timings, errors, counts and stop reasons remain in report.json. Read conclusion.md before making an advancement decision.');
  await writeFile(join(destination,'report.md'),lines.join('\n')+'\n');
  console.log(JSON.stringify({scheduled:summary.scheduled,retained:summary.retained,variants:summary.variants,sha256:digest(await readFile(join(destination,'evidence.json.gz')))}));
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  if(process.argv[2]==='--verify'){
    const e=JSON.parse(gunzipSync(await readFile(resolve(process.argv[3]))));const r=await verifyControlled(e);
    console.log(JSON.stringify({verifiedRows:r.retained,variants:r.variants,sha256:digest(await readFile(resolve(process.argv[3])))}));
  }else await report(resolve(process.argv[2]),resolve(process.argv[3]));
}
