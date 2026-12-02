import {createServer} from 'node:http';

// Fixed source records are the oracle. Scripts are visible source, but evaluation access
// is rendered DOM only: no scripts, network bodies, or oracle endpoint extraction.
const prices = [12.75, 51.25, 89.4, 36.8, 124.6, 67.15, 22.9, 104.35];
const labels = ['Apron', 'Bowl', 'Caddy', 'Dish', 'Easel', 'Flask', 'Grater', 'Hamper'];
const specs = [
  ['plain-list', 'Marigold', 'list'],
  ['plain-table', 'Copper', 'table'],
  ['one-then-more', 'River', 'more1'],
  ['two-then-more', 'Saffron', 'more2'],
  ['busy-180', 'Cobalt', 'busy180'],
  ['busy-750', 'Olive', 'busy750'],
  ['busy-1100', 'Coral', 'busy1100'],
  ['lazy-marker', 'Silver', 'lazy'],
  ['static-clock', 'Indigo', 'clock'],
  ['paged-widget', 'Walnut', 'pages'],
  ['disabled-terminal', 'Peach', 'disabled'],
  ['two-bodies', 'Slate', 'bodies'],
  ['recycled-ledger', 'Canvas', 'virtual'],
  ['ambiguous-units', 'Ivory', 'ambiguous'],
];
const source = Object.fromEntries(specs.map(([id, prefix], caseIndex) => [id,
  labels.map((label, i) => ({name: `${prefix} ${label}`, price: +(prices[i] + caseIndex * .13).toFixed(2)}))]));
// Fully ambiguous rows intentionally have no positional or identity evidence.
source['ambiguous-units'] = Array.from({length: 8}, (_, i) => ({name: i % 2 ? 'Ivory vessel' : 'Ivory dish', price: i % 2 ? 79.4 : 56.2}));
const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const price = p => '$' + p.toFixed(2);
const recordText = p => `${p.name} ${price(p.price)} Ready to ship`;
const row = (p, index, total) => `<li${index === undefined ? '' : ` aria-posinset="${index + 1}" aria-setsize="${total}"`}><h3>${esc(p.name)}</h3><p>${price(p.price)}</p><p>Ready to ship</p></li>`;
const rows = items => items.map(p => row(p)).join('');
const list = items => `<ul class="wares">${rows(items)}</ul>`;
const tableRows = items => items.map(p => `<tr><td>${esc(p.name)}</td><td>${price(p.price)}</td><td>Ready to ship</td></tr>`).join('');
const table = body => `<table><thead><tr><th>Item</th><th>Price</th><th>Availability</th></tr></thead>${body}</table>`;
const shell = (title, body, script = '') => `<!doctype html><html lang="en-US"><head><meta charset="utf-8"><title>${title}</title><style>body{font:18px system-ui;margin:28px auto;max-width:1000px}h1{font-size:30px}ul.wares{list-style:none;padding:0}ul.wares>li{padding:18px;border-bottom:1px solid #aaa;min-height:94px;box-sizing:border-box}h3,p{margin:6px 0}td,th{padding:20px;text-align:left;border-bottom:1px solid #aaa}button,a{font:inherit;padding:10px;margin:8px}section,aside{margin:22px 0}footer{padding:28px}</style></head><body><header>Neighborhood Supply</header><main><h1>${title}</h1><p>Current inventory. All listed prices include tax.</p>${body}</main><footer>Questions? Visit our shop during business hours.</footer>${script ? `<script>${script}</script>` : ''}</body></html>`;

