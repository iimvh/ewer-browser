import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {gzipSync,gunzipSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
const script=fileURLToPath(new URL('./records-controlled-verify.mjs',import.meta.url));
const archive=fileURLToPath(new URL('./reports/records-ablation-2026-12-02/evidence.json.gz',import.meta.url));
test('frozen CLI verifier accepts retained rows and rejects changed source or hidden errors',async()=>{
  const root=await mkdtemp(join(tmpdir(),'controlled-tamper-'));
  try{
    const original=JSON.parse(gunzipSync(await readFile(archive)));
    const good=spawnSync(process.execPath,[script,archive],{encoding:'utf8',windowsHide:true});
    assert.equal(good.status,0,good.stderr);
    for(const change of [e=>{e.sources['records-ablation-variants.mjs']+='\nchanged';},e=>{e.rows[0].error='transport timeout';}]){
      const e=structuredClone(original);change(e);
      const file=join(root,'changed.json.gz');await writeFile(file,gzipSync(JSON.stringify(e)));
      const result=spawnSync(process.execPath,[script,file],{encoding:'utf8',windowsHide:true});
      assert.notEqual(result.status,0,'Changed evidence must fail the real verifier');
    }
  }finally{await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});
