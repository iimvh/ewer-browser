import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cp,mkdir,mkdtemp,readFile,writeFile,readdir,rm,stat,appendFile} from 'node:fs/promises';
import {tmpdir,cpus,loadavg,platform,release} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {builds,startBrowser} from './harness.mjs';
import {chromium} from '../lib/test-chromium.mjs';
import {fixtureTasks,startFixtures} from './fixtures.mjs';
import {sources} from './records-evidence-variants.mjs';
import {loadAgentAdapter} from './agent-collection-adapter.mjs';
import {makePrompt,gradeAgent,requestDecision,summarizeAgent} from './agent-collection-analysis.mjs';

const here=dirname(fileURLToPath(import.meta.url));
const hash=value=>createHash('sha256').update(value).digest('hex');
const save=(path,value)=>writeFile(path,JSON.stringify(value,null,2)+'\n');
const native=process.platform==='win32'?join(dirname(process.execPath),'node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe'):
  execFileSync('which',['codex'],{encoding:'utf8'}).trim();
const {adapter,source:adapterSource}=await loadAgentAdapter(native);
assert.equal(adapter.model,'gpt-5.6-luna');assert.equal(adapter.effort,'low');
const timeout=180000,maximumCalls=40,repetitions=5;
const keys=['ads','nested','mixed','widget','twins','virtual','locale','routing'];
const normalize=s=>s.replaceAll('\r\n','\n');
const sourcePaths=[
  'agent-collection-study.mjs','agent-collection-analysis.mjs','agent-collection-adapter.mjs','agent-collection-bridge.mjs','agent-collection.test.mjs','agent-collection-protocol.md',
  'codex-adapter.mjs','harness.mjs','fixtures.mjs','../lib/test-chromium.mjs',
  'records-evidence-variants.mjs','records-evidence-advance.mjs','records-continuation.mjs','records-ablation-variants.mjs',
  'records-ablation-freeze.json','records-ownership-variants.mjs','records-ownership-study.mjs','records-status-variants.mjs',
  'records-next-variants.mjs','records-variants.mjs','records-observe.mjs','records-controller.mjs',
];
async function tree(folder,prefix=''){
  const files=[];
  for(const entry of await readdir(folder,{withFileTypes:true})){
    const name=prefix+entry.name;
    if(entry.isDirectory())files.push(...await tree(join(folder,entry.name),name+'/'));
    else if(entry.isFile())files.push(name);
  }
  return files.sort();
}
const sourceHashes=async()=>Object.fromEntries(await Promise.all(sourcePaths.map(async file=>[file,hash(await readFile(join(here,file)))])));
const extensionHashes=async()=>Object.fromEntries(await Promise.all((await tree(builds.spike.extension)).map(async file=>[file,hash(await readFile(join(builds.spike.extension,file)))])));
async function generated(){
  const p={actions:await readFile(join(builds.spike.extension,'background/actions.js'),'utf8'),collect:await readFile(join(builds.spike.extension,'background/collect.js'),'utf8')};
  const e=sources('E1500');
  const outside=s=>normalize(s).replace(/^import .*from '.\/collect.js';$/m,'IMPORT').replace(/async function collect\(tabId,state,args\) \{[\s\S]*?(?=\nasync function runAction)/,'COLLECT');
  assert.equal(outside(p.actions),outside(e.actions),'Non-collector tool implementation must match');
  return {P:p,E:{actions:e.actions,collect:e.collect}};
}
let bridgeSource=await readFile(join(here,'agent-collection-bridge.mjs'),'utf8');
const bridgeImport="import {requestDecision} from './agent-collection-analysis.mjs';";
assert.equal(bridgeSource.split(bridgeImport).length,2);
bridgeSource=bridgeSource.replace(bridgeImport,requestDecision.toString());
async function boundary(variant,prefix,modelCatalog){
  const directory=await mkdtemp(join(tmpdir(),'ewer-agent-collection-'));
  const cwd=join(directory,'model');await mkdir(cwd);
  let state;
  try{
    const extension=join(directory,'extension');await cp(builds.spike.extension,extension,{recursive:true});
    const modules=(await generated())[variant];
    for(const file of ['collect','actions'])await writeFile(join(extension,'background',file+'.js'),modules[file]);
    state=await startBrowser(1,{extension,exe:builds.spike.exe});
    const bridge=join(cwd,'bridge.mjs');await writeFile(bridge,bridgeSource);
    const log=prefix+'.mcp.jsonl';await writeFile(log,'');
    const config=join(state.root,'agent-connection.json');await save(config,{program:state.program,env:state.hostEnv,log,maximumCalls});
    return {cwd,state,log,server:{command:process.execPath,args:[bridge,config],modelCatalog},async close(){
      await state.close();await rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100});
    }};
  }catch(error){await state?.close();await rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100});throw error;}
}
const mode=process.argv[2],preflight=resolve(process.argv[3]??join(here,'runs','agent-collection-preflight-v1'));
const freezePath=join(here,'agent-collection-freeze.json');
if(mode==='--preflight'){
  assert(!await stat(preflight).catch(()=>null),'Fresh preflight only');await mkdir(preflight,{recursive:true});
  const catalog=await adapter.prepareCatalog(preflight),fixture=await startFixtures();
  try{
    const captures=[];
    for(const variant of ['P','E']){
      const prefix=join(preflight,'catalog-'+variant),env=await boundary(variant,prefix,catalog);
      try{const verified=await adapter.inspectCatalog({cwd:env.cwd,server:env.server,prefix});await save(prefix+'.verified.json',verified);
        const request=JSON.parse(await readFile(prefix+'.request.json','utf8'));captures.push(request);
        console.log(JSON.stringify({catalog:variant,...verified}));}
      finally{await env.close();}
    }
    const schemas=request=>[...(request.tools??[]),...(request.input??[]).flatMap(i=>i.type==='additional_tools'?i.tools??[]:[])].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
    assert.deepEqual(schemas(captures[0]),schemas(captures[1]),'Same tool catalog on both sides');
    for(const variant of ['P','E']){
      fixture.reset();const prefix=join(preflight,'smoke-'+variant),env=await boundary(variant,prefix,catalog);
      try{const result=await adapter.invoke({cwd:env.cwd,prompt:'Open '+fixture.origin+'/. Tell me the title of the page. Do not visit any links.',server:env.server,prefix,timeout:90000});
        result.calls=await adapter.traffic(env.log);result.events=[...fixture.events];await save(prefix+'.result.json',result);
        assert.equal(result.status,'success','Model smoke '+variant);assert(result.calls.some(c=>c.name==='open_tab'),'Smoke must open a page');
        assert(result.events.some(e=>e.path==='/'),'Smoke must reach local fixture');console.log(JSON.stringify({smoke:variant,status:result.status,calls:result.calls.length,seconds:result.seconds}));}
      finally{await env.close();}
    }
    await save(join(preflight,'complete.json'),{complete:true,at:new Date().toISOString(),model:adapter.model,effort:adapter.effort,
      sourceHashes:await sourceHashes(),extensionHashes:await extensionHashes(),hostHash:hash(await readFile(builds.spike.exe)),
      generated:await generated(),bridgeHash:hash(bridgeSource),adapterHash:hash(adapterSource)});
  }catch(error){await save(join(preflight,'failure.json'),{error:String(error),at:new Date().toISOString()});throw error;}
  finally{await fixture.close();}
}else if(mode==='--freeze'){
  const check=JSON.parse(await readFile(join(preflight,'complete.json'),'utf8'));
  assert(check.complete);assert.deepEqual(await sourceHashes(),check.sourceHashes);assert.deepEqual(await extensionHashes(),check.extensionHashes);
  const tasks=fixtureTasks('http://127.0.0.1:0').map(t=>({id:t.id,path:new URL(t.url).pathname,promptTemplate:makePrompt(t.prompt),expected:t.expected}));
  assert.deepEqual(tasks.map(t=>t.id),keys);
  const schedule=[];
  for(let rep=1;rep<=repetitions;rep++){
    const ordered=[...keys.slice(rep-1),...keys.slice(0,rep-1)];
    for(let i=0;i<ordered.length;i++)for(const variant of (rep+i)%2?['P','E']:['E','P'])schedule.push({index:schedule.length,task:ordered[i],variant,rep});
  }
  const catalogs={};for(const file of ['model-catalog-original.json','model-catalog.json'])catalogs[file]=(await readFile(join(preflight,file))).toString('base64');
  const freeze={name:'agent-collection-v1',created:new Date().toISOString(),baseCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
    model:adapter.model,effort:adapter.effort,timeout,maximumCalls,repetitions,keys,tasks,schedule,catalogs,
    sourceHashes:check.sourceHashes,extensionHashes:check.extensionHashes,hostHash:check.hostHash,
    generatedHashes:Object.fromEntries(Object.entries(check.generated).map(([v,s])=>[v,Object.fromEntries(Object.entries(s).map(([f,text])=>[f,hash(text)]))])),
    bridgeHash:check.bridgeHash,adapterHash:check.adapterHash,
    host:{node:process.version,native,cliVersion:execFileSync(native,['--version'],{encoding:'utf8'}).trim(),cliHash:hash(await readFile(native)),
      chromiumHash:hash(await readFile(chromium)),platform:platform(),release:release(),cpus:cpus().length,cpu:cpus()[0]?.model,loadavg:loadavg()},
    preflightHashes:Object.fromEntries(await Promise.all((await readdir(preflight)).map(async file=>[file,hash(await readFile(join(preflight,file)))])))};
  await writeFile(freezePath,JSON.stringify(freeze,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({freeze:freezePath,rows:schedule.length,sha256:hash(await readFile(freezePath))}));
}else if(mode==='--run'){
  const session=resolve(process.argv[3]??join(here,'runs','agent-collection-v1'));
  assert(!await stat(session).catch(()=>null),'Fresh scored session only');
  const freeze=JSON.parse(await readFile(freezePath,'utf8'));
  assert.deepEqual(await sourceHashes(),freeze.sourceHashes);assert.deepEqual(await extensionHashes(),freeze.extensionHashes);
  assert.equal(hash(await readFile(builds.spike.exe)),freeze.hostHash);assert.equal(hash(await readFile(native)),freeze.host.cliHash);
  assert.equal(hash(await readFile(chromium)),freeze.host.chromiumHash);assert.equal(process.version,freeze.host.node);
  await mkdir(join(session,'runs'),{recursive:true});await mkdir(join(session,'source'));await mkdir(join(session,'extension'));
  for(const [file,digest]of Object.entries(freeze.sourceHashes)){
    const path=join(session,'source',file);await mkdir(dirname(path),{recursive:true});await writeFile(path,await readFile(join(here,file)));
  }
  await cp(builds.spike.extension,join(session,'extension'),{recursive:true});await cp(builds.spike.exe,join(session,'host.exe'));
  await writeFile(join(session,'freeze.json'),await readFile(freezePath));await writeFile(join(session,'generated-adapter.mjs'),adapterSource);await writeFile(join(session,'generated-bridge.mjs'),bridgeSource);
  for(const [file,base64]of Object.entries(freeze.catalogs))await writeFile(join(session,file),Buffer.from(base64,'base64'));
  const catalog=join(session,'model-catalog.json'),fixture=await startFixtures(),rows=[];
  const tasks=fixtureTasks(fixture.origin).map(t=>({...t,prompt:makePrompt(t.prompt),path:new URL(t.url).pathname}));
  await save(join(session,'manifest.json'),{freeze,fixtureOrigin:fixture.origin,started:new Date().toISOString()});
  await writeFile(join(session,'events.jsonl'),'');
  const event=value=>appendFile(join(session,'events.jsonl'),JSON.stringify({at:new Date().toISOString(),...value})+'\n');
  try{
    await event({type:'started'});
    for(const scheduled of freeze.schedule){
      const task=tasks.find(t=>t.id===scheduled.task),prefix=join(session,'runs',String(scheduled.index).padStart(3,'0')+'-'+scheduled.task+'-'+scheduled.variant);
      fixture.reset();let env,result;const startedAt=new Date().toISOString();
      try{
        env=await boundary(scheduled.variant,prefix,catalog);
        result=await adapter.invoke({cwd:env.cwd,prompt:task.prompt,server:env.server,prefix,timeout:freeze.timeout});
        result.calls=await adapter.traffic(env.log);
        result.browserVersion=await env.state.cdp('Browser.getVersion');
      }catch(error){result??={status:'infrastructure_error',answer:'',usage:{},seconds:null,calls:[],unexpected:[]};result.error=String(error);result.status='infrastructure_error';}
      finally{
        if(env)try{await env.close();}catch(error){result.error=String(error);result.status='infrastructure_error';}
      }
      const row={...scheduled,...result,startedAt,finishedAt:new Date().toISOString(),events:[...fixture.events],prompt:task.prompt,model:freeze.model,effort:freeze.effort};
      row.grade=gradeAgent(row,task.expected,task.path);rows.push(row);await save(prefix+'.row.json',row);
      console.log(JSON.stringify({done:rows.length,total:freeze.schedule.length,task:row.task,variant:row.variant,rep:row.rep,status:row.status,pass:row.grade.pass,calls:row.calls.length,seconds:row.seconds}));
      if(row.status==='model_error'&&/not supported|not found|not available|usage limit|quota|rate.limit/i.test(JSON.stringify(row.error))){
        await event({type:'blocked',after:row.index,error:row.error,remaining:freeze.schedule.length-rows.length});break;
      }
    }
    assert.deepEqual(await sourceHashes(),freeze.sourceHashes,'Post-run source drift');assert.deepEqual(await extensionHashes(),freeze.extensionHashes,'Post-run extension drift');
    await event({type:rows.length===freeze.schedule.length?'completed':'incomplete',retained:rows.length,planned:freeze.schedule.length});
  }catch(error){await event({type:'fatal',error:String(error)});throw error;}
  finally{
    await fixture.close();await save(join(session,'completion.json'),{retained:rows.length,planned:freeze.schedule.length,complete:rows.length===freeze.schedule.length});
    await save(join(session,'report.json'),summarizeAgent(rows,freeze.keys,freeze.schedule.length));
  }
}else throw Error('Use --preflight [new-directory], --freeze [preflight-directory], or --run [new-session]');
