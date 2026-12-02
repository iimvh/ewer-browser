import assert from 'node:assert/strict';
import {resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';

// This checks provenance of the saved oracle, not whether a fixture's oracle is
// semantically correct. The ten defective references deliberately stay defective.
export async function verifyTaskOracles(evidence, folder) {
  const base=folder instanceof URL?folder:pathToFileURL(resolve(folder)+sep);
  const fixture=await import(new URL('fixtures.mjs',base).href);
  const study=evidence.sources['records-study.mjs'];
  const begin=study.indexOf('function developmentCases('),end=study.indexOf('\nasync function connect',begin);
  assert(begin>=0&&end>begin,'Frozen development oracle implementation exists');
  const commit=evidence.sources['records-variants.mjs'].match(/export const baseCommit = '([^']+)'/)?.[1];
  const historicalSource=(_command,args)=>{
    assert.equal(_command,'git');assert.deepEqual(args,['show',commit+':tools/eval/fixtures.mjs']);
    // The fixture source at the study base and publication base is unchanged.
    // Use its captured bytes rather than the caller's Git history or working tree.
    return evidence.sources['fixtures.mjs'];
  };
  const development=Function('execFileSync','baseCommit','fixtureTasks','assert',
    study.slice(begin,end)+'\nreturn developmentCases;')(historicalSource,commit,fixture.fixtureTasks,assert);
  const tasks=new Map();
  const add=(suite,cases)=>{for(const task of cases){const key=suite+'--'+task.id;assert(!tasks.has(key),'Unique source case');tasks.set(key,task);}};
  add('storefront',development('http://127.0.0.1:1'));
  for(const [suite,file]of [['records','records-pages.mjs'],['next','records-next-pages.mjs'],['status','records-status-pages.mjs'],['heldout','records-ownership-pages.mjs']]){
    const site=await(await import(new URL(file,base).href)).startPages();
    try{add(suite,site.cases);}finally{await site.close();}
  }
  const canonical=task=>{
    const value=structuredClone(task);
    for(const key of ['caseKey','suite','exposure'])delete value[key];
    const url=new URL(value.url);value.url=url.pathname+url.search+url.hash;
    return value;
  };
  const seen=new Set();
  for(const entry of evidence.manifest.schedule){
    const task=entry.task,source=tasks.get(task.caseKey);assert(source,'Scheduled source oracle exists');
    assert.deepEqual(canonical(task),canonical(source),'Scheduled task equals frozen source oracle: '+task.caseKey);
    seen.add(task.caseKey);
  }
  assert.equal(seen.size,tasks.size,'Every frozen fixture case is scheduled');
  return seen.size;
}
