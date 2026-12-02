import assert from 'node:assert/strict';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {sources as baseline} from './records-status-variants.mjs';

// The pre-implementation RED run deliberately uses B5; subsequent runs use B6.
const sources = process.env.OWNERSHIP_RED ? baseline : (await import('./records-ownership-variants.mjs')).sources;
const base = new URL('./records-observe.test.mjs', import.meta.url);
let contract = await readFile(base, 'utf8');
const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(sources(process.env.OWNERSHIP_RED ? 'B5' : 'B6').collect).toString('base64');
contract = contract.replace("from './records-observe.mjs'", 'from ' + JSON.stringify(moduleUrl));
contract = contract.replace('const pages={', `const pages={
  external:'<section><h1>Stock</h1><div id="stock">'+card(1)+card(2)+'</div></section><nav aria-label="Stock pages"><a aria-controls="stock" rel="next" href="/stock?page=2">Next</a></nav><section><h2>Journal</h2><a rel="next" href="/stories">Next</a></section>',
  adjacent:'<section><h1>Stock</h1><div>'+card(1)+card(2)+'</div></section><a rel="next" href="/stock?page=2">Next</a>',
  namespaced:'<div role="list" aria-label="All units">'+[0,1,2].map(n=>'<section role="listitem"><h2>Bay '+n+'</h2><ul aria-label="Bay '+n+'">'+[1,2,3].map(i=>'<li aria-posinset="'+i+'" aria-setsize="3">Identical '+i+' $60.00</li>').join('')+'</ul></section>').join('')+'</div>',
  delayed:'<section><h1>Stock</h1><div id="list">'+card(1)+card(2)+'</div><p role="status">Other ceramics continue below.</p></section><script>setTimeout(()=>{document.querySelector("#list").insertAdjacentHTML("beforeend",'+JSON.stringify('<article class="entry">Object 3 <b>$63.00</b></article>')+');document.querySelector("[role=status]").textContent="All ceramics are shown."},900)</script>',
`);
contract = contract.replace("await open('short');let observation=await observe();", `
  await open('external');let extra=await observe();assert.equal(extra.next,origin+'/stock?page=2','explicit external control belongs to collection');
  await open('adjacent');extra=await observe();assert.equal(extra.next,origin+'/stock?page=2','single collection supports adjacent pagination');
  await open('namespaced');extra=await observe();assert.equal(extra.records.length,9,'all nested lists are members');
  assert.equal(new Set(extra.records.map(r=>r.positionScope+':'+r.position)).size,9,'local positions are namespaced');
  await open('delayed');extra=await observe();assert(extra.scroll,'nonterminal owned status warrants observation');
  assert.equal((await advance(extra,'scroll',1500)).status,'changed','do not stop before delayed insertion');
  assert.equal((await observe(extra.lock)).records.length,3);
  await open('short');let observation=await observe();`);
contract = contract.replace("test('collection observes", "test('B6 ownership, occurrence and continuation contract observes");
contract = contract.replace(/from '(\.[^']+)'/g, (_, path) => 'from ' + JSON.stringify(new URL(path, base).href));
await import('data:text/javascript;base64,' + Buffer.from(contract).toString('base64'));
