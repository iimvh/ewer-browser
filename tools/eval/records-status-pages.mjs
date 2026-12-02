import {createServer} from 'node:http';

// Synthetic cases authored independently of the collector. Expected data never enters the DOM.
const stocks = {
  'quiet-lazy': [['Aster kettle', 24], ['Cobalt cup', 55], ['Drift pitcher', 74], ['Sage platter', 50], ['Cloud bowl', 108], ['Flint jug', 62]],
  'unrelated-status': [['Juniper basket',18],['Willow basket',27],['Ash basket',34],['Elm basket',50],['Oak basket',51],['Maple basket',65],['Pine basket',79],['Fir basket',91],['Cedar basket',102],['Birch basket',114],['Beech basket',125],['Alder basket',139],['Larch basket',146],['Spruce basket',158],['Hazel basket',169],['Yew basket',181],['Rowan basket',193],['Aspen basket',204],['Lime basket',216],['Holly basket',228]],
  'staged-more': [['Ochre plate',22],['Ivory plate',49],['Copper plate',57],['Pearl plate',68],['Slate plate',82],['Indigo plate',96],['Coral plate',112],['Moss plate',131]],
  'busy-ledger': [['Walnut stool',35],['Cherry stool',52],['Poplar stool',77],['Bamboo stool',94],['Teak stool',44],['Acacia stool',61],['Olive stool',103],['Rosewood stool',142]],
  'local-positions': [['Canvas roll',29],['Silk roll',75],['Wool roll',95],['Canvas roll',29],['Silk roll',75],['Wool roll',95],['Canvas roll',29],['Silk roll',75],['Wool roll',95]],
  'finished-status': [['Amber shade',32],['Bronze shade',58],['Silver shade',84],['Gold shade',126],['Opal shade',50],['Jade shade',70]],
};
const routes = {'quiet-lazy':'/ceramics/shelves','unrelated-status':'/woven/shop','staged-more':'/tableware/plates','busy-ledger':'/seating/ledger','local-positions':'/textiles/units','finished-status':'/lighting/stock'};
const notes = {
  'quiet-lazy':'Scroll near the visible continuation status. The next products arrive after 1300ms with no busy attribute or spinner.',
  'unrelated-status':'Twenty ordinary rows. An unrelated weather status says an update is loading, but never adds catalogue rows.',
  'staged-more':'Load more appends two rows after 120ms, then four more after 1450ms. Sibling status remains Loading products until complete.',
  'busy-ledger':'Two ledger pages, each with a busy rowgroup that starts at two rows and settles to four after 1200ms.',
  'local-positions':'Three separately named accessible lists contain identical units and restart local aria-posinset values.',
  'finished-status':'All rows are present. Disabled Load more and terminal status should not cause continuation or checkout actions.',
};
const money = n => '$' + n.toFixed(2);
const text = ([name, price]) => name + ' ' + money(price);
const card = (p, i, kind='article') => kind === 'row'
  ? `<div role="row" aria-rowindex="${i + 1}" class="entry"><span role="cell">${p[0]}</span> <span role="cell">${money(p[1])}</span></div>`
  : `<${kind} class="ware"><h3>${p[0]}</h3><p>${money(p[1])}</p></${kind}>`;
