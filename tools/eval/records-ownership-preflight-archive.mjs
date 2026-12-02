// Preserve rejected fixture submissions without making them runnable test suites.
import assert from 'node:assert/strict';
import {readFile,writeFile,readdir,stat} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const root=new URL('./',import.meta.url),retired=new URL('../../target/ownership-preflight-retired/',import.meta.url);
const get=async name=>readFile(await stat(new URL(name,root)).then(()=>new URL(name,root)).catch(()=>new URL(name,retired)),'utf8');
const destination=new URL('./reports/records-ownership-2026-12-02/',import.meta.url);
for(const attempt of ['v1','v2']){
  const sources={};let freezeText=null;
  if(attempt==='v1'){
    freezeText=await get('records-ownership-validation-freeze.json');
    for(const name of Object.keys(JSON.parse(freezeText).sourceHashes))sources[name]=await get(name);
  }else{
    const names=new Set([...(await readdir(root)),...await readdir(retired).catch(()=>[])]);
    for(const name of names)if(name.startsWith('records-ownership-validation-v2-'))sources[name]=await get(name);
  }
  const sourceHashes=Object.fromEntries(Object.entries(sources).map(([n,s])=>[n,sha(s)]));
  if(freezeText)for(const[n,h]of Object.entries(JSON.parse(freezeText).sourceHashes))assert.equal(sourceHashes[n],h);
  const evidence={kind:'fixture-preflight-failure',attempt,validationPassed:false,plannedCollectorRuns:80,actualCollectorRuns:0,
    model:'gpt-5.6-luna',effort:'low',sources,sourceHashes,freezeText,freezeSha256:freezeText?sha(freezeText):null,
    reasons:attempt==='v1'?[
      'Absolute URLs and full-record extrema fail schema preflight.',
      'Validator compared a different text formula, not the saved expected.texts; full-list oracle was threshold-filtered.',
      'Advertised layout variations were not implemented; no collector was invoked.'
    ]:[
      'Independent preflight review found reference-path and advertised-layout defects.',
      'Author reported unresolved browser validation after requested fixes; no pass hashes or measurement freeze exist.',
      'No collector was invoked. The original B6 already failed the direct regression gate; no passing substitute was manufactured.'
    ]};
  await writeFile(new URL('failed-preflight-'+attempt+'.json.gz',destination),gzipSync(JSON.stringify(evidence),{level:9}));
  console.log(JSON.stringify({attempt,files:Object.keys(sources).length,validationPassed:false,actualCollectorRuns:0}));
}
