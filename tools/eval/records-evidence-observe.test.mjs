import {readFile} from 'node:fs/promises';
import {sources} from './records-evidence-variants.mjs';
const base=new URL('./records-observe.test.mjs',import.meta.url);
let contract=await readFile(base,'utf8');
const url='data:text/javascript;base64,'+Buffer.from(sources('E1500').collect).toString('base64');
contract=contract.replace("from './records-observe.mjs'",'from '+JSON.stringify(url));
contract=contract.replace('const pages={',`const pages={
  neutral:'<section><h1>Stock</h1><div>'+card(1)+card(2)+'</div><p role="status">Page ready.</p><a rel="next" href="/two">Next</a></section>',
  offered:'<section><h1>Stock</h1><div id="list">'+card(1)+card(2)+'</div><p role="status">Keep scrolling to see the rest.</p></section>',
  tall:'<style>article.entry{height:600px}</style><section><h1>Stock</h1><div>'+card(1)+card(2)+card(3)+'</div><p>Keep scrolling to see the rest.</p></section>',
  terminal:'<section><h1>Stock</h1><div>'+card(1)+card(2)+'</div><p role="status">Loading complete.</p></section>',
  inroot:'<section aria-busy="false"><h1>Stock</h1>'+card(1)+card(2)+'<p role="status">Loading products. Please wait.</p></section>',
`);
contract=contract.replace("await open('short');let observation=await observe();",`
  await open('neutral');let extra=await observe();
  assert.deepEqual(extra.pending,[]);assert.equal(extra.offers.filter(o=>o.kind==='scroll').length,0);
  assert.equal(extra.offers.find(o=>o.kind==='next').target,origin+'/two');assert(extra.uncertainty.length);
  await open('terminal');extra=await observe();assert.deepEqual(extra.pending,[]);
  await open('inroot');extra=await observe();assert(extra.pending.length);
  await evaluate('setTimeout(()=>document.querySelector("[role=status]").textContent="Loading complete.",60)');
  const settled=await advance(extra,'wait',200);assert.equal(settled.status,'settled');assert.equal(settled.dataChanged,false);
  await open('tall');extra=await observe();let tallProgress=await advance(extra,'scroll',0);
  assert.equal(tallProgress.status,'moved');assert.equal(tallProgress.moved,true);
  await open('offered');extra=await observe();assert.deepEqual(extra.pending,[]);
  assert.equal(extra.offers.find(o=>o.kind==='scroll').evidence.kind,'instruction');
  const prefix=await evaluate('document.querySelector("main").innerHTML');
  let progress=await advance(extra,'scroll',0);assert.equal(progress.status,'boundary');assert.equal(progress.unconfirmedMilliseconds,0);
  await evaluate('setTimeout(()=>document.querySelector("#list").insertAdjacentHTML("beforeend",'+JSON.stringify(card(3))+'),100)');
  assert.equal(await evaluate('document.querySelector("main").innerHTML'),prefix);
  extra=await observe(extra.lock);progress=await advance(extra,'scroll',300);
  assert.equal(progress.status,'changed');assert.equal(progress.dataChanged,true);assert(progress.unconfirmedMilliseconds>0);
  await open('offered');extra=await observe();progress=await advance(extra,'scroll',80);
  assert.equal(progress.status,'boundary');assert.equal(progress.dataChanged,false);assert(progress.unconfirmedMilliseconds>=50);
  await open('short');let observation=await observe();`);
contract=contract.replace(/from '(\.[^']+)'/g,(_,p)=>'from '+JSON.stringify(new URL(p,base).href));
await import('data:text/javascript;base64,'+Buffer.from(contract).toString('base64'));
