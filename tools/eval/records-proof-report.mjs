import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gzipSync,gunzipSync} from 'node:zlib';

export const digest=value=>createHash('sha256').update(value).digest('hex');
const median=values=>{const a=[...values].sort((x,y)=>x-y);return a.length?(a[Math.floor((a.length-1)/2)]+a[Math.ceil((a.length-1)/2)])/2:null;};
const distribution=a=>a.length?{median:median(a),min:Math.min(...a),max:Math.max(...a)}:null;

export function analyzeProof(rows,keys,variants){
  const summary=selected=>({runs:selected.length,correct:selected.filter(r=>!r.error&&r.grade.dataCorrect).length,
    errors:selected.filter(r=>r.error).length,falseComplete:selected.filter(r=>r.grade.falseComplete).length,
    states:Object.fromEntries(['COMPLETE','INCOMPLETE','UNKNOWN','ERROR'].map(s=>[s,selected.filter(r=>(r.result?.status??'ERROR')===s).length])),
    timing:distribution(selected.map(r=>r.milliseconds).filter(Number.isFinite)),
    totalDeadlineOvershoot:distribution(selected.map(r=>Math.max(0,(r.result?.elapsedMilliseconds??0)-1200))),
    operationTimeouts:selected.reduce((n,r)=>n+(r.result?.trace??[]).filter(e=>e.type==='action'&&e.outcome?.error).length,0),
    operationOvershoot:distribution(selected.flatMap(r=>(r.result?.trace??[]).filter(e=>e.type==='action').map(e=>Math.max(0,e.elapsed-e.limit))))});
  const pairs=[];
  for(let i=0;i<variants.length;i++)for(let j=i+1;j<variants.length;j++){
    const a=variants[i],b=variants[j];
    pairs.push({a,b,cases:keys.map(key=>{
      const first=rows.filter(r=>r.key===key&&r.variant===a);
      const paired=first.flatMap(x=>{
        const y=rows.find(r=>r.key===key&&r.variant===b&&r.rep===x.rep);
        return y&&!x.error&&!y.error&&x.grade.dataCorrect&&y.grade.dataCorrect?[{rep:x.rep,a:x.milliseconds,b:y.milliseconds,delta:y.milliseconds-x.milliseconds,statusAgreement:x.result.status===y.result.status}]:[];
      });
      return {key,count:paired.length,statusAgreement:paired.filter(p=>p.statusAgreement).length,delta:distribution(paired.map(p=>p.delta)),paired};
    })});
  }
  return {retained:rows.length,variants:Object.fromEntries(variants.map(v=>[v,summary(rows.filter(r=>r.variant===v))])),
    cases:keys.map(key=>({key,variants:Object.fromEntries(variants.map(v=>[v,summary(rows.filter(r=>r.key===key&&r.variant===v))]))})),pairs,
    llmTasks:0,tokenUsage:null,totalAgentLatency:null};
}

export async function verifyProofArchive(e,trustedFreeze){
  assert.deepEqual(e.freeze,trustedFreeze,'Versioned freeze');
  for(const [file,hash]of Object.entries(e.freeze.sourceHashes))assert.equal(digest(Buffer.from(e.sources[file],'base64')),hash,'Source bytes: '+file);
  const pagesSource=Buffer.from(e.sources['records-proof-pages.mjs'],'base64').toString('utf8');
  const {cases,gradeProof}=await import('data:text/javascript;base64,'+Buffer.from(pagesSource).toString('base64'));
  assert.deepEqual(cases.map(c=>c.key),e.freeze.keys,'Frozen corpus');
  assert.equal(new Set(e.freeze.schedule.map(s=>s.index)).size,e.freeze.schedule.length,'Unique rows');
  assert.equal(e.freeze.schedule.length,cases.length*Object.keys(e.freeze.variants).length*e.freeze.repetitions);
  assert.equal(e.rows.length,e.freeze.schedule.length,'Every planned row retained');
  let previousEnd=-Infinity;
  for(let i=0;i<e.rows.length;i++){
    const row=e.rows[i],scheduled=e.freeze.schedule[i];
    for(const field of ['index','key','variant','rep','nonce'])assert.equal(row[field],scheduled[field],field);
    assert(Number.isFinite(row.started)&&Number.isFinite(row.ended)&&row.ended>=row.started);
    assert(row.started>=previousEnd,'No overlapping calls');previousEnd=row.ended;
    const spec=cases.find(c=>c.key===row.key);
    assert.deepEqual(row.grade,gradeProof(spec,row.result),'Regraded row '+i);
    if(row.result)assert(row.result.explorationRemaining>=0&&row.result.explorationRemaining<=e.freeze.variants[row.variant].explorationMilliseconds);
  }
  assert.equal(e.events.filter(x=>x.type==='completed').length,1,'Completed full schedule');
  return analyzeProof(e.rows,e.freeze.keys,Object.keys(e.freeze.variants));
}

