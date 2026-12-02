import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {verifyControlled} from './records-controlled-report.mjs';
export function analyzeControlled(e){
  const [control,trial]=Object.keys(e.manifest.freeze.variants);assert(control&&trial&&Object.keys(e.manifest.freeze.variants).length===2);
  const median=values=>{const a=[...values].sort((x,y)=>x-y);return a.length?(a[Math.floor((a.length-1)/2)]+a[Math.ceil((a.length-1)/2)])/2:null;};
  const timing=values=>values.length?{median:median(values),min:Math.min(...values),max:Math.max(...values)}:null;
  const cases=e.manifest.freeze.studySpec.keys.map(key=>{
    const left=e.rows.filter(r=>r.variant===control&&r.case.caseKey===key),right=e.rows.filter(r=>r.variant===trial&&r.case.caseKey===key);
    const pairs=left.filter(r=>r.answer.pass).map(r=>({left:r,right:right.find(t=>t.rep===r.rep&&t.answer.pass)})).filter(p=>p.right);
    const a=timing(pairs.map(p=>p.left.milliseconds)),b=timing(pairs.map(p=>p.right.milliseconds));
    const waits=right.map(r=>(r.trace?.steps??[]).filter(s=>s.kind==='scroll'&&s.status==='boundary'&&!s.moved&&!s.dataChanged&&!s.busy).reduce((sum,s)=>sum+s.milliseconds,0));
    return {key,ambiguity:!!left[0].case.ambiguity,controlPasses:left.filter(r=>r.answer.pass).length,trialPasses:right.filter(r=>r.answer.pass).length,
      pairedCorrect:pairs.length,controlTiming:a,trialTiming:b,pairedDifference:timing(pairs.map(p=>p.right.milliseconds-p.left.milliseconds)),
      observedRangesSeparated:pairs.length>0&&b.min>a.max,uncertainBoundaryWait:timing(waits),
      trialAdvanceMedian:median(right.map(r=>r.trace?.phases?.advance??0))};
  });
  return {control,trial,cases,accuracyRegressions:cases.filter(c=>c.trialPasses<c.controlPasses).map(c=>c.key),
    accuracyRepairs:cases.filter(c=>c.trialPasses>c.controlPasses).map(c=>c.key),
    separatedSlowerCorrectCases:cases.filter(c=>c.observedRangesSeparated).map(c=>c.key),
    caveat:'Observed paired ranges are descriptive, not a population significance test. Uncertain-boundary wait counters identify deliberate waiting, not CPU hotspots.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const e=JSON.parse(gunzipSync(await readFile(resolve(process.argv[2]))));
  await verifyControlled(e);
  const result=analyzeControlled(e);
  await writeFile(resolve(process.argv[3]),JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify({accuracyRegressions:result.accuracyRegressions,accuracyRepairs:result.accuracyRepairs,separatedSlowerCorrectCases:result.separatedSlowerCorrectCases,
    busyLedger:result.cases.find(c=>c.key==='status--busy-ledger')}));
}
