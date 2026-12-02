import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile,readdir,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gzipSync,gunzipSync} from 'node:zlib';

const hash=value=>createHash('sha256').update(value).digest('hex');
const moduleFrom=base64=>import('data:text/javascript;base64,'+base64);
const canonical=value=>JSON.parse(JSON.stringify(value));

export function parseTraffic(text){
  const messages=text.trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
  const responses=new Map(messages.filter(m=>m.direction==='response').map(m=>[m.message.id,m]));
  const requests=messages.filter(m=>m.direction==='request'&&m.message.method==='tools/call');
  const intervals=requests.flatMap(request=>{
    const response=responses.get(request.message.id);
    if(!response)return [];
    const start=Date.parse(request.at),end=Date.parse(response.at);
    assert(end>=start,'Monotonic tool wall-clock interval');return [[start,end]];
  }).sort((a,b)=>a[0]-b[0]);
  let total=0,last=-Infinity;
  for(const [start,end]of intervals){total+=Math.max(0,end-Math.max(start,last));last=Math.max(last,end);}
  return {calls:requests.map(request=>({name:request.message.params.name,arguments:request.message.params.arguments,
    result:responses.get(request.message.id)?.message.result,error:responses.get(request.message.id)?.message.error})),
    unionToolSeconds:total/1000};
}

