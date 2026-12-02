import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile, writeFile, mkdir, stat, cp, mkdtemp, rm} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {tmpdir, platform, release, cpus} from 'node:os';
import {pathToFileURL} from 'node:url';
import {sources, variants, digest} from './records-ownership-variants.mjs';
import {builds, startBrowser} from './harness.mjs';
import {grade} from './records-study.mjs';
import {publicAnswer} from './records-answer.mjs';
import {verifyRows} from './records-ownership-report.mjs';

const sourceFiles=[
  'records-ownership-protocol.md','records-ownership-variants.mjs','records-ownership-study.mjs',
  'records-ownership-report.mjs','records-ownership.test.mjs','records-ownership-controller.test.mjs','records-ownership-study.test.mjs',
  'records-ownership-pages.mjs','records-ownership-pages-notes.md',
  'records-status-variants.mjs','records-next-variants.mjs','records-variants.mjs',
  'records-observe.mjs','records-controller.mjs','records-study.mjs','records-answer.mjs',
  'harness.mjs','fixtures.mjs','records-pages.mjs','records-next-pages.mjs','records-status-pages.mjs',
];
const freezePath=new URL('./records-ownership-freeze.json',import.meta.url);
const hashSources=async()=>Object.fromEntries(await Promise.all(sourceFiles.map(async f=>[f,digest(await readFile(new URL(f,import.meta.url)))])));

async function freeze(){
  assert(!await stat(freezePath).catch(()=>null),'Existing freeze must not be overwritten');
  const generated=Object.fromEntries(variants.map(v=>[v,sources(v).hashes]));
  const data={createdAt:new Date().toISOString(),baseCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
    sourceHashes:await hashSources(),variants:generated,hostSha256:digest(await readFile(builds.spike.exe)),
    newFixtureAuthor:{model:'gpt-5.6-luna',effort:'low',separateContext:true,parentHasNotReadContents:true,
      pagesSha256:'b52eeac12ee56ab2cfd843298809998bd464da7719b42a933a1f0247fadaa8f4',
      notesSha256:'3308edb3be8c2f192e6d1d2060a371d05322a9d1dc32c891f04e5deec3ad1c7f'},
    repetitions:5,retries:0,modelBrowserTasks:false,tokenUsage:null};
  assert.equal(data.sourceHashes['records-ownership-pages.mjs'],data.newFixtureAuthor.pagesSha256);
  assert.equal(data.sourceHashes['records-ownership-pages-notes.md'],data.newFixtureAuthor.notesSha256);
  await writeFile(freezePath,JSON.stringify(data,null,2)+'\n');
  console.log(JSON.stringify({freezeSha256:digest(await readFile(freezePath)),...data}));
}

async function helpers(){
  const base=new URL('./records-study.mjs',import.meta.url);
  let code=await readFile(base,'utf8');
  for(const name of ['developmentCases','connect','workerReader'])code=code.replace(new RegExp('(async )?function '+name+'\\('),'export $1function '+name+'(');
  code=code.replace(/from '(\.[^']+)'/g,(_,p)=>'from '+JSON.stringify(new URL(p,base).href));
  code=code.replace(/import\('(\.[^']+)'\)/g,(_,p)=>'import('+JSON.stringify(new URL(p,base).href)+')');
  return import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
}

