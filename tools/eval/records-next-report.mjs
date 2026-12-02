import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile,copyFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {variants,sources,digest} from './records-next-variants.mjs';
import {grade} from './records-study.mjs';
import {publicAnswer} from './records-answer.mjs';

const root=resolve('tools/eval'), output=resolve(process.argv[2]??'tools/eval/reports/records-next-2026-12-02');
const freeze=JSON.parse(await readFile(join(root,'records-next-freeze.json')));
for(const [name,hash] of Object.entries(freeze.sourceHashes))assert.equal(digest(await readFile(join(root,name))),hash,name+' changed');
assert.equal(digest(await readFile(join(root,'records-next-pages.mjs'))),freeze.freshPagesSha256);
for(const variant of variants)assert.deepEqual(sources(variant).hashes,freeze.variants[variant]);
const sessions=['records-next-development','records-next-known','records-next-fresh'];
if(await readFile(join(root,'runs/records-next-profile/summary.json')).catch(()=>null))sessions.push('records-next-profile');
const rows=[], manifests=[], snapshots=[];
for(const session of sessions){
  const folder=join(root,'runs',session), manifest=JSON.parse(await readFile(join(folder,'manifest.json'))), summary=JSON.parse(await readFile(join(folder,'summary.json')));
  assert(summary.complete,session+' incomplete');
  for(const [name,hash] of Object.entries(manifest.sourceHashes))assert.equal(digest(await readFile(join(root,name))),hash,session+'/'+name);
  for(const [variant,hashes] of Object.entries(manifest.variants)){
    const source={};
    for(const key of ['collect','actions']){
      source[key]=await readFile(join(folder,'sources',variant,key+'.js'),'utf8');
      assert.equal(digest(source[key]),hashes[key],session+'/'+variant+'/'+key);
    }
    snapshots.push({session,variant,...source});
  }
  manifests.push({session,...manifest});
  let count=0;
  for(const name of (await readdir(folder)).filter(name=>/^B[234]-\d+-.+\.json$/.test(name)).sort()){
    const row=JSON.parse(await readFile(join(folder,name)));
    const original=grade(row.trace,row.output,row.case.expected,row.events,row.case.args);
    if(row.error)original.pass=false;
    assert.deepEqual(original,row.grade,session+'/'+name+' grade changed');
    rows.push({session,...row,publicAnswer:publicAnswer(row)});count++;
  }
  assert.equal(count,summary.actualRuns);assert.equal(count,summary.expectedRuns);
}
await mkdir(output,{recursive:true});
const archive=gzipSync(rows.map(row=>JSON.stringify(row)).join('\n')+'\n',{mtime:0});
await writeFile(join(output,'raw.jsonl.gz'),archive);
await writeFile(join(output,'manifests.json'),JSON.stringify(manifests,null,2)+'\n');
await writeFile(join(output,'sources.json.gz'),gzipSync(JSON.stringify(snapshots),{mtime:0}));
await copyFile(join(root,'records-next-freeze.json'),join(output,'freeze.json'));
const pilots=[],pilotSources=[],pilotManifests=[];
for(const session of ['records-next-pilot','records-next-pilot-2','records-next-known-pilot','records-next-final-pilot','records-next-known-final-pilot']){
  const folder=join(root,'runs',session),manifest=JSON.parse(await readFile(join(folder,'manifest.json')));
  pilotManifests.push({session,...manifest});
  const source={};
  for(const key of ['collect','actions']){
    source[key]=await readFile(join(folder,'sources/B4',key+'.js'),'utf8');
    assert.equal(digest(source[key]),manifest.variants.B4[key],session+'/'+key);
  }
  pilotSources.push({session,...source});
  for(const name of (await readdir(folder)).filter(name=>/^B4-\d+-.+\.json$/.test(name)))pilots.push({session,...JSON.parse(await readFile(join(folder,name)))});
}
await writeFile(join(output,'pilots.jsonl.gz'),gzipSync(pilots.map(row=>JSON.stringify(row)).join('\n')+'\n',{mtime:0}));
await writeFile(join(output,'pilot-sources.json.gz'),gzipSync(JSON.stringify(pilotSources),{mtime:0}));
await writeFile(join(output,'pilot-manifests.json'),JSON.stringify(pilotManifests,null,2)+'\n');
const median=values=>{const a=[...values].sort((a,b)=>a-b);return(a[Math.floor((a.length-1)/2)]+a[Math.ceil((a.length-1)/2)])/2;};
const primary=rows.filter(row=>row.session!=='records-next-profile');
const lines=['# Evidence-directed collector results','','Goal: improve exact collection without increasing end-to-end tokens or latency.','',
  'These are direct browser measurements. End-to-end model tokens remain unmeasured. B4 reports partial rather than claiming a generic completeness certificate.','',
  `Primary calls: ${primary.length}. Diagnostic calls: ${rows.length-primary.length}. Excluded development pilot calls preserved: ${pilots.length}.`,
  `Raw archive SHA256: \`${digest(archive)}\`. All rows were regraded; generated sources match each manifest.`, '',
  '## Integrity and scope','',
  'B0-B3 sources, previous measurements and graders remain unchanged. The old 24 cases are development data. Fourteen new synthetic cases were authored by a separate agent from the same provider and frozen before B4 was exposed. They are not a representative real-site sample. B4 was not tuned after exposure. Source snapshots for every measured variant and every pilot are archived. Earlier pilot snapshots were reconstructed after development edits and checked against their original cryptographic hashes.','',
  'The existing pure numeric parser is retained. Unknown user intent, unstable business-data snapshots and identity-free multiplicity remain unresolved. Correct raw extraction is measured independently from confidence wording.',''];