export async function verifyAgentEvidence(e,trusted){
  assert.deepEqual(e.freeze,trusted,'Versioned trusted freeze');
  const f=e.freeze;
  for(const [file,digest]of Object.entries(f.sourceHashes))assert.equal(hash(Buffer.from(e.sources[file],'base64')),digest,'Frozen source: '+file);
  for(const [file,digest]of Object.entries(f.extensionHashes))assert.equal(hash(Buffer.from(e.extension[file],'base64')),digest,'Extension: '+file);
  for(const [variant,files]of Object.entries(f.generatedHashes))for(const [file,digest]of Object.entries(files))assert.equal(hash(e.generated[variant][file]),digest,'Generated '+variant+'/'+file);
  assert.equal(hash(Buffer.from(e.hostBase64,'base64')),f.hostHash,'Host capsule');
  assert.equal(hash(e.adapterSource),f.adapterHash);assert.equal(hash(e.bridgeSource),f.bridgeHash);
  for(const [file,digest]of Object.entries(f.preflightHashes))assert.equal(hash(Buffer.from(e.preflight[file],'base64')),digest,'Preflight: '+file);
  const {fixtureTasks}=await moduleFrom(e.sources['fixtures.mjs']);
  const analysis=await moduleFrom(e.sources['agent-collection-analysis.mjs']);
  const oracle=fixtureTasks(e.manifest.fixtureOrigin);
  const template=fixtureTasks('http://127.0.0.1:0');
  assert.deepEqual(template.map(t=>({id:t.id,path:new URL(t.url).pathname,promptTemplate:analysis.makePrompt(t.prompt),expected:t.expected})),f.tasks,'Source-derived task oracle');
  assert.deepEqual(e.manifest.freeze,f);
  assert.equal(f.schedule.length,f.keys.length*2*f.repetitions);
  for(const task of f.keys)for(const variant of ['P','E'])for(let rep=1;rep<=f.repetitions;rep++)assert.equal(f.schedule.filter(s=>s.task===task&&s.variant===variant&&s.rep===rep).length,1);
  const catalog=[];
  for(const variant of ['P','E']){
    const request=JSON.parse(Buffer.from(e.preflight['catalog-'+variant+'.request.json'],'base64'));
    assert.equal(request.model,f.model);assert.equal(request.reasoning.effort,f.effort);
    catalog.push([...(request.tools??[]),...(request.input??[]).flatMap(i=>i.type==='additional_tools'?i.tools??[]:[])].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
  }
  assert.deepEqual(catalog[0],catalog[1],'Same outgoing tool schemas');
  let end=-Infinity;
  const timings=[];
  for(let index=0;index<e.rows.length;index++){
    const row=e.rows[index],planned=f.schedule[index];
    for(const key of ['index','task','variant','rep'])assert.equal(row[key],planned[key],key);
    assert.equal(row.model,f.model);assert.equal(row.effort,f.effort);
    const start=Date.parse(row.startedAt),finish=Date.parse(row.finishedAt);
    assert(start>=end&&finish>=start,'Non-overlapping invocation intervals');end=finish;
    const task=oracle.find(t=>t.id===row.task);
    assert.equal(row.prompt,analysis.makePrompt(task.prompt));
    assert.deepEqual(row.grade,canonical(analysis.gradeAgent(row,task.expected,new URL(task.url).pathname)),'Final-answer grade '+index);
    const prefix=String(index).padStart(3,'0')+'-'+row.task+'-'+row.variant;
    const raw=e.raw[prefix+'.jsonl'];
    if(raw!==undefined){
      const events=Buffer.from(raw,'base64').toString('utf8').trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
      const answer=events.findLast(x=>x.type==='item.completed'&&x.item?.type==='agent_message')?.item.text??'';
      const usage=events.findLast(x=>x.type==='turn.completed')?.usage??{};
      assert.equal(row.answer,answer,'Raw final answer');assert.deepEqual(row.usage,usage,'Raw token usage');
      const unexpected=events.filter(x=>x.type==='item.started'&&!['mcp_tool_call','agent_message','reasoning'].includes(x.item?.type));
      assert.deepEqual(row.unexpected,unexpected,'Raw tool policy');
    }else assert.equal(row.status,'infrastructure_error','Missing transcript only for setup failure');
    const traffic=e.raw[prefix+'.mcp.jsonl'];
    if(traffic!==undefined){
      const parsed=parseTraffic(Buffer.from(traffic,'base64').toString('utf8'));
      assert.deepEqual(row.calls,canonical(parsed.calls),'Raw MCP calls '+index);
      timings.push({index,task:row.task,variant:row.variant,toolSeconds:parsed.unionToolSeconds,
        otherSeconds:Number.isFinite(row.seconds)?row.seconds-parsed.unionToolSeconds:null});
    }
  }
  assert.deepEqual(e.completion,{retained:e.rows.length,planned:f.schedule.length,complete:e.rows.length===f.schedule.length});
  if(e.rows.length===f.schedule.length)assert(e.events.some(v=>v.type==='completed'));
  else assert(e.events.some(v=>['blocked','fatal','incomplete'].includes(v.type)),'Unexecuted rows need a retained cause');
  const report=canonical(analysis.summarizeAgent(e.rows,f.keys,f.schedule.length));
  report.unexecuted=f.schedule.slice(e.rows.length);
  report.failures=e.rows.filter(row=>!row.grade.pass).map(row=>({index:row.index,task:row.task,variant:row.variant,rep:row.rep,status:row.status,
    failedChecks:Object.entries(row.grade.checks).filter(([,value])=>!value).map(([key])=>key)}));
  report.toolNameCounts=Object.fromEntries(['P','E'].map(variant=>{
    const calls=e.rows.filter(row=>row.variant===variant).flatMap(row=>row.calls??[]);
    return [variant,Object.fromEntries([...new Set(calls.map(c=>c.name))].sort().map(name=>[name,calls.filter(c=>c.name===name).length]))];
  }));
  report.toolTiming=timings;
  report.collectorDiagnostics=e.rows.map(row=>{
    const task=oracle.find(t=>t.id===row.task);
    const first=row.calls?.findIndex(c=>c.name==='collect')??-1;
    return {index:row.index,task:row.task,variant:row.variant,rep:row.rep,finalPass:row.grade.pass,
      callsAfterFirstCollect:first<0?null:row.calls.length-first-1,
      outputs:(row.calls??[]).filter(c=>c.name==='collect').map(call=>{
        const text=(call.result?.content??[]).filter(c=>c.type==='text').map(c=>c.text).join('\n');
        const match=text.match(/Collected (\d+) records/),count=match?Number(match[1]):null;
        return {arguments:call.arguments,count,confidence:text.match(/Completeness: ([^:]+):/)?.[1]??null,
          fullTaskReferenceCount:task.expected.count,countMatchesFullTask:count===null?null:count===task.expected.count};
      })};
  });
  report.timingByVariant=Object.fromEntries(['P','E'].map(variant=>[variant,{toolSeconds:analysis.distribution(timings.filter(t=>t.variant===variant).map(t=>t.toolSeconds)),
    otherSeconds:analysis.distribution(timings.filter(t=>t.variant===variant).map(t=>t.otherSeconds))}]));
  return report;
}

export async function publishAgent(session,preflight,destination){
  const manifest=JSON.parse(await readFile(join(session,'manifest.json'),'utf8')),freeze=manifest.freeze;
  const sources={},extension={},raw={},checks={};
  for(const file of Object.keys(freeze.sourceHashes))sources[file]=(await readFile(join(session,'source',file))).toString('base64');
  for(const file of Object.keys(freeze.extensionHashes))extension[file]=(await readFile(join(session,'extension',file))).toString('base64');
  const names=(await readdir(join(session,'runs'))).sort();
  const rows=[];
  for(const name of names){
    if(name.endsWith('.row.json'))rows.push(JSON.parse(await readFile(join(session,'runs',name),'utf8')));
    else raw[name]=(await readFile(join(session,'runs',name))).toString('base64');
  }
  rows.sort((a,b)=>a.index-b.index);
  for(const file of Object.keys(freeze.preflightHashes))checks[file]=(await readFile(join(preflight,file))).toString('base64');
  const completed=JSON.parse(await readFile(join(preflight,'complete.json'),'utf8'));
  const evidence={freeze,manifest,sources,extension,raw,preflight:checks,rows,generated:completed.generated,
    hostBase64:(await readFile(join(session,'host.exe'))).toString('base64'),
    adapterSource:await readFile(join(session,'generated-adapter.mjs'),'utf8'),bridgeSource:await readFile(join(session,'generated-bridge.mjs'),'utf8'),
    events:(await readFile(join(session,'events.jsonl'),'utf8')).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse),
    completion:JSON.parse(await readFile(join(session,'completion.json'),'utf8'))};
  const trusted=JSON.parse(await readFile(new URL('./agent-collection-freeze.json',import.meta.url),'utf8'));
  const report=await verifyAgentEvidence(evidence,trusted);
  await mkdir(destination,{recursive:true});
  const compressed=gzipSync(JSON.stringify(evidence),{level:9});
  await writeFile(join(destination,'evidence.json.gz'),compressed);
  await writeFile(join(destination,'report.json'),JSON.stringify(report,null,2)+'\n');
  const lines=['# End-to-end production/E1500 agent comparison','',`${report.retained}/${report.planned} planned invocations retained. Previously opened synthetic storefront corpus. Model ${freeze.model}, effort ${freeze.effort}. No retries or LLM judge.`,
    '', '| Task | Production P | Research E |','| --- | ---: | ---: |'];
  for(const task of report.tasks)lines.push(`| ${task.task} | ${task.variants.P.passes}/${freeze.repetitions} | ${task.variants.E.passes}/${freeze.repetitions} |`);
  lines.push('','| Side | Correct / planned | Retained | Collect adoption | Observe after collect | Repeat collect | Tool errors | Missing usage |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for(const variant of ['P','E']){const s=report.variants[variant];lines.push(`| ${variant} | ${s.passes}/${freeze.schedule.filter(x=>x.variant===variant).length} | ${s.runs} | ${s.collectAdoption} | ${s.observeAfterCollect} | ${s.repeatedCollect} | ${s.toolErrors} | ${s.usageMissing} |`);}
  const fmt=v=>v?`${v.median.toFixed(3)} [${v.min.toFixed(3)}, ${v.max.toFixed(3)}]`:'n/a';
  lines.push('','## Paired final-answer-correct differences','', 'E minus P. Input tokens already include cached input tokens. These are descriptive measurements; they are not an identified causal speedup.',
    '', '| Task | Correct pairs | Seconds | Input tokens | Output tokens |','| --- | ---: | ---: | ---: | ---: |');
  for(const p of report.pairedCorrect)lines.push(`| ${p.task} | ${p.count} | ${fmt(p.seconds)} | ${fmt(p.inputTokens)} | ${fmt(p.outputTokens)} |`);
  lines.push('','Recovery sequences do not prove causal recovery. Raw answers, policy failures, fixture events, usage, CLI streams and MCP traffic are retained. No real-site or Muse/Claude parity claim is supported. Read conclusion.md before considering a production decision.',
    '',`Evidence SHA256: ${hash(compressed)}`);
  await writeFile(join(destination,'report.md'),lines.join('\n')+'\n');
  return {report,sha256:hash(compressed)};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  if(process.argv[2]==='--verify'){
    const bytes=await readFile(resolve(process.argv[3])),e=JSON.parse(gunzipSync(bytes));
    const trusted=JSON.parse(await readFile(new URL('./agent-collection-freeze.json',import.meta.url),'utf8'));
    const report=await verifyAgentEvidence(e,trusted);console.log(JSON.stringify({retained:report.retained,planned:report.planned,variants:report.variants,sha256:hash(bytes)}));
  }else{
    const {report,sha256}=await publishAgent(resolve(process.argv[2]),resolve(process.argv[3]),resolve(process.argv[4]));
    console.log(JSON.stringify({retained:report.retained,planned:report.planned,variants:report.variants,sha256}));
  }
}
