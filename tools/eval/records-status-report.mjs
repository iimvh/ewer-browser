import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile,copyFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {sources,variants,digest} from './records-status-variants.mjs';
import {grade} from './records-study.mjs';
import {publicAnswer} from './records-answer.mjs';

const root=resolve('tools/eval'),output=resolve(process.argv[2]??'tools/eval/reports/records-status-2026-12-02');
const freeze=JSON.parse(await readFile(join(root,'records-status-freeze.json')));
for(const [file,hash]of Object.entries(freeze.sourceHashes))assert.equal(digest(await readFile(join(root,file))),hash,file);
assert.equal(digest(await readFile(join(root,'records-status-pages.mjs'))),freeze.freshPagesSha256);
for(const variant of variants)assert.deepEqual(sources(variant).hashes,freeze.variants[variant]);
const rows=[],manifests=[],snapshots=[];
for(const session of ['records-status-opened','records-status-fresh']){
  const folder=join(root,'runs',session),manifest=JSON.parse(await readFile(join(folder,'manifest.json'))),summary=JSON.parse(await readFile(join(folder,'summary.json')));
  assert(summary.complete);let count=0;
  for(const [file,hash]of Object.entries(manifest.sourceHashes))assert.equal(digest(await readFile(join(root,file))),hash,session+'/'+file);
  manifests.push({session,...manifest});
  for(const variant of variants){
    const source={};for(const key of ['collect','actions']){source[key]=await readFile(join(folder,'sources',variant,key+'.js'),'utf8');assert.equal(digest(source[key]),manifest.variants[variant][key]);}
    snapshots.push({session,variant,...source});
  }
  for(const file of(await readdir(folder)).filter(f=>/^B[45]-\d+-.+\.json$/.test(f)).sort()){
    const row=JSON.parse(await readFile(join(folder,file))),original=grade(row.trace,row.output,row.case.expected,row.events,row.case.args);
    if(row.error)original.pass=false;assert.deepEqual(original,row.grade);
    rows.push({session,...row,publicAnswer:publicAnswer(row)});count++;
  }
  assert.equal(count,summary.expectedRuns);assert.equal(count,summary.actualRuns);
}
await mkdir(output,{recursive:true});
const raw=gzipSync(rows.map(r=>JSON.stringify(r)).join('\n')+'\n',{mtime:0});
await writeFile(join(output,'raw.jsonl.gz'),raw);
await writeFile(join(output,'sources.json.gz'),gzipSync(JSON.stringify(snapshots),{mtime:0}));
await writeFile(join(output,'manifests.json'),JSON.stringify(manifests,null,2)+'\n');
await copyFile(join(root,'records-status-freeze.json'),join(output,'freeze.json'));
const pilotFolder=join(root,'runs/records-status-pilot');
const pilotManifest=JSON.parse(await readFile(join(pilotFolder,'manifest.json'))),pilotRows=[];
for(const file of(await readdir(pilotFolder)).filter(f=>/^B5-\d+-.+\.json$/.test(f)))pilotRows.push(JSON.parse(await readFile(join(pilotFolder,file))));
await writeFile(join(output,'pilot.jsonl.gz'),gzipSync(pilotRows.map(r=>JSON.stringify(r)).join('\n')+'\n',{mtime:0}));
await writeFile(join(output,'pilot-manifest.json'),JSON.stringify(pilotManifest,null,2)+'\n');
const pilotSource={};for(const key of ['collect','actions']){pilotSource[key]=await readFile(join(pilotFolder,'sources/B5',key+'.js'),'utf8');assert.equal(digest(pilotSource[key]),pilotManifest.variants.B5[key]);}
await writeFile(join(output,'pilot-source.json.gz'),gzipSync(JSON.stringify(pilotSource),{mtime:0}));
await copyFile(join(root,'runs/records-status-wrong-phase-progress.log'),join(output,'preflight-failure.log'));
const median=values=>{const a=[...values].sort((a,b)=>a-b);return(a[Math.floor((a.length-1)/2)]+a[Math.ceil((a.length-1)/2)])/2;};
const summary=[],regressions=[];
const lines=['# Status frontier follow-up results','','Goal: repair B4 lazy-loading coverage without hiding its original regression or claiming unmeasured model savings.','',
  `Primary calls: ${rows.length}. Excluded B5 development pilot calls: ${pilotRows.length}. Raw archive SHA256: \`${digest(raw)}\`.`, '',
  'B4 remains unchanged. B5 only adds scoped status-based continuation and loading checks. Both variants report partial. Zero confident-wrong claims are not calibrated completeness. The original 14-page set is now development; the six-page set was independently authored and frozen before candidate exposure. Same-provider synthetic authorship is not representative real-web validation.','',
  'One driver preflight attempted the six-page phase before its source was copied and failed before a manifest or collector call. The original error is preserved. The pilot and all measured generated sources are also preserved.',''];