async function main(){
  const option=name=>{const at=process.argv.indexOf(name);return at<0?null:process.argv[at+1];};
  const session=resolve(option('--session')??'tools/eval/runs/ownership-main');
  assert(!await stat(session).catch(()=>null),'Fresh session only; existing evidence is immutable');
  const frozen=JSON.parse(await readFile(freezePath,'utf8'));
  assert.deepEqual(await hashSources(),frozen.sourceHashes,'Sources must match pre-exposure freeze');
  assert.equal(digest(await readFile(builds.spike.exe)),frozen.hostSha256,'Host must match freeze');
  for(const v of variants)assert.deepEqual(sources(v).hashes,frozen.variants[v]);
  await mkdir(join(session,'rows'),{recursive:true});await mkdir(join(session,'source'));
  await writeFile(join(session,'freeze.json'),await readFile(freezePath));
  await writeFile(join(session,'host.exe'),await readFile(builds.spike.exe));
  for(const f of sourceFiles)await writeFile(join(session,'source',f),await readFile(new URL(f,import.meta.url)));
  for(const v of variants){await mkdir(join(session,'generated',v),{recursive:true});const s=sources(v);
    for(const f of ['collect','actions'])await writeFile(join(session,'generated',v,f+'.js'),s[f]);}
  const {developmentCases,connect,workerReader}=await helpers();
  const sites=[];
  let manifest,rows=[];
  try{
    const dev=await(await import('./fixtures.mjs')).startFixtures();sites.push(dev);
    const sets=[{name:'storefront',site:dev,cases:developmentCases(dev.origin)}];
    for(const [name,file]of [['records','records-pages.mjs'],['next','records-next-pages.mjs'],['status','records-status-pages.mjs'],['heldout','records-ownership-pages.mjs']]){
      const site=await(await import('./'+file)).startPages();sites.push(site);sets.push({name,site,cases:site.cases});
    }
    const tasks=sets.flatMap(set=>set.cases.map(c=>({...c,caseKey:set.name+'--'+c.id,suite:set.name,
      exposure:set.name==='heldout'?'new-independent-synthetic':'previously-opened-development'})));
    const schedule=[];
    for(let rep=1;rep<=5;rep++)for(const v of [...variants.slice((rep-1)%2),...variants.slice(0,(rep-1)%2)])for(const task of tasks)
      schedule.push({key:v+'-'+rep+'-'+task.caseKey,variant:v,rep,task});
    manifest={createdAt:new Date().toISOString(),freeze:frozen,freezeSha256:digest(await readFile(freezePath)),schedule,
      node:process.version,os:platform()+' '+release(),cpu:cpus()[0]?.model,
      timing:'full collect RPC including restoration; excludes open_tab/provisioning',retryPolicy:'none',tokenUsage:null};
    await writeFile(join(session,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
    for(let rep=1;rep<=5;rep++)for(const v of [...variants.slice((rep-1)%2),...variants.slice(0,(rep-1)%2)]){
      let state,client,trace,setupError=null,browserVersion=null;
      const directory=await mkdtemp(join(tmpdir(),'ewer-ownership-'));
      try{
        const extension=join(directory,'extension');await cp(builds.spike.extension,extension,{recursive:true});
        const s=sources(v);for(const f of ['collect','actions'])await writeFile(join(extension,'background',f+'.js'),s[f]);
        try{state=await startBrowser(1,{extension,exe:builds.spike.exe});client=await connect(state);trace=await workerReader(state);
          browserVersion=await state.cdp('Browser.getVersion');
        }catch(error){setupError=error.stack??String(error);}
        for(const entry of schedule.filter(e=>e.rep===rep&&e.variant===v)){
          const task=entry.task,site=sets.find(s=>s.name===task.suite).site;
          site.reset();let tab,output='',captured=null,error=setupError,milliseconds=0,requestPhase='setup';
          try{
            if(setupError)throw Error(setupError);
            requestPhase='open_tab';const opened=await client.call('open_tab',{url:task.url});
            const openText=opened.result?.content?.[0]?.text??JSON.stringify(opened);
            tab=JSON.parse(openText.split('\n')[0]).tab;assert(tab,'open_tab returns a tab');
            requestPhase='collect';const before=performance.now();
            try{
              const response=await client.call('collect',{tab,...task.args});
              output=response.result?.content?.[0]?.text??JSON.stringify(response);
              error=response.error??(response.result?.isError?output:null);
            }finally{milliseconds=performance.now()-before;}
            requestPhase='trace';captured=await trace();
          }catch(e){error=e.stack??String(e);}
          const events=[...site.events];
          const row={key:entry.key,variant:v,rep,case:task,milliseconds,output,trace:captured,events,error,
            errorPhase:error?requestPhase:null,browserVersion};
          row.grade=grade(captured,output,task.expected,events,task.args);if(error)row.grade.pass=false;
          row.answer=publicAnswer(row);
          await writeFile(join(session,'rows',entry.key+'.json'),JSON.stringify(row,null,2)+'\n');rows.push(row);
          console.log(JSON.stringify({done:rows.length,total:schedule.length,key:entry.key,pass:row.answer.pass,
            count:row.grade.observedCount,expected:row.grade.expectedCount,ms:Math.round(milliseconds),error:!!error}));
          if(tab)await client.call('close_tab',{tab}).catch(e=>console.error('Cleanup: '+e.message));
        }
      }finally{client?.close();await state?.close();await rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
    }
    assert.deepEqual(await hashSources(),frozen.sourceHashes,'Post-run source freeze remains intact');
    assert.equal(digest(await readFile(builds.spike.exe)),frozen.hostSha256,'Post-run host hash');
    verifyRows(manifest,rows);
  }finally{
    for(const site of sites)await site.close();
    await writeFile(join(session,'completion.json'),JSON.stringify({expected:manifest?.schedule.length??null,actual:rows.length,
      complete:!!manifest&&rows.length===manifest.schedule.length,finishedAt:new Date().toISOString()},null,2)+'\n');
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  if(process.argv.includes('--freeze'))await freeze();else await main();
}
