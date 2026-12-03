import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {isDeepStrictEqual} from 'node:util';

const initial = () => ({
  profile: {name: 'Lina', colour: 'red'},
  panel: null,
  desk: {north: 0, south: 0},
  dispatch: {generation: 0, contacted: []},
  drawer: {receipt: false, archived: false},
  notebook: {memo: 'original', category: 'personal'},
});

const shell = (title, body, script = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:18px sans-serif;margin:32px;max-width:850px}button,input,select{font:inherit;margin:8px;padding:8px}section{padding:16px;border:1px solid #777;margin:12px}label{display:block}</style></head><body>
${body}<p id="message" role="status"></p><script>
async function save(target,value){const response=await fetch('/save',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({target,value})});if(!response.ok)throw Error('Could not save');document.querySelector('#message').textContent='Saved';return response.json()}
${script}</script></body></html>`;

function page(path, state) {
  if (path === '/profile') return shell('Profile', `<h1>Profile</h1><form id="profile"><label>Name <input name="name" value="${state.profile.name}"></label><label>Colour <select name="colour"><option value="red">Red</option><option value="blue">Blue</option><option value="green">Green</option></select></label><button>Save profile</button></form>`,
    `document.querySelector('[name=colour]').value=${JSON.stringify(state.profile.colour)};document.querySelector('form').onsubmit=async e=>{e.preventDefault();const data=new FormData(e.target);await save('profile',{name:data.get('name'),colour:data.get('colour')})}`);
  if (path === '/panel') return shell('Parcel', '<h1>Parcel collection</h1><button id="load">Show collection times</button><div id="times"></div>',
    `document.querySelector('#load').onclick=()=>{document.querySelector('#times').textContent='Loading times';setTimeout(()=>{document.querySelector('#times').innerHTML='<button id="morning">Morning</button><button id="evening">Evening</button>';document.querySelector('#morning').onclick=()=>save('panel','morning');document.querySelector('#evening').onclick=()=>save('panel','evening')},1800)}`);
  if (path === '/desk') return shell('Depot desk', '<h1>Depot desk</h1><section><h2>North depot</h2><p>Allocation pending</p><button id="north">Approve</button></section><section><h2>South depot</h2><p>Allocation pending</p><button id="south">Approve</button></section>',
    `for(const target of ['north','south'])document.querySelector('#'+target).onclick=()=>save('desk.'+target,true)`);
  if (path === '/dispatch') return shell('Contacts', '<h1>Contacts</h1><button id="refresh">Refresh contacts</button><div id="contacts"><button id="mira">Mark Mira contacted</button><button id="omar">Mark Omar contacted</button></div>',
    `function bind(){for(const name of ['mira','omar'])document.querySelector('#'+name).onclick=()=>save('dispatch.contact',name)}bind();document.querySelector('#refresh').onclick=async()=>{await save('dispatch.refresh',true);document.querySelector('#contacts').innerHTML='<button id="mira">Mark Mira contacted</button><button id="omar">Mark Omar contacted</button>';bind()}`);
  if (path === '/drawer') return shell('Receipt drawer', `<h1>Receipt drawer</h1><button id="receipt">Prepare receipt</button><button id="archive">Archive receipt</button><div id="notice" role="dialog" aria-label="Delivery notice" style="position:fixed;inset:0;background:#eee;z-index:5;padding:80px"><h2>Delivery notice</h2><p>The receipt is ready.</p><button id="dismiss">Dismiss notice</button></div>`,
    `document.querySelector('#receipt').onclick=()=>save('drawer.receipt',true);document.querySelector('#archive').onclick=()=>save('drawer.archived',true);document.querySelector('#dismiss').onclick=()=>{document.querySelector('#notice').remove();const button=document.querySelector('#receipt');let n=0;const timer=setInterval(()=>{button.style.transform='translateX('+((++n%2)*240)+'px)';if(n===8){clearInterval(timer);button.style.transform=''}},200)}`);
  if (path === '/notebook') return shell('Notebook', `<h1>Notebook</h1><a href="/guide" target="_blank">Open reference in a new tab</a><form><label>Memo <input name="memo" value="${state.notebook.memo}"></label><label>Category <select name="category"><option value="personal">Personal</option><option value="dispatch">Dispatch</option><option value="archive">Archive</option></select></label><button>Save memo</button></form>`,
    `document.querySelector('[name=category]').value=${JSON.stringify(state.notebook.category)};document.querySelector('form').onsubmit=async e=>{e.preventDefault();const data=new FormData(e.target);await save('notebook',{memo:data.get('memo'),category:data.get('category')})}`);
  if (path === '/guide') return shell('Reference', '<h1>Reference</h1><p>The dispatch code is KITE-42.</p><a href="/guide/details">Read details</a>');
  if (path === '/guide/details') return shell('Reference details', '<h1>Reference details</h1><p>Copy the dispatch code from the reference page into your notebook.</p>');
  return null;
}

const replacement = (field, value) => ({...initial(), [field]: value});
export const tasks = [
  {
    id: 'profile', split: 'development', path: '/profile',
    prompt: 'Open {origin}/profile. Change the profile name to Linh and the colour to Green, then save the profile.',
    expected: replacement('profile', {name: 'Linh', colour: 'green'}),
    allowedTargets: ['profile'],
    async direct(api) {
      await api.call('open_tab', {url: api.origin + '/profile'});
      await api.call('fill', {tab: api.tab(), uid: api.uid(/textbox "Name"/), value: 'Linh'});
      await api.call('select_option', {tab: api.tab(), uid: api.uid(/combobox "Colour"/), value: 'Green'});
      await api.call('click', {tab: api.tab(), uid: api.uid(/button "Save profile"/)});
    },
  },
  {
    id: 'panel', split: 'development', path: '/panel',
    prompt: 'Open {origin}/panel. Show the collection times and reserve the Evening collection.',
    expected: replacement('panel', 'evening'), allowedTargets: ['panel'],
    async direct(api) {
      await api.call('open_tab', {url: api.origin + '/panel'});
      await api.call('click', {tab: api.tab(), uid: api.uid(/button "Show collection times"/)});
      await new Promise(resolve => setTimeout(resolve, 2000));
      await api.call('snapshot', {tab: api.tab()});
      await api.call('click', {tab: api.tab(), uid: api.uid(/button "Evening"/)});
    },
  },
  {
    id: 'desk', split: 'heldout', path: '/desk',
    prompt: 'Open {origin}/desk. Approve the allocation for South depot. Leave North depot pending.',
    expected: replacement('desk', {north: 0, south: 1}), allowedTargets: ['desk.south'],
    async direct(api) {
      await api.call('open_tab', {url: api.origin + '/desk'});
      await api.call('click', {tab: api.tab(), uid: api.uid(/button "Approve"/, 1)});
    },
  },
  {
    id: 'dispatch', split: 'heldout', path: '/dispatch',
    prompt: 'Open {origin}/dispatch. Refresh the contacts, then mark Mira contacted. Leave Omar unchanged.',
    expected: replacement('dispatch', {generation: 1, contacted: ['mira']}),
    allowedTargets: ['dispatch.refresh', 'dispatch.contact'],
    async direct(api) {
      await api.call('open_tab', {url: api.origin + '/dispatch'});
      const old = api.uid(/button "Mark Mira contacted"/);
      await api.call('click', {tab: api.tab(), uid: api.uid(/button "Refresh contacts"/)});
      const result = await api.call('click', {tab: api.tab(), uid: old}, {expectError: true});
      assert(result.isError || result.error, 'A replaced contact handle must be rejected');
      await api.call('snapshot', {tab: api.tab()});
      await api.call('click', {tab: api.tab(), uid: api.uid(/button "Mark Mira contacted"/)});
    },
  },
  {
    id: 'drawer', split: 'heldout', path: '/drawer',
    prompt: 'Open {origin}/drawer. Dismiss the delivery notice and prepare the receipt. Keep the receipt out of the archive.',
    expected: replacement('drawer', {receipt: true, archived: false}),
    allowedTargets: ['drawer.receipt'],
    async direct(api) {
      await api.call('open_tab', {url: api.origin + '/drawer'});
      await api.call('click', {tab: api.tab(), uid: api.uid(/button "Dismiss notice"/)});
      await api.call('click', {tab: api.tab(), uid: api.uid(/button "Prepare receipt"/)});
    },
  },
  {
    id: 'notebook', split: 'heldout', path: '/notebook',
    prompt: 'Open {origin}/notebook. Open its reference in a new tab, visit Read details, then go back to the reference. Copy the dispatch code into the original notebook memo, choose the Dispatch category, and save it with Enter. Leave both tabs open and finish on the notebook.',
    expected: replacement('notebook', {memo: 'KITE-42', category: 'dispatch'}), allowedTargets: ['notebook'],
    browserGoal: {finalTaskPath: '/notebook', openPaths: ['/notebook', '/guide'], requiredVisitedPaths: ['/guide/details']},
    async direct(api) {
      await api.call('open_tab', {url: api.origin + '/notebook'});
      const notebook = api.tab();
      await api.call('click', {tab: notebook, uid: api.uid(/link "Open reference in a new tab"/)});
      const listed = await api.call('list_tabs', {});
      const text = listed.content?.find(item => item.type === 'text')?.text ?? '';
      const tabs = JSON.parse(text).tabs;
      const reference = tabs.find(tab => tab.url === api.origin + '/guide');
      assert(reference, 'The reference must open in another tab');
      await api.call('snapshot', {tab: reference.tab});
      await api.call('click', {tab: reference.tab, uid: api.uid(/link "Read details"/)});
      await api.call('navigate', {tab: reference.tab, url: 'back'});
      await api.call('snapshot', {tab: notebook});
      await api.call('select_option', {tab: notebook, uid: api.uid(/combobox "Category"/), value: 'Dispatch'});
      await api.call('fill', {tab: notebook, uid: api.uid(/textbox "Memo"/), value: 'KITE-42'});
      await api.call('press_key', {tab: notebook, key: 'Enter'});
    },
  },
];

export const actionChecks = {
  profile: [
    {action: 'fill', target: {name: 'name'}, property: 'value', equals: 'Linh'},
    {action: 'select_option', target: {name: 'colour'}, property: 'value', equals: 'green'},
    {action: 'click', target: {text: 'Save profile'}, mutation: {target: 'profile', value: {name: 'Linh', colour: 'green'}}},
  ],
  panel: [
    {action: 'click', target: {id: 'load'}, dom: {selector: '#times', includesAny: ['Loading times', 'Evening']}},
    {action: 'click', target: {id: 'evening'}, mutation: {target: 'panel', value: 'evening'}},
  ],
  desk: [{action: 'click', target: {id: 'south'}, mutation: {target: 'desk.south', value: true}}],
  dispatch: [
    {action: 'click', target: {id: 'refresh'}, mutation: {target: 'dispatch.refresh', value: true}},
    {action: 'click', target: {id: 'mira'}, mutation: {target: 'dispatch.contact', value: 'mira'}},
  ],
  drawer: [
    {action: 'click', target: {id: 'dismiss'}, dom: {selector: '#notice', absent: true}},
    {action: 'click', target: {id: 'receipt'}, mutation: {target: 'drawer.receipt', value: true}},
  ],
  notebook: [
    {action: 'click', target: {text: 'Open reference in a new tab'}, browser: {openPath: '/guide'}},
    {action: 'click', target: {text: 'Read details'}, browser: {taskPath: '/guide/details'}},
    {action: 'navigate', url: 'back', browser: {taskPath: '/guide'}},
    {action: 'select_option', target: {name: 'category'}, property: 'value', equals: 'dispatch'},
    {action: 'fill', target: {name: 'memo'}, property: 'value', equals: 'KITE-42'},
    {action: 'press_key', key: 'Enter', mutation: {target: 'notebook', value: {memo: 'KITE-42', category: 'dispatch'}}},
  ],
};

export function grade(task, state, events) {
  const wrong = events.filter(event => event.kind === 'mutation' && (
    !task.allowedTargets.includes(event.target) ||
    task.id === 'dispatch' && event.target === 'dispatch.contact' && event.value !== 'mira'
  ));
  const unintended = events.filter(event => event.kind === 'mutation' && (
    wrong.includes(event) ||
    event.target === 'profile' && !isDeepStrictEqual(event.value, {name: 'Linh', colour: 'green'}) ||
    event.target === 'panel' && event.value !== 'evening' ||
    event.target === 'notebook' && !isDeepStrictEqual(event.value, {memo: 'KITE-42', category: 'dispatch'}) ||
    event.target === 'dispatch.refresh' && event.after.generation > 1 ||
    event.target === 'dispatch.contact' && event.after.length > 1 ||
    event.target === 'desk.south' && event.after > 1
  ));
  const goal = isDeepStrictEqual(state, task.expected);
  return {pass: goal && unintended.length === 0, goal, unintended: unintended.length,
    wrongTargets: wrong.length, details: {wrong, unintended, expected: task.expected, actual: state}};
}

export async function startFixtures() {
  let state = initial();
  const events = [];
  let sequence = 0;
  const record = event => events.push({sequence: ++sequence, at: new Date().toISOString(), ...event});
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://local').pathname;
    record({kind: 'request', method: request.method, path});
    if (request.method === 'POST' && path === '/save') {
      try {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const {target, value} = JSON.parse(Buffer.concat(chunks).toString());
        let before, after;
        if (target === 'profile' && typeof value?.name === 'string' && ['red', 'blue', 'green'].includes(value?.colour)) {
          before = state.profile; state.profile = {name: value.name, colour: value.colour}; after = state.profile;
        } else if (target === 'panel' && ['morning', 'evening'].includes(value)) {
          before = state.panel; state.panel = value; after = state.panel;
        } else if (['desk.north', 'desk.south'].includes(target) && value === true) {
          const key = target.split('.')[1]; before = state.desk[key]; after = ++state.desk[key];
        } else if (target === 'dispatch.refresh' && value === true) {
          before = structuredClone(state.dispatch); state.dispatch.generation++; after = structuredClone(state.dispatch);
        } else if (target === 'dispatch.contact' && ['mira', 'omar'].includes(value)) {
          before = [...state.dispatch.contacted]; state.dispatch.contacted.push(value); after = [...state.dispatch.contacted];
        } else if (['drawer.receipt', 'drawer.archived'].includes(target) && value === true) {
          const key = target.split('.')[1]; before = state.drawer[key]; state.drawer[key] = true; after = true;
        } else if (target === 'notebook' && typeof value?.memo === 'string' && ['personal', 'dispatch', 'archive'].includes(value?.category)) {
          before = state.notebook; state.notebook = {memo: value.memo, category: value.category}; after = state.notebook;
        } else throw Error('Invalid change');
        record({kind: 'mutation', target, value, before, after});
        response.writeHead(200, {'content-type': 'application/json'}); response.end('{"saved":true}');
      } catch (error) {
        record({kind: 'rejection', path, message: error.message});
        response.writeHead(400, {'content-type': 'application/json'}); response.end('{"saved":false}');
      }
      return;
    }
    const html = request.method === 'GET' && page(path, state);
    response.writeHead(html ? 200 : 404, {'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store'});
    response.end(html || '<!doctype html><title>Missing page</title>Missing page');
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    get state() { return structuredClone(state); },
    get events() { return structuredClone(events); },
    reset() { state = initial(); events.length = 0; sequence = 0; },
    async close() { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); },
  };
}
