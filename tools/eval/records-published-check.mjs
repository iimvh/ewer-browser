import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {verifyControlled,summarizeControlled} from './records-controlled-report.mjs';
import {analyzeControlled} from './records-controlled-analysis.mjs';
export async function verifyPublished(e,folder){
  await verifyControlled(e);
  for(const file of ['records-controlled-report.mjs','records-ownership-report.mjs','records-study.mjs','records-answer.mjs']){
    const current=await readFile(new URL(file,import.meta.url),'utf8');
    assert.equal(current.replaceAll('\r\n','\n'),e.sources[file].replaceAll('\r\n','\n'),'Published verifier source version');
  }
  const summary=summarizeControlled(e);
  assert.deepEqual(JSON.parse(await readFile(join(folder,'report.json'),'utf8')),summary,'Published summary must match retained rows');
  const source=e.sources['records-controlled-report.mjs'];
  const begin=source.indexOf('  const variants=Object.keys(manifest.freeze.variants),fmt='),end=source.indexOf("  await writeFile(join(destination,'report.md')",begin);
  assert(begin>=0&&end>begin);
  const expected=Function('manifest','summary',source.slice(begin,end)+"\nreturn lines.join('\\n')+'\\n';")(e.manifest,summary);
  assert.equal((await readFile(join(folder,'report.md'),'utf8')).replaceAll('\r\n','\n'),expected.replaceAll('\r\n','\n'),'Published table must match frozen renderer');
  if(Object.keys(e.manifest.freeze.variants).length===2)assert.deepEqual(JSON.parse(await readFile(join(folder,'paired-analysis.json'),'utf8')),analyzeControlled(e),'Published paired analysis must match retained rows');
  return true;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const file=resolve(process.argv[2]),folder=resolve(process.argv[3]);
  const e=JSON.parse(gunzipSync(await readFile(file)));
  await verifyPublished(e,folder);
  console.log(JSON.stringify({publishedReportsVerified:true,retained:e.rows.length,scope:'raw/public summary tables and paired analysis; human prose remains reviewed text'}));
}