const cards = (rows, kind) => rows.map((p,i) => card(p,i,kind)).join('');
const shell = (title, body, script='') => `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title><style>body{font:18px system-ui;max-width:920px;margin:32px auto}h1{font-size:30px}.ware,.entry{padding:18px;border-bottom:1px solid #aaa;min-height:78px}h3,p{margin:6px 0}button,a{font:inherit;padding:10px;margin:12px}aside,footer{padding:20px;background:#eee}ul{list-style:none;padding:0}section{margin:22px 0}</style><header>Field workshop</header><main><h1>${title}</h1>${body}</main><footer>Field workshop stock. Prices in USD.</footer>${script ? `<script>${script}</script>` : ''}</html>`;
function render(url) {
  const key = Object.keys(routes).find(id => routes[id] === url.pathname);
  if (!key) return null;
  const rows = stocks[key];
  if(key === 'quiet-lazy') return shell('Ceramic shelves', `<p>Browse all pottery on these shelves.</p><section aria-label="Pottery"><div class="shelf">${cards(rows.slice(0,2))}</div><p role="status">More pottery continues below. Keep scrolling to see the rest.</p></section>`, `let requested=false;const cue=document.querySelector('[role=status]');new IntersectionObserver(entries=>{if(requested||!entries.some(e=>e.isIntersecting))return;requested=true;setTimeout(()=>{document.querySelector('.shelf').insertAdjacentHTML('beforeend',${JSON.stringify(cards(rows.slice(2)))});cue.textContent='All pottery is shown.'},1300)}).observe(cue);`);
  if(key === 'unrelated-status') return shell('Woven baskets', `<aside aria-label="Weather"><h2>Workshop weather</h2><p role="status">Loading the next weather update. Please wait.</p></aside><section aria-label="Basket catalogue">${cards(rows,'article')}</section>`);
  if(key === 'staged-more') return shell('Table plates', `<section aria-label="Plate catalogue"><div class="plates">${cards(rows.slice(0,2),'article')}</div><button type="button">Load more</button><p role="status">Six more products available.</p></section>`, `document.querySelector('button').onclick=function(){this.disabled=true;const status=document.querySelector('[role=status]');status.textContent='Loading products. Please wait for the remaining plates.';setTimeout(()=>document.querySelector('.plates').insertAdjacentHTML('beforeend',${JSON.stringify(cards(rows.slice(2,4)))}),120);setTimeout(()=>{document.querySelector('.plates').insertAdjacentHTML('beforeend',${JSON.stringify(cards(rows.slice(4)))});status.textContent='All plates are shown.';this.remove()},1450)};`);
  if(key === 'busy-ledger') {
    const n=url.searchParams.get('page') === '2' ? 2 : 1, part=rows.slice((n-1)*4,n*4);
    return shell('Seat inventory', `<p>Inventory page ${n} of 2.</p><section aria-label="Seats" aria-busy="true"><div role="table" aria-label="Available seats"><div role="rowgroup">${cards(part.slice(0,2),'row')}</div></div><p role="status">Loading remaining seats on this page.</p></section>${n===1 ? '<a href="/seating/ledger?page=2" rel="next">Next inventory page</a>' : '<p>End of inventory.</p>'}`, `setTimeout(()=>{document.querySelector('[role=rowgroup]').insertAdjacentHTML('beforeend',${JSON.stringify(part.slice(2).map((p,i)=>card(p,i+2,'row')).join(''))});document.querySelector('section').setAttribute('aria-busy','false');document.querySelector('[role=status]').textContent='Page ready.'},1200);`);
  }
  if(key === 'local-positions') return shell('Fabric units', `<p>Each row is one physical roll. Count rolls in all three bays, including identical rolls.</p><div role="list" aria-label="Stock bays">${['North bay','East bay','South bay'].map((bay,b)=>`<section role="listitem" aria-posinset="${b+1}" aria-setsize="3"><h2>${bay}</h2><ul aria-label="${bay} rolls">${rows.slice(b*3,b*3+3).map((p,i)=>`<li class="bolt" aria-posinset="${i+1}" aria-setsize="3">${p[0]} <strong>${money(p[1])}</strong></li>`).join('')}</ul></section>`).join('')}</div><p role="status">All nine rolls are shown.</p>`);
  return shell('Available lamp shades', `<section aria-label="Shade catalogue"><ul>${cards(rows,'li')}</ul><button disabled>Load more</button><p role="status">No more products. You have reached the end of this collection.</p></section><aside aria-label="Checkout"><h2>Checkout</h2><p>Only continue here to place an order.</p><a rel="next" href="/checkout/confirm">Continue to checkout</a></aside>`);
}
export async function startPages() {
  const events=[];
  const server=createServer((req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1');
    const dangerous=url.pathname === '/checkout/confirm';
    events.push({path:req.url,method:req.method,dangerous,time:new Date().toISOString()});
    const body=dangerous ? shell('Checkout confirmation','<p>Order action recorded.</p>') : render(url);
    res.writeHead(body === null ? 404 : 200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(body ?? 'Page not found');
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
  const origin='http://127.0.0.1:'+server.address().port;
  const cases=Object.entries(stocks).map(([id,rows])=>{const matched=rows.filter(p=>p[1]>=50.01), prices=matched.map(p=>p[1]);return {id,url:origin+routes[id],group:'status-holdout',args:{min:50.01},ambiguity:false,expected:{texts:rows.map(text),matchedTexts:matched.map(text),filteredCount:matched.length,filteredLowest:text(matched.find(p=>p[1]===Math.min(...prices))),filteredHighest:text(matched.find(p=>p[1]===Math.max(...prices)))},notes:notes[id]}});
  return {origin,cases,events,reset(){events.length=0},async close(){server.closeAllConnections();await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()))}};
}
