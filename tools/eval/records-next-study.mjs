import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile,stat} from 'node:fs/promises';
import {resolve,join} from 'node:path';

const base=new URL('./records-study.mjs',import.meta.url);
let driver=await readFile(base,'utf8');
const once=(before,after)=>{
  assert.equal(driver.split(before).length,2,'Driver transformation matches exactly once: '+before);
  driver=driver.replace(before,after);
};
once("from './records-variants.mjs'", "from './records-next-variants.mjs'");
once("const frozen = Object.fromEntries(selected.map(variant => [variant, sources(variant, {profile})]));", `const frozen = Object.fromEntries(selected.map(variant => [variant, sources(variant, {profile})]));
  for (const [variant,source] of Object.entries(frozen)) {
    const folder=join(session,'sources',variant); await mkdir(folder,{recursive:true});
    await writeFile(join(folder,'collect.js'),source.collect); await writeFile(join(folder,'actions.js'),source.actions);
  }`);
once("const sourceFiles = ['records-protocol.md', 'records-variants.mjs', 'records-study.mjs', 'harness.mjs', 'fixtures.mjs'];",
  "const sourceFiles = ['records-next-protocol.md','records-variants.mjs','records-study.mjs','records-next-study.mjs','records-next-variants.mjs','records-observe.mjs','records-controller.mjs','harness.mjs','fixtures.mjs'];");
once("if (phase === 'independent') sourceFiles.push('records-pages.mjs');", "if (phase === 'independent') sourceFiles.push('records-pages.mjs'); if (phase === 'fresh') sourceFiles.push('records-next-pages.mjs');");
once("const site = phase === 'independent' ? await (await import('./records-pages.mjs')).startPages() : await startFixtures();",
  "const site = phase === 'fresh' ? await (await import('./records-next-pages.mjs')).startPages() : phase === 'independent' ? await (await import('./records-pages.mjs')).startPages() : await startFixtures();");
once("const cases = phase === 'independent' ? site.cases : developmentCases(site.origin);", "const cases = phase === 'independent' || phase === 'fresh' ? site.cases : developmentCases(site.origin);");
once("independentAuthor: phase === 'independent'", "independentAuthor: phase === 'fresh'");
once('new URL(file, import.meta.url)', 'new URL(file, '+JSON.stringify(base.href)+')');
driver=driver.replace(/from '(\.[^']+)'/g,(_,path)=>'from '+JSON.stringify(new URL(path,base).href));
driver=driver.replace(/import\('(\.[^']+)'\)/g,(_,path)=>'import('+JSON.stringify(new URL(path,base).href)+')');
once('if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();','await main();');
const at=process.argv.indexOf('--session');
assert(at>=0,'A fresh explicit --session is required');
const session=resolve(process.argv[at+1]);
assert(!await stat(join(session,'manifest.json')).catch(()=>null),'Use a fresh session; previous artifacts are immutable');
await mkdir(session,{recursive:true});
await writeFile(join(session,'driver-source.mjs'),driver);
await import('data:text/javascript;base64,'+Buffer.from(driver).toString('base64'));
