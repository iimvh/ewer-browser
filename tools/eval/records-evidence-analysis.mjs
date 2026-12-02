import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {verifyControlled} from './records-controlled-report.mjs';
import {analyzeControlled} from './records-controlled-analysis.mjs';
export function analyzeEvidence(e){
  assert.deepEqual(Object.keys(e.manifest.freeze.variants),['S','E0','E1500']);
  return [['S','E0'],['S','E1500'],['E0','E1500']].map(pair=>analyzeControlled({
    ...e,manifest:{...e.manifest,freeze:{...e.manifest.freeze,variants:Object.fromEntries(pair.map(v=>[v,e.manifest.freeze.variants[v]]))}},
    rows:e.rows.filter(r=>pair.includes(r.variant))
  }));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [archive,output,mode]=process.argv.slice(2);
  const e=JSON.parse(gunzipSync(await readFile(resolve(archive))));
  await verifyControlled(e);
  const result=analyzeEvidence(e);
  if(mode==='--verify')assert.deepEqual(JSON.parse(await readFile(resolve(output),'utf8')),result,'Published three-way paired analysis');
  else await writeFile(resolve(output),JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result.map(a=>({control:a.control,trial:a.trial,accuracyRegressions:a.accuracyRegressions,accuracyRepairs:a.accuracyRepairs,
    slowerCorrectCases:a.separatedSlowerCorrectCases,busyLedger:a.cases.find(c=>c.key==='status--busy-ledger')}))));
}
