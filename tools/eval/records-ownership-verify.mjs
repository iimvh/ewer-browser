// Rehydrate exact archived verifier sources so Windows checkout newline conversion
// cannot change the bytes of the graders used to verify historical evidence.
import assert from 'node:assert/strict';
import {readFile,mkdir,mkdtemp,writeFile,rm,copyFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {verifyTaskOracles} from './records-ownership-oracles.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const archive=resolve(process.argv[2]);
const evidence=JSON.parse(gunzipSync(await readFile(archive)));
if(evidence.kind==='fixture-preflight-failure'){
  assert.equal(evidence.actualCollectorRuns,0);
  assert.equal(evidence.validationPassed,false);
  for(const [name,hash]of Object.entries(evidence.sourceHashes))assert.equal(sha(evidence.sources[name]),hash,'Failed fixture source snapshot: '+name);
  if(evidence.freezeText){
    assert.equal(sha(evidence.freezeText),evidence.freezeSha256,'Failed fixture freeze digest');
    const f=JSON.parse(evidence.freezeText);
    for(const[name,hash]of Object.entries(f.sourceHashes))assert.equal(sha(evidence.sources[name]),hash,'Failed frozen source hash');
  }
  console.log(JSON.stringify({verifiedFailedFixtureSnapshot:true,attempt:evidence.attempt,plannedCollectorRuns:evidence.plannedCollectorRuns,
    actualCollectorRuns:0,validationPassed:false,sourceCount:Object.keys(evidence.sources).length,archiveSha256:sha(await readFile(archive))}));
  process.exit(0);
}
const v2=Object.hasOwn(evidence.manifest.freeze.sourceHashes,'records-ownership-validation-v2-study.mjs');
const supplement=v2||Object.hasOwn(evidence.manifest.freeze.sourceHashes,'records-ownership-validation-study.mjs');
const freezeName=v2?'records-ownership-validation-v2-freeze.json':supplement?'records-ownership-validation-freeze.json':'records-ownership-freeze.json';
const trusted=JSON.parse(await readFile(new URL(freezeName,import.meta.url),'utf8'));
assert.deepEqual(evidence.manifest.freeze,trusted,'Archive must match versioned trusted freeze');
assert.deepEqual(JSON.parse(evidence.freezeText),trusted,'Archived freeze contents');
assert.equal(sha(evidence.freezeText),evidence.manifest.freezeSha256,'Archived freeze digest');
assert.equal(sha(Buffer.from(evidence.hostBase64,'base64')),trusted.hostSha256,'Archived host digest');
for(const [name,hash]of Object.entries(trusted.sourceHashes)){
  assert(/^[a-zA-Z0-9_.-]+$/.test(name),'Capsule filename must be local');
  assert.equal(sha(evidence.sources[name]),hash,'Archived source hash: '+name);
}
const root=await mkdtemp(join(tmpdir(),'ownership-verifier-'));
try{
  const folder=join(root,'tools','eval');await mkdir(folder,{recursive:true});
  await mkdir(join(root,'tools','lib'));
  await copyFile(new URL('../lib/test-chromium.mjs',import.meta.url),join(root,'tools','lib','test-chromium.mjs'));
  for(const [name,text]of Object.entries(evidence.sources)){
    assert(/^[a-zA-Z0-9_.-]+$/.test(name));await writeFile(join(folder,name),text);
  }
  await writeFile(join(folder,freezeName),evidence.freezeText);
  if(!supplement)console.log(JSON.stringify({sourceDerivedTaskOracles:await verifyTaskOracles(evidence,folder)}));
  if(supplement)await copyFile(new URL('./records-ownership-freeze.json',import.meta.url),join(folder,'records-ownership-freeze.json'));
  const verifier=join(folder,v2?'records-ownership-validation-v2-report.mjs':supplement?'records-ownership-validation-report.mjs':'records-ownership-report.mjs');
  const result=spawnSync(process.execPath,[verifier,'--verify-archive',archive],{stdio:'inherit',windowsHide:true});
  assert.equal(result.status,0,'Rehydrated frozen verifier must succeed');
}finally{await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
