import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {gunzipSync} from 'node:zlib';
import {verifyPublished} from './records-published-check.mjs';
const base=new URL('./reports/records-b7-2026-12-02/',import.meta.url);
test('published tables and paired analysis must match the retained archive',async()=>{
  const e=JSON.parse(gunzipSync(await readFile(new URL('evidence.json.gz',base))));
  const root=await mkdtemp(join(tmpdir(),'published-evidence-'));
  try{
    const originals={};for(const f of ['report.json','report.md','paired-analysis.json']){originals[f]=await readFile(new URL(f,base),'utf8');await writeFile(join(root,f),originals[f]);}
    assert.equal(await verifyPublished(e,root),true);
    const changed=JSON.parse(originals['report.json']);changed.variants.B7.passes=999;
    await writeFile(join(root,'report.json'),JSON.stringify(changed));await assert.rejects(verifyPublished(e,root),/summary/);
    await writeFile(join(root,'report.json'),originals['report.json']);
    await writeFile(join(root,'report.md'),originals['report.md'].replace('440/440','439/440'));await assert.rejects(verifyPublished(e,root),/table/);
    await writeFile(join(root,'report.md'),originals['report.md']);
    const pairs=JSON.parse(originals['paired-analysis.json']);pairs.cases[0].trialPasses=999;
    await writeFile(join(root,'paired-analysis.json'),JSON.stringify(pairs));await assert.rejects(verifyPublished(e,root),/paired/);
  }finally{await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});