export async function publishProof(run,destination){
  const freeze=JSON.parse(await readFile(join(run,'freeze.json'),'utf8'));
  const sources={};
  for(const file of Object.keys(freeze.sourceHashes))sources[file]=(await readFile(join(run,'source',file))).toString('base64');
  const rows=(await readFile(join(run,'rows.jsonl'),'utf8')).trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
  const events=(await readFile(join(run,'events.jsonl'),'utf8')).trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
  const evidence={freeze,sources,rows,events};
  const trusted=JSON.parse(await readFile(new URL('./records-proof-freeze.json',import.meta.url),'utf8'));
  const report=await verifyProofArchive(evidence,trusted);
  await mkdir(destination,{recursive:true});
  const archive=gzipSync(JSON.stringify(evidence),{level:9});
  await writeFile(join(destination,'evidence.json.gz'),archive);
  await writeFile(join(destination,'report.json'),JSON.stringify(report,null,2)+'\n');
  const variants=Object.keys(freeze.variants),fmt=d=>d?d.median.toFixed(1)+' ['+d.min.toFixed(1)+', '+d.max.toFixed(1)+']':'n/a';
  const lines=['# Proof-based collector experiment','',`Retained ${report.retained}/${freeze.schedule.length} calls. New synthetic, development-exposed corpus; no historical S/E1500 efficacy comparison. No LLM task or grading.`,
    '', '| Variant | Correct data | False COMPLETE | COMPLETE | INCOMPLETE | UNKNOWN | Errors |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: |'];
  for(const v of variants){const s=report.variants[v];lines.push(`| ${v} | ${s.correct}/${s.runs} | ${s.falseComplete} | ${s.states.COMPLETE} | ${s.states.INCOMPLETE} | ${s.states.UNKNOWN} | ${s.errors} |`);}
  lines.push('','| Case | '+variants.map(v=>v+' correct').join(' | ')+' |','| --- | '+variants.map(()=>'---:').join(' | ')+' |');
  for(const c of report.cases)lines.push('| '+c.key+' | '+variants.map(v=>c.variants[v].correct+'/'+c.variants[v].runs).join(' | ')+' |');
  for(const p of report.pairs){
    lines.push('',`## Paired correct-data latency: ${p.b} minus ${p.a}`,'','Milliseconds; median [min, max]. Status agreement is separate from data correctness.',
      '', '| Case | Correct pairs | Same status | Delta ms |','| --- | ---: | ---: | ---: |');
    for(const c of p.cases)lines.push(`| ${c.key} | ${c.count} | ${c.statusAgreement} | ${fmt(c.delta)} |`);
  }
  lines.push('','All failures and operation-timeout outcomes remain in the archive. UNKNOWN never converts a missing-record result into a pass. Signed immutable manifests require a cooperative trusted application. A valid signature cannot prove the signer tells the truth. See conclusion.md for interpretation.',
    '',`Evidence SHA256: ${digest(archive)}`);
  await writeFile(join(destination,'report.md'),lines.join('\n')+'\n');
  return {report,sha256:digest(archive)};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  if(process.argv[2]==='--verify'){
    const evidence=JSON.parse(gunzipSync(await readFile(resolve(process.argv[3]))));
    const trusted=JSON.parse(await readFile(new URL('./records-proof-freeze.json',import.meta.url),'utf8'));
    const report=await verifyProofArchive(evidence,trusted);
    console.log(JSON.stringify({verified:report.retained,variants:report.variants,sha256:digest(await readFile(resolve(process.argv[3])))}));
  }else{
    const {report,sha256}=await publishProof(resolve(process.argv[2]),resolve(process.argv[3]));
    console.log(JSON.stringify({retained:report.retained,variants:report.variants,sha256}));
  }
}
