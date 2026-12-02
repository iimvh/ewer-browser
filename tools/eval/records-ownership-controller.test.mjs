import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {sources} from './records-ownership-variants.mjs';
const base=new URL('./records-controller.test.mjs',import.meta.url);
let contract=await readFile(base,'utf8');
const actions=sources(process.env.OWNERSHIP_RED?'B5':'B6').actions;
const start=actions.indexOf('async function collect(tabId,state,args) {');
const end=actions.indexOf('\nasync function runAction',start);
assert(start>=0&&end>start);
contract=contract.replace(/const source=.*?;\r?\n/, 'const source='+JSON.stringify(actions.slice(start,end))+';\n');
contract+=`
test('separate virtual lists preserve identical positioned occurrences across windows',async()=>{
  let calls=0;
  const result=await run(()=>{const first=++calls===1,offset=first?0:2;return observation([
    {...record('A',1+offset),positionScope:'north',size:4},{...record('B',2+offset),positionScope:'north',size:4},
    {...record('A',1+offset),positionScope:'south',size:4},{...record('B',2+offset),positionScope:'south',size:4}
  ],{more:first?1:null});});
  assert.match(result.output,/Collected 8 records/);
  assert.deepEqual(result.trace.records.map(r=>r.text),['A $60','B $60','A $60','B $60','A $60','B $60','A $60','B $60']);
  assert(!result.trace.unresolved.includes('nonunique logical positions'));
});`;
contract=contract.replace(/from '(\.[^']+)'/g,(_,p)=>'from '+JSON.stringify(new URL(p,base).href));
await import('data:text/javascript;base64,'+Buffer.from(contract).toString('base64'));
