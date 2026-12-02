import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {sources as previous} from './records-ownership-variants.mjs';
import {sources} from './records-ablation-variants.mjs';

test('control modules remain exactly the previously frozen B5 and B6',()=>{
  for(const variant of ['B5','B6'])assert.deepEqual(sources(variant),previous(variant));
});
for(const variant of ['B5','S','W','B6']){
  const base=new URL('./records-observe.test.mjs',import.meta.url);
  let code=await readFile(base,'utf8');
  const url='data:text/javascript;base64,'+Buffer.from(sources(variant).collect).toString('base64');
  code=code.replace("from './records-observe.mjs'",'from '+JSON.stringify(url));
  code=code.replace("test('collection observes",`test('${variant} browser contract observes`);
  code=code.replace(/from '(\.[^']+)'/g,(_,p)=>'from '+JSON.stringify(new URL(p,base).href));
  await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
}
for(const variant of ['B5','S','W','B6']){
  const base=new URL('./records-ownership-controller.test.mjs',import.meta.url);
  let code=await readFile(base,'utf8');
  code=code.replace("from './records-ownership-variants.mjs'","from './records-ablation-variants.mjs'");
  code=code.replace("sources(process.env.OWNERSHIP_RED?'B5':'B6')",'sources('+JSON.stringify(variant)+')');
  const structured=['S','B6'].includes(variant);
  if(!structured){
    code=code.replace('/Collected 8 records/','/Collected 4 records/');
    code=code.replace("['A $60','B $60','A $60','B $60','A $60','B $60','A $60','B $60']","['A $60','A $60','B $60','B $60']");
    code=code.replace("assert(!result.trace.unresolved.includes('nonunique logical positions'))","assert(result.trace.unresolved.includes('nonunique logical positions'))");
  }
  code=code.replace("contract+=`",'contract=contract.replaceAll("test(\'",'+JSON.stringify("test('"+variant+' ')+');\ncontract+=`');
  code=code.replaceAll("test('separate virtual",`test('${variant} separate virtual`);
  code=code.replaceAll('import.meta.url',JSON.stringify(base.href));
  code=code.replace(/from '(\.[^']+)'/g,(_,p)=>'from '+JSON.stringify(new URL(p,base).href));
  await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
}