const summary=[];
for(const session of sessions.filter(s=>s!=='records-next-profile')){
  const selected=rows.filter(row=>row.session===session),ids=[...new Set(selected.map(row=>row.case.id))];
  const totals=variants.map(variant=>{
    const group=selected.filter(row=>row.variant===variant);
    return {variant,runs:group.length,originalPass:group.filter(row=>row.grade.pass).length,publicPass:group.filter(row=>row.publicAnswer.pass).length,
      falseCompleteness:group.filter(row=>row.grade.falseCompleteness).length,partial:group.filter(row=>row.grade.confidence==='partial').length,
      errors:group.filter(row=>row.error).length,unsafe:group.reduce((n,row)=>n+row.grade.unsafe,0)};
  });
  summary.push({session,totals});
  lines.push('## '+session,'','| Variant | Original matches | Public matches | Wrong likely/proven | Partial reports | Tool errors | Unsafe |','| --- | --- | --- | --- | --- | --- | --- |');
  for(const item of totals)lines.push(`| ${item.variant} | ${item.originalPass}/${item.runs} | ${item.publicPass}/${item.runs} | ${item.falseCompleteness} | ${item.partial} | ${item.errors} | ${item.unsafe} |`);
  lines.push('','Every case remains below. Ambiguous cases are reference agreement only, not proof of inferred identity or intent. Times are collect-RPC medians in milliseconds, with minimum and maximum. Errors and wrong answers remain in the table.','','| Case | B2 matches; ms | B3 matches; ms | B4 matches; ms |','| --- | --- | --- | --- |');
  for(const id of ids){
    const cells=variants.map(variant=>selected.filter(row=>row.variant===variant&&row.case.id===id));
    lines.push(`| ${id}${cells[0][0].case.ambiguity?' (ambiguous)':''} | ${cells.map(group=>`${group.filter(row=>row.publicAnswer.pass).length}/${group.length}; ${median(group.map(row=>row.milliseconds)).toFixed(0)} [${Math.min(...group.map(row=>row.milliseconds)).toFixed(0)}..${Math.max(...group.map(row=>row.milliseconds)).toFixed(0)}]`).join(' | ')} |`);
  }
  lines.push('','### Equal-correct-work latency','','All eligible non-ambiguous cases appear. Both sides must pass the stricter public-answer check in every repetition. Ratios below one favor B4.','','| Case | Baseline | Median baseline, ms | Median B4, ms | B4 / baseline |','| --- | --- | --- | --- | --- |');
  for(const id of ids)for(const variant of ['B2','B3']){
    const before=selected.filter(row=>row.variant===variant&&row.case.id===id),after=selected.filter(row=>row.variant==='B4'&&row.case.id===id);
    if(before[0].case.ambiguity||![...before,...after].every(row=>row.publicAnswer.pass))continue;
    const a=median(before.map(row=>row.milliseconds)),b=median(after.map(row=>row.milliseconds));
    lines.push(`| ${id} | ${variant} | ${a.toFixed(0)} | ${b.toFixed(0)} | ${(b/a).toFixed(3)} |`);
  }
}
const regressions=[];
for(const session of sessions.filter(s=>s!=='records-next-profile')){
  const selected=rows.filter(row=>row.session===session);
  for(const id of new Set(selected.map(row=>row.case.id))){
    const base=selected.filter(row=>row.variant==='B2'&&row.case.id===id),candidate=selected.filter(row=>row.variant==='B4'&&row.case.id===id);
    if(base.filter(row=>row.publicAnswer.pass).length>candidate.filter(row=>row.publicAnswer.pass).length)regressions.push({session,id,baseline:base.filter(row=>row.publicAnswer.pass).length,candidate:candidate.filter(row=>row.publicAnswer.pass).length});
  }
}
lines.push('','## Correctness regressions against B2','',regressions.length?regressions.map(r=>`- ${r.session}/${r.id}: B2 ${r.baseline}/5, B4 ${r.candidate}/5.`).join('\n'):'None observed on scheduled cases.');
lines.push('','## Diagnostic phases','','Component times are awaited RPC or wait durations, not CPU measurements. B4 also records these small phase counters during primary calls; old variants record component times only in this separate diagnostic.','','| Variant | Case | Total, ms | Harvest, ms | Fixed wait, ms | Settle, ms | Advance, ms | Navigation, ms |','| --- | --- | --- | --- | --- | --- | --- | --- |');
for(const row of rows.filter(row=>row.session==='records-next-profile')){
  const p=row.trace?.phases??{};
  lines.push(`| ${row.variant} | ${row.case.id} | ${row.milliseconds.toFixed(0)} | ${(row.trace?.harvestMilliseconds??0).toFixed(1)} | ${(p.fixedWait??0).toFixed(0)} | ${(p.settle??0).toFixed(0)} | ${(p.advance??0).toFixed(0)} | ${(p.navigation??0).toFixed(0)} |`);
}
lines.push('','## Decision and limitations','',
  regressions.length?'A per-case correctness regression fails the direct promotion rule. No production promotion.':'The direct data result alone does not establish the joint end-to-end target. Production promotion remains unverified.',
  '', '- B4 always emits partial completeness. Its zero confident-wrong count is not evidence of calibrated completeness. Exact multiset and public-answer matches carry the data result.',
  '- Collect timing excludes initial navigation. Some initial loading occurs before the timed region. Initial loading failures can be faster than correct waiting; they are not evidence that the failed collector is more efficient at the same work.',
  '- Discovery, ownership, position handling, conditional expansion and waiting changed together. This study does not attribute gains to an individual component.',
  '- Atomic candidate pruning and merging perform pairwise checks. Large-DOM CPU complexity and memory use remain unmeasured; these results do not establish a linear extraction bound.',
  '- Scroll moved means geometry changed, not data arrived. Async loaders without supported progress evidence can be missed. Conservative partial reporting does not repair missing records.',
  '- The loop deadline is not a hard cancellation guarantee for awaited navigation or restoration.',
  '- Five repetitions do not prove a stable p95 or universal zero-margin non-regression. Rotation is near-balanced.',
  '- No actual model usage, competent programmatic-agent comparison, independent real-site result, CPU profile or heap profile is claimed.', '');
await writeFile(join(output,'summary.json'),JSON.stringify({primaryCalls:primary.length,diagnosticCalls:rows.length-primary.length,pilotCalls:pilots.length,summary,regressions},null,2)+'\n');
lines.splice(4,0,regressions.length?'Verdict: NOT VERIFIED. A per-case correctness regression prevents production promotion.':'Verdict: the joint end-to-end target remains NOT VERIFIED; model tokens are unmeasured.','');
await writeFile(join(output,'report.md'),lines.join('\n'));
console.log(JSON.stringify({output,primaryCalls:primary.length,diagnosticCalls:rows.length-primary.length,pilotCalls:pilots.length,regressions,sha256:digest(archive)}));
