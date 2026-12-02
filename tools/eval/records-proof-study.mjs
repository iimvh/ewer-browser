import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {generateKeyPairSync,randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir,appendFile,access} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {platform,arch,release} from 'node:os';
import {fileURLToPath} from 'node:url';
import {cases,renderProofPage,gradeProof} from './records-proof-pages.mjs';
import {collectProof} from './records-proof.mjs';
import {startProofBrowser} from './records-proof-browser.mjs';
import {digest,publishProof} from './records-proof-report.mjs';
import {chromium} from '../lib/test-chromium.mjs';

const folder=dirname(fileURLToPath(import.meta.url));
const freezeFile=join(folder,'records-proof-freeze.json');
const sourceFiles=['records-proof.mjs','records-proof.test.mjs','records-proof-pages.mjs','records-proof-browser.mjs',
  'records-proof-browser.test.mjs','records-proof-report.mjs','records-proof-report.test.mjs','records-proof-study.mjs','records-proof-protocol.md','../lib/test-chromium.mjs'];
const variants={C0:{explorationMilliseconds:0,certificates:true},C300:{explorationMilliseconds:300,certificates:true},
  'C300-blind':{explorationMilliseconds:300,certificates:false}};

if(process.argv[2]==='--freeze'){
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const sourceHashes={};
  for(const file of sourceFiles)sourceHashes[file]=digest(await readFile(join(folder,file)));
  const keys=cases.map(c=>c.key),names=Object.keys(variants),schedule=[];
  assert.equal(new Set(keys).size,keys.length);
  for(let rep=1;rep<=5;rep++)for(let slot=0;slot<names.length;slot++){
    const variant=names[(slot+rep-1)%names.length],shift=(rep-1+slot)%keys.length;
    for(const key of [...keys.slice(shift),...keys.slice(0,shift)])schedule.push({index:schedule.length,rep,variant,key,nonce:randomBytes(16).toString('hex')});
  }
  const freeze={name:'records-proof-v1',baseCommit:execFileSync('git',['rev-parse','HEAD'],{cwd:folder,encoding:'utf8'}).trim(),
    created:new Date().toISOString(),repetitions:5,keys,variants,schedule,sourceHashes,
    options:{scope:'stock',totalMilliseconds:1200,operationMilliseconds:300},
    publicKey:publicKey.export({type:'spki',format:'pem'}),privateKey:privateKey.export({type:'pkcs8',format:'pem'}),
    host:{node:process.version,platform:platform(),arch:arch(),release:release(),chromiumSha256:digest(await readFile(chromium))}};
  await writeFile(freezeFile,JSON.stringify(freeze,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({freeze:freezeFile,cases:keys.length,scheduled:schedule.length,sha256:digest(await readFile(freezeFile))}));
}else if(process.argv[2]==='--run'){
  const freeze=JSON.parse(await readFile(freezeFile,'utf8'));
  for(const [file,hash]of Object.entries(freeze.sourceHashes))assert.equal(digest(await readFile(join(folder,file))),hash,'Frozen source '+file);
  assert.equal(digest(await readFile(chromium)),freeze.host.chromiumSha256,'Frozen Chromium');
  assert.equal(process.version,freeze.host.node,'Frozen Node');
  const run=resolve(process.argv[3]??join(folder,'runs',freeze.name));
  await assert.rejects(access(run),'Run directory must not exist; no retries');
  await mkdir(join(run,'source'),{recursive:true});
  for(const file of Object.keys(freeze.sourceHashes)){
    const destination=join(run,'source',file);await mkdir(dirname(destination),{recursive:true});await writeFile(destination,await readFile(join(folder,file)));
  }
  await writeFile(join(run,'freeze.json'),await readFile(freezeFile));
  await writeFile(join(run,'rows.jsonl'),'');await writeFile(join(run,'events.jsonl'),'');
  const event=async value=>appendFile(join(run,'events.jsonl'),JSON.stringify({at:new Date().toISOString(),...value})+'\n');
  const server=createServer((request,response)=>{
    const url=new URL(request.url,'http://local');
    const spec=cases.find(c=>'/'+c.key===url.pathname);
    response.writeHead(spec?200:404,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
    response.end(spec?renderProofPage(spec,url.searchParams.get('nonce'),freeze.privateKey):'missing');
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser=null,group=null,groupError=null;
  try{
    await event({type:'started',run});
    for(const scheduled of freeze.schedule){
      const nextGroup=scheduled.rep+':'+scheduled.variant;
      if(nextGroup!==group){
        await browser?.close();browser=null;group=nextGroup;groupError=null;
        try{browser=await startProofBrowser();await event({type:'browser',group,version:browser.version});}
        catch(error){groupError=String(error);await event({type:'browser_error',group,error:groupError});}
      }
      const row={...scheduled,started:Date.now(),ended:null,milliseconds:null,result:null,error:null};
      const before=performance.now();let tab;
      try{
        if(groupError)throw Error(groupError);
        tab=await browser.open(origin+'/'+scheduled.key+'?nonce='+scheduled.nonce,freeze.publicKey);
        const collectStarted=performance.now();
        await tab.evaluate('window.startFixture()');
        row.result=await collectProof(tab.adapter,{...freeze.options,...freeze.variants[scheduled.variant],nonce:scheduled.nonce});
        row.milliseconds=performance.now()-collectStarted;
      }catch(error){row.error=String(error);}
      finally{
        if(tab)try{await tab.close();}catch(error){row.error=(row.error??'')+' Close: '+String(error);}
        row.ended=Date.now();row.wallMilliseconds=performance.now()-before;
        row.grade=gradeProof(cases.find(c=>c.key===scheduled.key),row.result);
        await appendFile(join(run,'rows.jsonl'),JSON.stringify(row)+'\n');
      }
      console.log(JSON.stringify({row:row.index+1,total:freeze.schedule.length,case:row.key,variant:row.variant,
        correct:row.grade.dataCorrect,status:row.result?.status,error:row.error}));
    }
    await browser?.close();browser=null;
    for(const [file,hash]of Object.entries(freeze.sourceHashes))assert.equal(digest(await readFile(join(folder,file))),hash,'Sources unchanged after measurement');
    await event({type:'completed',rows:freeze.schedule.length});
  }catch(error){await event({type:'fatal',error:String(error)});throw error;}
  finally{await browser?.close();server.closeAllConnections();await new Promise(done=>server.close(done));}
  const destination=resolve(process.argv[4]??join(folder,'reports','records-proof-2026-12-02'));
  const {report,sha256}=await publishProof(run,destination);
  console.log(JSON.stringify({published:destination,retained:report.retained,variants:report.variants,sha256}));
}else throw Error('Use --freeze or --run [new-run-directory] [report-directory]');