for(const session of ['records-status-opened','records-status-fresh']){
  const selected=rows.filter(r=>r.session===session),totals=variants.map(variant=>{
    const group=selected.filter(r=>r.variant===variant);
    return {variant,runs:group.length,publicPass:group.filter(r=>r.publicAnswer.pass).length,originalPass:group.filter(r=>r.grade.pass).length,
      errors:group.filter(r=>r.error).length,unsafe:group.reduce((n,r)=>n+r.grade.unsafe,0)};
  });summary.push({session,totals});
  lines.push('## '+session,'','| Variant | Original matches | Public matches | Errors | Unsafe |','| --- | --- | --- | --- | --- |');
  for(const t of totals)lines.push(`| ${t.variant} | ${t.originalPass}/${t.runs} | ${t.publicPass}/${t.runs} | ${t.errors} | ${t.unsafe} |`);
  lines.push('','| Case | B4 matches; median ms [range] | B5 matches; median ms [range] |','| --- | --- | --- |');
  for(const id of new Set(selected.map(r=>r.case.id))){
    const groups=variants.map(v=>selected.filter(r=>r.variant===v&&r.case.id===id));
    const scores=groups.map(g=>g.filter(r=>r.publicAnswer.pass).length);
    if(scores[1]<scores[0])regressions.push({session,id,B4:scores[0],B5:scores[1]});
    lines.push(`| ${id}${groups[0][0].case.ambiguity?' (ambiguous)':''} | ${groups.map((g,i)=>`${scores[i]}/${g.length}; ${median(g.map(r=>r.milliseconds)).toFixed(0)} [${Math.min(...g.map(r=>r.milliseconds)).toFixed(0)}..${Math.max(...g.map(r=>r.milliseconds)).toFixed(0)}]`).join(' | ')} |`);
  }
  lines.push('','### Equal correct work','','Both variants must pass every repetition and the case must be non-ambiguous. All eligible cases appear.','','| Case | B4 median ms | B5 median ms | B5/B4 |','| --- | --- | --- | --- |');
  for(const id of new Set(selected.map(r=>r.case.id))){
    const group=selected.filter(r=>r.case.id===id);
    if(group[0].case.ambiguity||!group.every(r=>r.publicAnswer.pass))continue;
    const a=median(group.filter(r=>r.variant==='B4').map(r=>r.milliseconds)),b=median(group.filter(r=>r.variant==='B5').map(r=>r.milliseconds));
    lines.push(`| ${id} | ${a.toFixed(0)} | ${b.toFixed(0)} | ${(b/a).toFixed(3)} |`);
  }
  lines.push('');
}
lines.push('## Decision and limits','',regressions.length?'Per-case correctness regressions remain. No production promotion.':'No per-case correctness regression was observed in this follow-up. This does not establish the full joint target.', '',
  '- Complete answer failures remain failures even when the public status says partial. The six new cases are a falsification set, not a random website sample.',
  '- Different loading phrases, relations, and external pagination can remain unsupported. No finite keyword list or structural path proves a generic page contract.',
  '- The scoped status rules are heuristic. Model tokens, recovery calls, stable snapshots, CPU and heap cost are unmeasured.',
  '- Timing includes collect and restoration and excludes initial navigation/profile setup. Correct waiting can take longer than a prior fast error. A small timing difference does not prove zero-margin non-regression.',
  '- No B5 tuning followed six-page exposure. B4 failures and original reports remain unchanged. No model task or real-site generalization claim is made.','');
await writeFile(join(output,'summary.json'),JSON.stringify({primaryCalls:rows.length,pilotCalls:pilotRows.length,summary,regressions},null,2)+'\n');
await writeFile(join(output,'report.md'),lines.join('\n'));
console.log(JSON.stringify({output,primaryCalls:rows.length,pilotCalls:pilotRows.length,regressions,sha256:digest(raw)}));
