import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {digest} from './records-ownership-variants.mjs';

export async function runControlled(spec){
  const base=new URL('./records-ownership-study.mjs',import.meta.url);
  let driver=await readFile(base,'utf8');
  const original=JSON.parse(await readFile(new URL('./records-ownership-freeze.json',import.meta.url),'utf8'));
  assert.equal(digest(driver),original.sourceHashes['records-ownership-study.mjs']);
  const once=(before,after)=>{
    assert.equal(driver.split(before).length,2,'Controlled driver transformation: '+before);
    driver=driver.replace(before,after);
  };
  once("from './records-ownership-variants.mjs'",'from '+JSON.stringify(new URL(spec.module,base).href));
  const sourceBegin=driver.indexOf('const sourceFiles=['),sourceEnd=driver.indexOf('\n];',sourceBegin)+3;
  assert(sourceBegin>=0&&sourceEnd>sourceBegin);
  driver=driver.slice(0,sourceBegin)+'const sourceFiles='+JSON.stringify(spec.files)+';'+driver.slice(sourceEnd);
  once("new URL('./records-ownership-freeze.json',import.meta.url)", 'new URL('+JSON.stringify('./'+spec.name+'-freeze.json')+',import.meta.url)');
  const authorBegin=driver.indexOf('    newFixtureAuthor:'),authorEnd=driver.indexOf('    repetitions:5',authorBegin);
  assert(authorBegin>=0&&authorEnd>authorBegin);
  driver=driver.slice(0,authorBegin)+'    studySpec:'+JSON.stringify(spec)+',\n'+driver.slice(authorEnd);
  const checksBegin=driver.indexOf("  assert.equal(data.sourceHashes['records-ownership-pages.mjs']"),checksEnd=driver.indexOf('  await writeFile(freezePath',checksBegin);
  assert(checksBegin>=0&&checksEnd>checksBegin);
  driver=driver.slice(0,checksBegin)+driver.slice(checksEnd);
  const provisionBegin=driver.indexOf("    const dev=await(await import('./fixtures.mjs'))"),provisionEnd=driver.indexOf('    const tasks=sets.flatMap',provisionBegin);
  assert(provisionBegin>=0&&provisionEnd>provisionBegin);
  const provisioning=`    const sets=[];
    ${spec.suites.includes('storefront')?"const dev=await(await import('./fixtures.mjs')).startFixtures();sites.push(dev);sets.push({name:'storefront',site:dev,cases:developmentCases(dev.origin)});":''}
    for(const [name,file]of ${JSON.stringify(spec.suites.filter(s=>s!=='storefront').map(s=>[s,{'records':'records-pages.mjs','next':'records-next-pages.mjs','status':'records-status-pages.mjs'}[s]]))}){
      const site=await(await import(new URL(file,${JSON.stringify(base.href)}))).startPages();sites.push(site);sets.push({name,site,cases:site.cases});
    }
`;
  driver=driver.slice(0,provisionBegin)+provisioning+driver.slice(provisionEnd);
  once('    const schedule=[];',`    const keys=${JSON.stringify(spec.keys)};
    const selectedTasks=tasks.filter(task=>keys.includes(task.caseKey));
    assert.equal(selectedTasks.length,keys.length,'Every preregistered case exists');
    const schedule=[];`);
  once('for(const task of tasks)\n      schedule.push','for(const task of selectedTasks)\n      schedule.push');
  driver=driver.replaceAll('(rep-1)%2','(rep-1)%variants.length');
  once("      timing:'full collect RPC including restoration; excludes open_tab/provisioning',", "      executedDriverSha256:digest(globalThis.__controlledDriverSource),\n      timing:'full collect RPC including restoration; excludes open_tab/provisioning',");
  once("    await writeFile(join(session,'manifest.json'),", "    await writeFile(join(session,'executed-driver.mjs'),globalThis.__controlledDriverSource);\n    await writeFile(join(session,'manifest.json'),");
  once("          site.reset();let tab,output='',", "          const startedAt=new Date().toISOString();\n          site.reset();let tab,output='',");
  once('          const row={key:entry.key,variant:v,rep,case:task,', '          const row={key:entry.key,variant:v,rep,case:task,startedAt,finishedAt:new Date().toISOString(),');
  const cli=driver.indexOf('\nif(process.argv[1]&&import.meta.url');assert(cli>=0);
  driver=driver.slice(0,cli)+"\nif(process.argv.includes('--freeze'))await freeze();else await main();\n";
  driver=driver.replaceAll('import.meta.url',JSON.stringify(base.href));
  driver=driver.replace(/from '(\.[^']+)'/g,(_,p)=>'from '+JSON.stringify(new URL(p,base).href));
  driver=driver.replace(/import\('(\.[^']+)'\)/g,(_,p)=>'import('+JSON.stringify(new URL(p,base).href)+')');
  globalThis.__controlledDriverSource=driver;
  await import('data:text/javascript;base64,'+Buffer.from(driver).toString('base64'));
}