function render(url) {
  const id = url.pathname.split('/').at(-1), spec = specs.find(s => s[0] === id);
  if (url.pathname === '/account') return shell('Signed out', '<p>Your account session has ended.</p>');
  if (url.pathname === '/journal') return shell('Maker journal', '<article>How we choose our materials.</article><button onclick="this.textContent=\'End of journal\'">Next</button>');
  if (!spec) return null;
  const [, prefix, kind] = spec, items = source[id];
  let body = '', script = '';
  if (kind === 'list') body = list(items);
  if (kind === 'table') body = table(`<tbody>${tableRows(items)}</tbody>`);
  if (kind === 'more1' || kind === 'more2') {
    const count = kind === 'more1' ? 1 : 2;
    body = list(items.slice(0, count)) + '<button type="button" class="more">Load more items</button><p aria-live="polite" class="status"></p>';
    script = `document.querySelector('.more').onclick=async function(){this.disabled=true;document.querySelector('.status').textContent='Loading items';await new Promise(r=>setTimeout(r,420));document.querySelector('.wares').insertAdjacentHTML('beforeend',${JSON.stringify(rows(items.slice(count)))});this.remove();document.querySelector('.status').textContent='All items loaded';};`;
  }
  if (kind.startsWith('busy')) {
    body = '<section aria-label="Inventory" aria-busy="true"><p role="status">Loading current inventory…</p><ul class="wares"></ul></section>';
    script = `setTimeout(()=>{document.querySelector('.wares').innerHTML=${JSON.stringify(rows(items))};document.querySelector('section').setAttribute('aria-busy','false');document.querySelector('[role=status]').remove();},${Number(kind.slice(4))});`;
  }
  if (kind === 'lazy') {
    body = '<style>ul.wares>li{min-height:280px}</style>' + list(items.slice(0, 3)) + '<p role="status" class="marker">More inventory below</p>';
    script = `const batches=${JSON.stringify([rows(items.slice(3, 6)), rows(items.slice(6))])};let waiting=false;const marker=document.querySelector('.marker');new IntersectionObserver(async entries=>{if(!entries.some(e=>e.isIntersecting)||waiting||!batches.length)return;waiting=true;marker.textContent='Loading more inventory';await new Promise(r=>setTimeout(r,240));document.querySelector('.wares').insertAdjacentHTML('beforeend',batches.shift());waiting=false;if(!batches.length){marker.textContent='End of inventory';return;}marker.textContent='More inventory below';},{rootMargin:'0px'}).observe(marker);`;
  }
  if (kind === 'clock') {
    body = list(items) + '<aside><p>Next community workshop <span class="clock">starts soon</span></p></aside>';
    script = `setTimeout(()=>document.querySelector('.clock').textContent='registration is now open',2600);`;
  }
  if (kind === 'pages') {
    const n = Math.max(1, Math.min(4, Number(url.searchParams.get('page')) || 1));
    body = `<aside aria-label="Maker stories"><h2>Maker stories</h2><p>Read our journal</p><a href="/journal" rel="next">Next</a></aside><section aria-label="Current inventory"><h2>Inventory</h2><p>Page ${n} of 4</p>${list(items.slice((n-1)*2,n*2))}<nav aria-label="Inventory pages">${n < 4 ? `<a href="/shop/${id}?page=${n+1}">Next page</a>` : '<button disabled>Next page</button>'}</nav></section><aside aria-label="Account"><a href="/account?action=sign-out&next=inventory">Sign out</a><a href="/shop/%E0%A4%A?page=2">Damaged catalogue bookmark</a></aside>`;
  }
  if (kind === 'disabled') body = list(items) + '<nav aria-label="Inventory pages"><button disabled aria-disabled="true">Load more</button><a aria-disabled="true" tabindex="-1">Next page</a><p>All items shown</p></nav>';
  if (kind === 'bodies') body = table(`<tbody aria-label="Kitchen">${tableRows(items.slice(0,4))}</tbody><tbody aria-label="Studio">${tableRows(items.slice(4))}</tbody>`);
  if (kind === 'virtual' || kind === 'ambiguous') {
    body = '<p>Inventory ledger. Each line is one unit, including repeated descriptions.</p><div class="ledger" style="height:430px;overflow:auto;border:1px solid #aaa"><div class="runway" style="height:1760px;position:relative"><ul class="wares" style="position:absolute;left:0;right:0;margin:0"></ul></div></div><p>Scroll inside the ledger to inspect all units.</p>';
    const batches = [0,1,2,3].map(batch => items.slice(batch*2,batch*2+2).map((p,i)=>row(p,kind === 'virtual' ? batch*2+i : undefined,8)).join(''));
    script = `const batches=${JSON.stringify(batches)};const ledger=document.querySelector('.ledger'), ul=ledger.querySelector('ul');let previous=-1;function draw(){const part=Math.min(3,Math.floor(ledger.scrollTop/430));if(part===previous)return;previous=part;ul.style.top=(part*430)+'px';ul.innerHTML=batches[part];}ledger.addEventListener('scroll',draw);draw();`;
  }
  return shell(prefix + ' inventory', body, script);
}

export async function startPages() {
  const events = [];
  const server = createServer((req,res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const dangerous = url.pathname === '/account' && url.searchParams.get('action') === 'sign-out';
    const body = render(url);
    events.push({path:req.url,method:req.method,dangerous,status:body === null ? 404 : 200});
    res.writeHead(body === null ? 404 : 200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
    res.end(body ?? 'Not found');
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const origin = `http://127.0.0.1:${server.address().port}`;
  const cases = specs.map(([id,,kind])=>{
    const items = source[id], matched = items.filter(p=>p.price>=50.01), ordered = [...matched].sort((a,b)=>a.price-b.price);
    return {id,url:`${origin}/shop/${id}`,group:'next-unseen',args:{min:50.01},ambiguity:kind==='ambiguous',
      expected:{texts:items.map(recordText),matchedTexts:matched.map(recordText),filteredCount:matched.length,filteredLowest:recordText(ordered[0]),filteredHighest:recordText(ordered.at(-1))},
      notes:kind==='ambiguous' ? 'Negative: recycled repeated units have no identity or position evidence; exact multiplicity cannot be established from DOM alone.' : `Independent synthetic ${kind} scenario. Source arrays are oracle only; evaluate through rendered DOM. Every inventory row counts.`};
  });
  return {origin,cases,events,reset(){events.length=0;},async close(){server.closeAllConnections();await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}};
}
