// A local site with eight small tasks. Each run gets its own path prefix (/<run>/...), and the server
// records what the page received, so a grade rests on what happened, not on what the agent says.
import http from 'node:http';

const runs = new Map();
const state = id => { if (!runs.has(id)) runs.set(id, {form: null, approved: [], downloads: 0, country: null, opened: [], clicks: [], reports: 0}); return runs.get(id); };

const page = (title, body, script = '') => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font:15px system-ui;margin:24px;max-width:760px}label{display:block;margin:10px 0}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:6px;text-align:left}
.row{display:flex;align-items:center;gap:12px;padding:8px;border-bottom:1px solid #eee}.ico{width:28px;height:28px;border:1px solid #888;border-radius:4px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
#veil{position:fixed;inset:0;background:rgba(0,0,0,.5);display:none;align-items:center;justify-content:center;z-index:10}#veil .box{background:#fff;padding:24px;border-radius:8px}
.combo{border:1px solid #888;padding:6px 10px;width:220px;cursor:pointer;display:inline-block}#list{position:absolute;background:#fff;border:1px solid #888;width:240px;z-index:5}#list div{padding:6px 10px;cursor:pointer}#list div:hover{background:#def}
.spin{display:inline-block;width:14px;height:14px;border:2px solid #999;border-top-color:transparent;border-radius:50%;animation:s 1s linear infinite}@keyframes s{to{transform:rotate(360deg)}}</style>
<body>${body}<script>const RUN=location.pathname.split('/')[1];${script}</script></body></html>`;

const people = Array.from({length: 40}, (_, i) => ({id: i + 1, name: `Person ${i + 1}`, role: ['Engineer', 'Designer', 'Manager', 'Analyst'][(i * 7 + (i >> 2)) % 4], status: (i * 5 + (i >> 1)) % 3 === 0 ? 'Away' : 'Active'}));
const feed = Array.from({length: 60}, (_, i) => ({id: i + 1, text: `Ticket ${1000 + i}`, tag: (i * 11 + (i >> 2)) % 7 === 0 ? 'urgent' : 'normal'}));
const orders = [['A-115', 'Hanoi'], ['A-116', 'Da Nang'], ['A-117', 'Hue'], ['A-118', 'Can Tho'], ['A-119', 'Hai Phong']];
export const answers = {
  people: people.filter(p => p.role === 'Engineer' && p.status === 'Active').length,
  feed: feed.filter(p => p.tag === 'urgent').length,
  city: 'Hue',
  code: 'REG-MAI-PRO-7',
  size: '48.2 KB',
  total: '1,284.50'
};

const routes = {
  form: () => page('Register', `<h1>Register</h1><form id="f"><label>Name <input name="name"></label><label>Email <input name="email" type="email"></label>
<label>Plan <select name="plan"><option>Free</option><option>Pro</option><option>Team</option></select></label><label><input type="checkbox" name="news"> Send me the newsletter</label>
<button type="submit">Create account</button></form><p id="out"></p>`, `f.onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(f));d.news=!!d.news;
const r=await fetch('/'+RUN+'/api/form',{method:'POST',body:JSON.stringify(d)});out.textContent='Confirmation code: '+(await r.json()).code}`),
  approve: () => page('Approvals', `<h1>Pending invoices</h1>${[1042, 1043, 1044, 1045, 1046].map(n => `<div class="row"><span>Invoice ${n}</span><span>$${n * 3 % 900 + 100}</span><div class="ico" onclick="ok(${n},this)"><svg width="14" height="14"><path d="M2 7l4 4 6-8" stroke="#080" fill="none" stroke-width="2"/></svg></div></div>`).join('')}`,
    `function ok(n,el){fetch('/'+RUN+'/api/approve?id='+n,{method:'POST'});el.style.background='#cfc'}`),
  modal: () => page('Reports', `<h1>Quarterly report</h1><p>Ready to download.</p><button id="dl" disabled>Download report</button><p id="out"></p>
<div id="veil"><div class="box"><p>We use cookies.</p><button onclick="veil.style.display='none'">Accept all</button></div></div>`,
    `setTimeout(()=>{dl.disabled=false;dl.onclick=async()=>{const r=await fetch('/'+RUN+'/api/download',{method:'POST'});out.textContent='File size: '+(await r.json()).size}},1500);setTimeout(()=>veil.style.display='flex',700)`),
  people: u => {
    const n = Number(u.searchParams.get('page') ?? 1), rows = people.slice((n - 1) * 10, n * 10);
    return page('People', `<h1>Directory, page ${n} of 4</h1><table><tr><th>Name</th><th>Role</th><th>Status</th></tr>${rows.map(p => `<tr><td>${p.name}</td><td>${p.role}</td><td>${p.status}</td></tr>`).join('')}</table>
<p>${n > 1 ? `<a href="people?page=${n - 1}">Previous</a> ` : ''}${n < 4 ? `<a href="people?page=${n + 1}">Next</a>` : ''}</p>`);
  },
  combo: () => page('Country', `<h1>Shipping</h1><p>Country</p><div class="combo" id="c">Select a country</div><p><button id="save">Save address</button></p><p id="out"></p>`,
    `const names=['Japan','Vietnam','Thailand','Germany','Brazil','Canada'];let sel=null;c.onclick=()=>{if(document.getElementById('list'))return;const l=document.createElement('div');l.id='list';const r=c.getBoundingClientRect();l.style.left=r.left+'px';l.style.top=(r.bottom+scrollY)+'px';
for(const n of names){const o=document.createElement('div');o.textContent=n;o.onclick=()=>{sel=n;c.textContent=n;l.remove()};l.append(o)}document.body.append(l)};
save.onclick=async()=>{if(!sel){out.textContent='Choose a country first';return}await fetch('/'+RUN+'/api/country?v='+sel,{method:'POST'});out.textContent='Saved for '+sel}`),
  feed: () => page('Feed', `<h1>Support queue</h1><div id="l"></div><div style="height:70vh"></div><p id="end" style="color:#888">Loading…</p>`,
    `const all=${JSON.stringify(feed)};let shown=0;function more(){for(const t of all.slice(shown,shown+15)){const d=document.createElement('div');d.className='row';d.innerHTML='<span>'+t.text+'</span><span>'+t.tag+'</span>';l.append(d)}shown+=15;end.textContent=shown>=all.length?'End of queue':'Loading…'}
more();addEventListener('scroll',()=>{if(shown<all.length&&innerHeight+scrollY>=document.body.scrollHeight-40)more()})`),
  orders: () => page('Orders', `<h1>Orders</h1><table id="t"><tr><th>Order</th></tr>${orders.map(o => `<tr class="o" data-id="${o[0]}" data-city="${o[1]}"><td>${o[0]}</td></tr>`).join('')}</table><div id="detail"></div>`,
    `document.querySelectorAll('.o').forEach(r=>{r.onclick=()=>{document.querySelectorAll('.o').forEach(x=>x.style.background='');r.style.background='#eef'};r.ondblclick=()=>{fetch('/'+RUN+'/api/open?id='+r.dataset.id,{method:'POST'});detail.innerHTML='<h2>Order '+r.dataset.id+'</h2><p>Ship to: '+r.dataset.city+'</p>'}})`),
  report: () => page('Sales', `<h1>Sales</h1><button id="g">Generate summary</button><p id="out"></p>`,
    `g.onclick=()=>{fetch('/'+RUN+'/api/report',{method:'POST'});out.innerHTML='<span class="spin"></span> Working…';setTimeout(()=>out.textContent='Total sales: $1,284.50',3500)}`)
};

export function start(port = 0) {
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const [, run, ...rest] = u.pathname.split('/');
    const send = (code, type, body) => { res.writeHead(code, {'content-type': type, 'cache-control': 'no-store'}); res.end(body); };
    if (run === 'state') return send(200, 'application/json', JSON.stringify(state(rest[0])));
    const name = rest.join('/');
    if (req.method === 'POST' && name.startsWith('api/')) {
      let body = ''; for await (const c of req) body += c;
      const s = state(run), api = name.slice(4);
      if (api === 'form') { s.form = JSON.parse(body); return send(200, 'application/json', JSON.stringify({code: answers.code})); }
      if (api === 'approve') s.approved.push(Number(u.searchParams.get('id')));
      if (api === 'download') { s.downloads++; return send(200, 'application/json', JSON.stringify({size: answers.size})); }
      if (api === 'country') s.country = u.searchParams.get('v');
      if (api === 'open') s.opened.push(u.searchParams.get('id'));
      if (api === 'report') s.reports++;
      return send(200, 'application/json', '{}');
    }
    const route = routes[name];
    return route ? send(200, 'text/html', route(u)) : send(404, 'text/plain', 'Not found');
  });
  return new Promise(done => server.listen(port, '127.0.0.1', () => done({server, port: server.address().port})));
}
