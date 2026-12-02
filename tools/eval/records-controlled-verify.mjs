import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp,rm,copyFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
const sha=value=>createHash('sha256').update(value).digest('hex');
const archive=resolve(process.argv[2]),e=JSON.parse(gunzipSync(await readFile(archive)));
const name=e.manifest.freeze.studySpec.name;assert(/^[a-z0-9-]+$/.test(name));
const trusted=JSON.parse(await readFile(new URL(name+'-freeze.json',import.meta.url),'utf8'));
assert.deepEqual(e.manifest.freeze,trusted,'Versioned trusted freeze');
assert.deepEqual(JSON.parse(e.freezeText),trusted,'Archived freeze contents');
assert.equal(sha(e.freezeText),e.manifest.freezeSha256,'Archived freeze hash');
assert.equal(sha(Buffer.from(e.hostBase64,'base64')),trusted.hostSha256,'Host capsule hash');
for(const[file,hash]of Object.entries(trusted.sourceHashes)){
  assert(/^[a-zA-Z0-9_.-]+$/.test(file));assert.equal(sha(e.sources[file]),hash,'Source capsule: '+file);
}
for(const[v,hashes]of Object.entries(trusted.variants))for(const[file,hash]of Object.entries(hashes))assert.equal(sha(e.generated[v][file]),hash,'Generated source');
assert.equal(sha(e.driver),e.manifest.executedDriverSha256,'Executed driver hash');
const repo=fileURLToPath(new URL('../../',import.meta.url));
const legacyRef=e.sources['records-variants.mjs'].match(/export const baseCommit = '([^']+)'/)?.[1];assert(legacyRef);
const historical=execFileSync('git',['show',legacyRef+':tools/eval/fixtures.mjs'],{cwd:repo,encoding:'utf8'});
assert.equal(historical.replaceAll('\r\n','\n'),e.sources['fixtures.mjs'].replaceAll('\r\n','\n'),'Historical oracle dependency');
const root=await mkdtemp(join(tmpdir(),'ewer-controlled-verifier-'));
try{
  const folder=join(root,'tools','eval');await mkdir(folder,{recursive:true});await mkdir(join(root,'tools','lib'));
  await copyFile(new URL('../lib/test-chromium.mjs',import.meta.url),join(root,'tools','lib','test-chromium.mjs'));
  for(const[file,text]of Object.entries(e.sources)){assert(/^[a-zA-Z0-9_.-]+$/.test(file));await writeFile(join(folder,file),text);}
  await writeFile(join(folder,name+'-freeze.json'),e.freezeText);
  const result=spawnSync(process.execPath,[join(folder,'records-controlled-report.mjs'),'--verify',archive],{cwd:repo,stdio:'inherit',windowsHide:true});
  assert.equal(result.status,0,'Frozen controlled verifier must pass');
}finally{await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
