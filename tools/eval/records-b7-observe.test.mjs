import {readFile} from 'node:fs/promises';
import {sources} from './records-b7-variants.mjs';
const base=new URL('./records-observe.test.mjs',import.meta.url);
let contract=await readFile(base,'utf8');
const url='data:text/javascript;base64,'+Buffer.from(sources('B7').collect).toString('base64');
contract=contract.replace("from './records-observe.mjs'",'from '+JSON.stringify(url));
contract=contract.replace('const pages={',`const pages={
  tall:'<style>article.entry{min-height:500px}</style><section><h1>Stock</h1><div>'+card(1)+card(2)+card(3)+'</div><p role="status">Other ceramics continue below.</p></section>',
`);
contract=contract.replace("await open('short');let observation=await observe();",`
  await open('tall');let extra=await observe();
  assert(extra.statusContinuation);
  let progress=await advance(extra,'scroll',100);
  assert.equal(progress.status,'moved');assert.equal(progress.moved,true);assert.equal(progress.dataChanged,false);assert.equal(progress.busy,false);
  await evaluate('window.scrollTo(0,document.documentElement.scrollHeight)');
  extra=await observe(extra.lock);progress=await advance(extra,'scroll',80);
  assert.equal(progress.status,'boundary');assert.equal(progress.moved,false);assert(progress.milliseconds>=50);
  await open('short');let observation=await observe();`);
contract=contract.replace("test('collection observes","test('B7 movement and bounded boundary observation plus baseline contract observes");
contract=contract.replace(/from '(\.[^']+)'/g,(_,p)=>'from '+JSON.stringify(new URL(p,base).href));
await import('data:text/javascript;base64,'+Buffer.from(contract).toString('base64'));
