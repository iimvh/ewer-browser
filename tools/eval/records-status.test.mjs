import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {sources} from './records-status-variants.mjs';

const base=new URL('./records-observe.test.mjs',import.meta.url);
let contract=await readFile(base,'utf8');
const moduleUrl='data:text/javascript;base64,'+Buffer.from(sources('B5').collect).toString('base64');
assert(contract.includes("from './records-observe.mjs'"));
contract=contract.replace("from './records-observe.mjs'",'from '+JSON.stringify(moduleUrl));
contract=contract.replaceAll('progressbar','status');
const marker="document.querySelector('[role=status]').hidden=false;";
assert.equal(contract.split(marker).length,2);
contract=contract.replace(marker,"document.querySelector('[role=status]').textContent='Loading inventory';"+marker);
contract=contract.replace("test('collection observes", "test('B5 collection observes");
contract=contract.replace(/from '(\.[^']+)'/g,(_,path)=>'from '+JSON.stringify(new URL(path,base).href));
await import('data:text/javascript;base64,'+Buffer.from(contract).toString('base64'));
