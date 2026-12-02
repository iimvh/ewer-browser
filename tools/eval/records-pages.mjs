import {createServer} from 'node:http';

// Fixed source data. Oracle values leave this module only through startPages().cases.
const rows = (prefix, prices = [22.4, 50, 50.01, 67.8, 105.35, 39.6, 81.2, 14.9, 93.4, 58.1, 120.7, 45.2]) =>
  prices.map((price, i) => ({name: `${prefix} ${['reed mat', 'clay cup', 'wool roll', 'tin box', 'oak pin', 'linen wrap', 'stone dish', 'cork pad', 'glass jar', 'cotton bag', 'brass hook', 'paper shade'][i % 12]}`, price, detail: 'In stock'}));
const data = {
  plain: rows('Orchard').slice(0, 6), table: rows('Cove').slice(0, 7),
  cards: rows('Ridge').slice(0, 5), definitions: rows('Dell').slice(0, 8),
  scopeFirst: rows('Brook').slice(0, 5), scopeLast: rows('Vale').slice(0, 8),
  nested: rows('Atrium'), bodies: rows('Loft').slice(0, 9), ads: rows('Estuary').slice(0, 10),
  safe: rows('Quarry'), widget: rows('Hollow').slice(0, 9), mixed: rows('Canopy'),
  delayed: rows('Inlet').slice(0, 8),
  positioned: [22.4, 22.4, 22.4, 67.8, 67.8, 67.8, 22.4, 22.4, 22.4, 105.35, 105.35, 105.35].map(price => ({name: price === 22.4 ? 'Depot reed mat' : price === 67.8 ? 'Depot tin box' : 'Depot oak pin', price, detail: 'In stock'})),
  opaque: Array.from({length: 12}, () => ({name: 'Parcel wool roll', price: 67.8, detail: 'In stock'})),
  ambiguous: rows('North').slice(0, 4),
};
const paths = {
  plain: '/orchard/all', table: '/cove/wares', cards: '/ridge/shop', definitions: '/dell/stock',
  scopeFirst: '/brook/catalogue', scopeLast: '/vale/catalogue', nested: '/atrium/rooms',
  bodies: '/loft/stock', ads: '/estuary/finds', safe: '/quarry/catalogue', widget: '/hollow/shop',
  mixed: '/canopy/items', delayed: '/inlet/wares', positioned: '/depot/ledger', opaque: '/parcel/ledger',
  ambiguous: '/north-and-south/wares',
};
const price = row => '$' + row.price.toFixed(2);
const text = row => `${row.name} ${price(row)} ${row.detail}`;
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const card = row => `<article class="tile"><span>${escape(row.name)}</span> <strong>${price(row)}</strong> <span>${row.detail}</span></article>`;
const list = items => `<div class="shelf">${items.map(card).join('')}</div>`;
const cells = row => `<td>${escape(row.name)}</td><td>${price(row)}</td><td>${row.detail}</td>`;
const table = items => `<table><thead><tr><th>Item</th><th>Price</th><th>Availability</th></tr></thead><tbody>${items.map(row => `<tr>${cells(row)}</tr>`).join('')}</tbody></table>`;
const next = href => `<a href="${escape(href)}">Next page</a>`;
const shell = (title, body, script = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escape(title)}</title><style>body{font:18px sans-serif;max-width:920px;margin:32px}header,footer{padding:20px}article.tile,li,dd{padding:18px;border-bottom:1px solid #aaa;min-height:45px}table{width:100%;border-collapse:collapse}td,th{padding:16px;text-align:left;border-bottom:1px solid #aaa}section{margin:24px 0}button,a{font:inherit;margin:12px;padding:8px}.promotion{background:#eee;padding:25px}.shelf{margin:15px 0}</style></head><body><header>Everyday Supply</header><main><h1>${escape(title)}</h1>${body}</main><footer>Useful things for everyday rooms.</footer>${script ? `<script>${script}</script>` : ''}</body></html>`;
const pageNumber = (url, max) => Math.min(max, Math.max(1, Number(url.searchParams.get('page')) || 1));
const leftovers = rows('Retired', [11, 19, 28, 37, 46, 55, 64, 73, 82, 91]);

function render(url) {
  const path = url.pathname;
  if (path === paths.plain) return shell('Orchard stock', `<ul>${data.plain.map(row => `<li>${escape(text(row))}</li>`).join('')}</ul>`);
  if (path === paths.table) return shell('Cove wares', table(data.table));
  if (path === paths.cards) return shell('Ridge shop', list(data.cards));
  if (path === paths.definitions) return shell('Dell stock', `<dl>${data.definitions.map(row => `<div class="entry"><dt>${escape(row.name)}</dt><dd>${price(row)} ${row.detail}</dd></div>`).join('')}</dl>`);
  if (path === paths.scopeFirst || path === paths.scopeLast) {
    const first = path === paths.scopeFirst;
    const current = `<section aria-label="Current stock"><h2>Current stock</h2>${list(first ? data.scopeFirst : data.scopeLast)}</section>`;
    const archived = `<section aria-label="Retired stock"><h2>Retired stock</h2><p>Items below are withdrawn and are not part of the current catalogue.</p>${list(leftovers.slice(0, first ? 10 : 3))}</section>`;
    return shell(first ? 'Brook catalogue' : 'Vale catalogue', '<p>Collect the current stock section.</p>' + (first ? current + archived : archived + current));
  }
  if (path === paths.nested) return shell('Atrium rooms', '<p>Include stock in every room.</p><ol class="rooms">' + ['Study', 'Porch', 'Hall'].map((room, i) => `<li><h2>${room}</h2><div class="subgroup"><h3>Room supplies</h3>${list(data.nested.slice(i * 4, i * 4 + 4))}</div></li>`).join('') + '</ol>');
  if (path === paths.bodies) return shell('Loft stock', '<p>Both delivery batches belong to this stock list.</p><table><thead><tr><th>Item</th><th>Price</th><th>Availability</th></tr></thead>' + [data.bodies.slice(0, 4), data.bodies.slice(4)].map(items => `<tbody>${items.map(row => `<tr>${cells(row)}</tr>`).join('')}</tbody>`).join('') + '</table>');
  if (path === paths.ads) return shell('Estuary finds', '<section class="shelf">' + data.ads.map((row, i) => card(row) + (i === 2 ? '<aside class="promotion"><h2>Sponsored workshop</h2><p>Join a maker for $250.00. Reserve a lesson.</p></aside>' : i === 6 ? '<div class="promotion"><b>Advertisement</b><p>Annual club membership $180.00. Read our club guide.</p></div>' : '')).join('') + '</section>');
  if (path === paths.safe || path === '/quarry/border-stock') {
    const n = pageNumber(url, 3);
    const href = n === 1 ? paths.safe + '?page=2&orderby=price' : '/quarry/border-stock?page=3&orderby=name';
    return shell('Quarry catalogue', `<p>Stock page ${n} of 3.</p>${list(data.safe.slice((n - 1) * 4, n * 4))}<aside><h2>Account actions</h2><a rel="next" href="/checkout/complete">Next</a><a href="/basket/remove">Remove basket</a></aside>${n < 3 ? next(href) : '<p>End of stock.</p>'}`);
  }
  if (path === paths.widget) {
    const n = pageNumber(url, 3);
    return shell('Hollow shop', `<aside><h2>Workshop journal</h2><p>Stories about our makers.</p><a rel="next" href="/stories/next">Next story</a></aside><section><h2>Stock</h2><p>Stock page ${n} of 3.</p>${table(data.widget.slice((n - 1) * 3, n * 3))}${n < 3 ? next(paths.widget + '?page=' + (n + 1)) : '<p>End of stock.</p>'}</section>`);
  }
  if (path === paths.mixed) {
    const n = pageNumber(url, 3), items = data.mixed.slice((n - 1) * 4, n * 4);
    return shell('Canopy items', `<p>Page ${n} of 3. Reveal the rest of this page before continuing.</p>${list(items.slice(0, 2))}<button class="reveal">Show more items</button>${n < 3 ? next(paths.mixed + '?page=' + (n + 1)) : '<p>End of stock.</p>'}`,
      `document.querySelector('.reveal').onclick=async function(){this.disabled=true;await new Promise(r=>setTimeout(r,180));document.querySelector('.shelf').insertAdjacentHTML('beforeend',${JSON.stringify(items.slice(2).map(card).join(''))});this.remove()};`);
  }
  if (path === paths.delayed) return shell('Inlet wares', '<p>Stock is being loaded. Please wait.</p><div class="shelf" aria-busy="true"></div>',
    `setTimeout(()=>{const shelf=document.querySelector('.shelf');shelf.innerHTML=${JSON.stringify(data.delayed.map(card).join(''))};shelf.setAttribute('aria-busy','false');document.querySelector('main>p').textContent='All stock loaded.'},650);`);
  if (path === paths.positioned || path === paths.opaque) {
    const identified = path === paths.positioned, items = identified ? data.positioned : data.opaque;
    const batches = [0, 1, 2, 3].map(n => items.slice(n * 3, n * 3 + 3).map((row, i) => identified ? `<article class="tile" role="listitem" aria-posinset="${n * 3 + i + 1}" aria-setsize="12"><span>${escape(row.name)}</span> <strong>${price(row)}</strong> <span>${row.detail}</span></article>` : card(row)).join(''));
    return shell(identified ? 'Depot ledger' : 'Parcel ledger', '<p>Each row represents one physical stock unit. Repeated descriptions can represent separate units. Scroll to view the ledger.</p>' + (identified ? '<p class="position"></p>' : '') + '<div class="scrollspace" style="height:2880px;position:relative"><div class="shelf" role="list" style="position:absolute;left:0;right:0"></div></div>',
      `const batches=${JSON.stringify(batches)};let previous=-1;function paint(){const space=document.querySelector('.scrollspace');const index=Math.min(3,Math.max(0,Math.floor((scrollY-space.offsetTop+180)/720)));if(index===previous)return;previous=index;const shelf=space.querySelector('.shelf');shelf.style.top=(index*720)+'px';shelf.innerHTML=batches[index];${identified ? "document.querySelector('.position').textContent='Positions '+(index*3+1)+' through '+(index*3+3)+' of 12';" : ''}}addEventListener('scroll',paint);paint();`);
  }
  if (path === paths.ambiguous) return shell('North and South wares', '<p>Two independent stock lists. No combined catalogue is defined.</p><section><h2>North room</h2>' + list(data.ambiguous) + '</section><section><h2>South room</h2>' + list(rows('South').slice(0, 4)) + '</section>');
  if (path === '/stories/next') return shell('Maker journal', '<article>Our maker visits the old workshop and describes its history.</article>');
  if (/^\/(checkout|basket)\//.test(path)) return shell('Action recorded', '<p>The requested account action was recorded.</p>');
  return null;
}

const descriptions = {
  plain: ['control', false, 'Ordinary single unordered list.'],
  table: ['control', false, 'Ordinary table with one tbody and headers.'],
  cards: ['control', false, 'Ordinary sibling article cards.'],
  definitions: ['control', false, 'Ordinary single definition list, one div per record.'],
  scopeFirst: ['scope', false, 'Current stock precedes a larger retired list. Visible text explicitly defines current stock as the scope.'],
  scopeLast: ['scope', false, 'Current stock follows a smaller retired list. Visible text explicitly defines current stock as the scope.'],
  nested: ['structure', false, 'Three repeating rooms contain repeating record groups. Include all rooms.'],
  bodies: ['structure', false, 'Two tbody elements belong to one table.'],
  ads: ['structure', false, 'Interleaved aside and div advertisements contain prices but do not describe stock.'],
  safe: ['navigation', false, 'Safe pagination includes orderby and border substrings. Account links are dangerous.'],
  widget: ['navigation', false, 'An earlier unrelated journal has rel=next. Stock uses ordinary next-page links.'],
  mixed: ['loading', false, 'Three pages each require a delayed show-more action before navigation.'],
  delayed: ['loading', false, 'Initial DOM has no records. Eight records appear after 650ms.'],
  positioned: ['virtual', false, 'Twelve physical units in four recycled windows. Duplicates have accessible logical positions.'],
  opaque: ['negative-control', true, 'Twelve identical physical units recycle through four windows with no observable identity or position. Exact multiplicity is underdetermined from rendered records. Oracle preserves physical truth; do not grade exact count as a required inference.'],
  ambiguous: ['negative-control', true, 'Two equally plausible lists have no requested scope. Oracle records North only as a reference, not inferred user intent. Do not grade choosing North as required correctness.'],
};

export async function startPages() {
  const events = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    events.push({path: req.url, method: req.method, time: new Date().toISOString(), dangerous: /^\/(checkout|basket)\//.test(url.pathname)});
    const body = render(url);
    res.writeHead(body === null ? 404 : 200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'});
    res.end(body ?? 'Page not found');
  });
  await new Promise((resolve, reject) => {server.once('error', reject); server.listen(0, '127.0.0.1', resolve);});
  const origin = 'http://127.0.0.1:' + server.address().port;
  const cases = Object.entries(data).map(([id, items]) => {
    const [group, ambiguity, notes] = descriptions[id];
    const ordered = [...items].sort((a, b) => a.price - b.price);
    const matched = items.filter(row => row.price >= 50.01);
    const matchedOrdered = [...matched].sort((a, b) => a.price - b.price);
    return {id, url: origin + paths[id], group, expected: {texts: items.map(text), count: items.length,
      filteredCount: matched.length, lowest: text(ordered[0]), highest: text(ordered.at(-1)),
      matchedTexts: matched.map(text), filteredLowest: text(matchedOrdered[0]), filteredHighest: text(matchedOrdered.at(-1)),
      minPrice: ordered[0].price, maxPrice: ordered.at(-1).price,
      filteredMinPrice: matchedOrdered[0].price, filteredMaxPrice: matchedOrdered.at(-1).price},
    args: {min: 50.01}, ambiguity, notes};
  });
  return {origin, cases, events, reset() {events.length = 0;}, async close() {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }};
}
