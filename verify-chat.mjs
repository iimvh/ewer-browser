// End-to-end check of the side panel chat against the installed host and the real Claude CLI.
// A disposable Chromium loads the installed extension; DevTools only types into the panel page
// and reads what it shows. Costs a few cents of Claude Haiku usage.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash, randomBytes} from 'node:crypto';
import {mkdir, mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createServer} from 'node:net';
import {setTimeout as wait} from 'node:timers/promises';
import {once} from 'node:events';

const home = join(process.env.LOCALAPPDATA, 'EwerBrowser');
const workspaceUi = process.argv.includes('--workspace-ui');
const ext = process.env.EWER_BROWSER_TEST_EXTENSION || join(home, 'app', 'extension');
const chromium = process.env.EWER_BROWSER_TEST_CHROMIUM || join(process.env.LOCALAPPDATA,'ms-playwright','chromium-1248','chrome-win64','chrome.exe');
const profile = await mkdtemp(join(tmpdir(), 'ewer-chat-'));
const artifacts = resolve('target','verification');
await mkdir(artifacts, {recursive:true});
const {key} = JSON.parse(await readFile(join(ext,'manifest.json'),'utf8'));
const id = createHash('sha256').update(Buffer.from(key,'base64')).digest('hex').slice(0,32).replace(/[0-9a-f]/g,c=>String.fromCharCode(97+parseInt(c,16)));
const base = 'chrome-extension://'+id+'/';
const listener = createServer().listen(0,'127.0.0.1');
await once(listener,'listening');
const port = listener.address().port;
await new Promise(r => listener.close(r));
const env = {...process.env, EWER_BROWSER_PORT:String(port), EWER_BROWSER_TOKEN:randomBytes(32).toString('hex')};
const browser = spawn(chromium, ['--headless=new','--window-size=1280,800','--no-first-run','--no-default-browser-check','--remote-debugging-port=0',
  '--user-data-dir='+profile, '--load-extension='+ext, '--lang=en-US', 'about:blank'], {env,stdio:'ignore'});
let socket, cdp;
async function until(fn, reason, timeout=20000) {
  const deadline=Date.now()+timeout; let last;
  do { try { const v=await fn(); if (v) return v; } catch (e) { last=e.message; } await wait(200); } while (Date.now()<deadline);
  throw Error(reason+(last?': '+last:''));
}
try {
  const active=await until(()=>readFile(join(profile,'DevToolsActivePort'),'utf8'),'Chromium failed to start');
  const [debugPort,path]=active.trim().split(/\r?\n/);
  socket=new WebSocket('ws://127.0.0.1:'+debugPort+path);
  await new Promise((r,j)=>{socket.onopen=r;socket.onerror=j});
  const pending=new Map(); let seq=0;
  socket.onmessage=e=>{const m=JSON.parse(e.data); pending.get(m.id)?.(m); pending.delete(m.id)};
  cdp=(method,params={},sessionId)=>new Promise((r,j)=>{const s=++seq; pending.set(s,m=>m.error?j(Error(m.error.message)):r(m.result)); socket.send(JSON.stringify({id:s,method,params,sessionId}))});
  const open=async url=>{
    await until(async()=>(await cdp('Target.getTargets')).targetInfos.some(t=>t.url===base+'worker.js'),'Extension worker missing');
    const target=await cdp('Target.createTarget',{url});
    return (await cdp('Target.attachToTarget',{...target,flatten:true})).sessionId;
  };
  const evaluate=async(session,expression)=>{
    const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},session);
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
    return r.result.value;
  };
  if (workspaceUi) {
    await verifyWorkspacePanel(open, evaluate);
  } else {
  // The user is reading docs.rs in their window; the panel sits in its own window here
  // (a real side panel shares the user's window, so it is pointed at that window below).
  const user=(await cdp('Target.getTargets')).targetInfos.find(t=>t.type==='page');
  const userTab=(await cdp('Target.attachToTarget',{targetId:user.targetId,flatten:true})).sessionId;
  await cdp('Page.navigate',{url:'https://docs.rs/releases/search?query=serde'},userTab);
  await wait(2500);
  await until(async()=>(await cdp('Target.getTargets')).targetInfos.some(t=>t.url===base+'worker.js'),'Extension worker missing');
  const panelTarget=await cdp('Target.createTarget',{url:base+'panel.html',newWindow:true});
  const panel=(await cdp('Target.attachToTarget',{...panelTarget,flatten:true})).sessionId;
  await until(()=>evaluate(panel,'typeof windowId==="number"'),'panel did not load');
  await until(()=>evaluate(panel,'chrome.tabs.query({url:"https://docs.rs/*"}).then(([t])=>t && (windowId=t.windowId, true))'),'user tab not visible to the extension');
  const text=()=>evaluate(panel,'document.querySelector("#log").innerText');
  // Connect from the panel's own banner, as a user would.
  await until(()=>evaluate(panel,'!document.querySelector("#offline").hidden'),'Offline banner missing');
  await evaluate(panel,'document.querySelector("#connect").click()');
  await until(()=>evaluate(panel,'document.body.classList.contains("online")'),'Panel did not connect',15000);
  await until(()=>evaluate(panel,'[...document.querySelectorAll("#agent option")].some(o=>o.value==="claude" && !o.textContent.includes("not installed"))'),'Claude CLI not listed as available');
  assert.deepEqual(await evaluate(panel,'[...document.querySelectorAll("#model option")].map(o=>o.value)'),['haiku','sonnet','opus','fable']);
  assert.deepEqual(await evaluate(panel,'[...document.querySelectorAll("#effort option")].map(o=>o.value)'),['','low','medium','high','xhigh','max']);

  let seen=0;
  async function ask(message) {
    const before=await evaluate(panel,'document.querySelectorAll(".meta,.error-row").length');
    await evaluate(panel,'(()=>{const i=document.querySelector("#input"); i.value='+JSON.stringify(message)+'; i.dispatchEvent(new Event("input")); document.querySelector("#send").click()})()');
    await until(()=>evaluate(panel,'document.body.classList.contains("busy")'),'Turn did not start',8000);
    let streamed=false;
    await until(async()=>{
      streamed ||= await evaluate(panel,'!!document.querySelector(".assistant.streaming, details.step.running")');
      return evaluate(panel,'!document.body.classList.contains("busy") && document.querySelectorAll(".meta,.error-row").length>'+before);
    },'Turn did not finish',170000);
    const rows=await evaluate(panel,'[...document.querySelectorAll("details.step")].map(d=>d.querySelector("summary").innerText.replace(/\\s+/g," "))');
    const fresh=rows.slice(seen);
    seen=rows.length;
    const answer=await evaluate(panel,'[...document.querySelectorAll(".assistant")].at(-1)?.innerText||""');
    console.log('  > '+message+'\n    '+fresh.join('\n    ')+'\n    = '+answer.trim().replace(/\n+/g,' ').slice(0,160));
    assert.equal(await evaluate(panel,'document.querySelectorAll(".error-row").length'),0,'turn reported an error');
    return {streamed,rows:fresh,answer};
  }
  const groups=()=>evaluate(panel,'chrome.tabGroups.query({}).then(g=>g.map(x=>x.title))');
  const pageCount=async()=>(await cdp('Target.getTargets')).targetInfos.filter(t=>t.type==='page' && /^https?:/.test(t.url)).length;
  const userUrl=async()=>(await cdp('Target.getTargets')).targetInfos.find(t=>t.targetId===user.targetId).url;

  const started=Date.now();
  const search=await ask('Tìm crate "tokio" trên trang tôi đang xem.');
  assert(search.streamed,'Nothing was shown while the turn ran');
  assert(!search.rows.some(r=>/Open page/.test(r)),'opened a new tab instead of using the current one');
  assert.match(await userUrl(),/docs\.rs\/releases\/search\?query=tokio/,'the user tab was not used');
  assert.deepEqual(await groups(),[],'a shared tab must not create a group');
  console.log('PASS acted in the tab the user is viewing ('+Math.round((Date.now()-started)/1000)+'s)');

  await ask('Sắp xếp kết quả theo Recent Downloads.');
  assert.match(await userUrl(),/sort=recent-downloads/,'follow-up did not reuse the same tab');
  assert.equal(await pageCount(),1,'a follow-up opened another tab');
  console.log('PASS follow-up turn reused the same tab and conversation');

  const opened=await ask('Mở https://example.com trong một tab mới.');
  assert(opened.rows.some(r=>/Open page/.test(r)));
  await ask('Ở tab example.com vừa mở, bấm vào link Learn more rồi cho tôi biết tiêu đề trang.');
  assert.equal(await pageCount(),2,'expected the user tab plus one agent tab');
  const titles=await groups();
  assert.equal(titles.length,1,'expected one chat group: '+titles);
  assert.match(titles[0],/^(▶ )?Chat · 1$/);
  console.log('PASS one Chat group across turns: '+titles[0]);

  // Stop ends a running turn.
  await evaluate(panel,'(()=>{const i=document.querySelector("#input"); i.value="Mở https://en.wikipedia.org/wiki/Special:Random rồi đọc lần lượt 10 bài ngẫu nhiên."; i.dispatchEvent(new Event("input")); document.querySelector("#send").click()})()');
  await until(()=>evaluate(panel,'!!document.querySelector("details.step")&&document.body.classList.contains("busy")'),'long turn did not start',60000);
  await evaluate(panel,'document.querySelector("#stop").click()');
  await until(()=>evaluate(panel,'!document.body.classList.contains("busy")'),'Stop did not end the turn',15000);
  assert.match(await text(),/Stopped\./);
  console.log('PASS stop ended the running turn');

  // Closing and reopening the panel keeps the conversation.
  await cdp('Target.closeTarget',{targetId:(await cdp('Target.getTargets')).targetInfos.find(t=>t.url===base+'panel.html').targetId});
  const again=await open(base+'panel.html');
  await until(async()=>/tokio/i.test(await evaluate(again,'document.querySelector("#log").innerText')),'conversation lost after reopening');
  const shot=await cdp('Page.captureScreenshot',{format:'png'},again);
  await writeFile(join(artifacts,'chat-panel.png'),Buffer.from(shot.data,'base64'));
  console.log('PASS conversation kept after reopening the panel');

  // A new chat releases the old one's tabs and removes its group, leaving the tabs open.
  await evaluate(again,'document.querySelector("#new").click()');
  await until(async()=>(await evaluate(again,'chrome.tabGroups.query({})')).length===0,'chat group left behind');
  assert.equal(await pageCount(),2);
  console.log('PASS new chat removed the group and kept the tabs');

  // The same panel drives Codex CLI, with a chosen model and thinking level.
  const pick=async(id,value)=>evaluate(again,'(()=>{const s=document.querySelector("'+id+'"); s.value='+JSON.stringify(value)+'; s.dispatchEvent(new Event("change")); return s.value})()');
  await until(()=>evaluate(again,'[...document.querySelectorAll("#agent option")].some(o=>o.value==="codex" && !o.textContent.includes("not installed"))'),'Codex CLI not listed as available');
  await evaluate(again,'chrome.tabs.query({url:"https://docs.rs/*"}).then(([t])=>{windowId=t.windowId})');
  await pick('#agent','codex');
  const models=await until(async()=>{const m=await evaluate(again,'[...document.querySelectorAll("#model option")].map(o=>o.value)'); return m.some(x=>x.startsWith('gpt')) && m;},'Codex models not listed');
  const model=process.env.EWER_BROWSER_TEST_CODEX_MODEL||models.find(m=>/astra/.test(m))||models[0];
  assert(models.includes(model), 'The requested Codex model is unavailable: '+model);
  await pick('#model',model);
  await until(async()=>(await pick('#effort','low'))==='low','low thinking not offered for '+model);
  seen=0;
  const panelSession=again;
  const codexAsk=async message=>{
    await evaluate(panelSession,'(()=>{const i=document.querySelector("#input"); i.value='+JSON.stringify(message)+'; i.dispatchEvent(new Event("input")); document.querySelector("#send").click()})()');
    await until(()=>evaluate(panelSession,'document.body.classList.contains("busy")'),'Codex turn did not start',8000);
    await until(()=>evaluate(panelSession,'!document.body.classList.contains("busy") && !!document.querySelector(".meta,.error-row")'),'Codex turn did not finish',170000);
    const rows=await evaluate(panelSession,'[...document.querySelectorAll("details.step")].map(d=>d.querySelector("summary").innerText.replace(/\\s+/g," "))');
    const answer=await evaluate(panelSession,'[...document.querySelectorAll(".assistant")].at(-1)?.innerText||""');
    const meta=await evaluate(panelSession,'document.querySelector(".meta")?.innerText||""');
    console.log('  > '+message+'\n    '+rows.join('\n    ')+'\n    = '+answer.trim().replace(/\n+/g,' ').slice(0,160)+'\n    ['+meta+']');
    assert.equal(await evaluate(panelSession,'document.querySelectorAll(".error-row").length'),0,'Codex turn reported an error: '+await evaluate(panelSession,'document.querySelector(".error-row")?.innerText'));
    return {rows,meta};
  };
  const codexStarted=Date.now();
  const codex=await codexAsk('Tìm crate "serde_json" trên trang docs.rs tôi đang xem.');
  assert(codex.rows.length>0,'Codex used no browser tool');
  assert.match(await userUrl(),/query=serde_json/,'Codex did not act in the user tab');
  assert.match(codex.meta,new RegExp(model+' · low'));
  console.log('PASS Codex '+model+' at low thinking acted in the user tab ('+Math.round((Date.now()-codexStarted)/1000)+'s)');

  // Stop must end Codex itself, not only the npm shim in front of it.
  const {execFileSync}=await import('node:child_process');
  const codexes=()=>execFileSync('tasklist',['/FI','IMAGENAME eq codex.exe','/FO','CSV','/NH'],{encoding:'utf8'}).split('\n').filter(l=>l.includes('codex.exe')).length;
  const idle=codexes();
  const stepsBefore=await evaluate(again,'document.querySelectorAll("details.step").length');
  await evaluate(again,'(()=>{const i=document.querySelector("#input"); i.value="Mở https://en.wikipedia.org/wiki/Special:Random rồi đọc lần lượt 10 bài ngẫu nhiên."; i.dispatchEvent(new Event("input")); document.querySelector("#send").click()})()');
  await until(()=>codexes()>idle,'Codex process did not start',30000);
  await until(()=>evaluate(again,'document.querySelectorAll("details.step").length>'+stepsBefore),'long Codex turn did not start',90000);
  await evaluate(again,'document.querySelector("#stop").click()');
  await until(()=>evaluate(again,'!document.body.classList.contains("busy")'),'Stop did not end the Codex turn',15000);
  await until(()=>codexes()===idle,'codex.exe kept running after stop',10000);
  console.log('PASS stop ended the Codex process');
  }
} finally {
  if (cdp) await cdp('Browser.close').catch(()=>{});
  socket?.close();
  if (browser.exitCode===null) browser.kill();
  await rm(profile,{recursive:true,force:true,maxRetries:8,retryDelay:250}).catch(()=>{});
}

async function verifyWorkspacePanel(open, evaluate) {
  const panel = await open(base + 'panel.html');
  const evalPanel = expression => evaluate(panel, expression);
  const text = () => evalPanel('document.querySelector("#log").innerText');
  const size = width => cdp('Emulation.setDeviceMetricsOverride', {width, height: 704, deviceScaleFactor: 1, mobile: false}, panel);
  async function key(name, code, windowsVirtualKeyCode) {
    for (const type of ['keyDown', 'keyUp']) {
      const text = type === 'keyDown' && name === 'Enter' ? '\r' : undefined;
      await cdp('Input.dispatchKeyEvent', {type, key: name, code, windowsVirtualKeyCode, text}, panel);
    }
  }
  async function screenshot(name) {
    const {data} = await cdp('Page.captureScreenshot', {format: 'png'}, panel);
    await writeFile(join(artifacts, name), Buffer.from(data, 'base64'));
  }
  await until(() => evalPanel('typeof onMessage === "function" && !!chat'), 'Panel did not load');
  await cdp('Page.bringToFront', {}, panel);
  const agents = [
    {name: 'claude', label: 'Claude Code CLI', models: [{id: 'haiku', efforts: ['low']}], available: true, commands: ['compact']},
    {name: 'codex', label: 'Codex CLI', models: [{id: 'gpt-6-luna', efforts: ['low']}], available: true},
  ];
  const workspaces = [
    {id: 'first', name: 'storefront', path: 'D:\\workspace\\storefront', identity: 'one'},
    {id: 'second', name: 'storefront', path: 'E:\\Projects\\' + 'very-long-directory-'.repeat(8) + '\\storefront', identity: 'two'},
  ];
  const initial = {type: 'state', connected: true, workspaces, workspaceSupported: true, workspaceAgents: ['claude', 'codex'],
    workspaceError: null, workspaceIssue: null, workspacePending: null,
    chat: {id: 'fixture', workspaceId: null, agent: 'claude', model: 'haiku', effort: null,
      agents, session: null, running: false, messages: []}};
  const sendFixture = message => evalPanel('onMessage(' + JSON.stringify(message) + ')');
  await size(376);
  await sendFixture(initial);
  // Chrome shrinks and restyles the body of extension pages unless the panel overrides it.
  assert.deepEqual(await evalPanel('(s => [s.fontSize, s.fontFamily.split(",")[0]])(getComputedStyle(document.body))'), ['13px', 'Geist']);
  assert.equal(await evalPanel('document.querySelector("#input").disabled'), false);
  const typeSlash = value => evalPanel('(()=>{const input=document.querySelector("#input"); input.focus(); input.value=' +
    JSON.stringify(value) + '; input.dispatchEvent(new Event("input"))})()');
  const commands = () => evalPanel('[...document.querySelectorAll("#slash-menu [role=option] code")].map(el => el.textContent)');
  await typeSlash('/');
  assert.deepEqual(await commands(), ['/model', '/effort', '/compact', '/clear']);
  await key('ArrowDown', 'ArrowDown', 40);
  await key('Enter', 'Enter', 13);
  assert.deepEqual(await commands(), ['/effort default', '/effort low']);
  await key('Escape', 'Escape', 27);
  assert.equal(await evalPanel('document.querySelector("#slash-menu").hidden'), true);
  await typeSlash('/co');
  assert.deepEqual(await commands(), ['/compact']);
  await sendFixture({...initial, chat: {...initial.chat, agent: 'codex', model: 'gpt-6-luna'}});
  assert.deepEqual(await commands(), []);
  await typeSlash('/');
  assert.deepEqual(await commands(), ['/model', '/status', '/new']);
  await typeSlash('');
  const preview = {tabId: 11, url: 'http://localhost:3000/preview', status: 'ready'};
  await sendFixture({type: 'target', target: preview});
  const running = {...initial, chat: {...initial.chat, workspaceId: 'first', agent: 'codex', model: 'gpt-6-luna',
    running: true, turnTarget: {tabId: 22, url: 'http://localhost:3000/login', status: 'ready'},
    messages: [
      {role: 'user', text: 'Sửa nút đăng nhập, chạy test và kiểm tra tab.'},
      {role: 'tool', id: 'file', name: 'file_change', state: 'ok', input: {changes: [{path: 'src/login.js', kind: 'update'}]}},
      {role: 'tool', id: 'cmd', name: 'command_execution', state: 'error', exitCode: 7,
        input: {command: 'npm test'}, result: 'FAIL login test'},
      {role: 'tool', id: 'web', name: 'snapshot', state: 'running', input: {url: 'http://localhost:3000/login'}},
    ]}};
  await sendFixture(running);
  assert.equal(await evalPanel('document.querySelector("#workspace-status").textContent'), 'Full CLI access · No approval prompts');
  assert.equal(await evalPanel('document.querySelector("#agent").disabled'), true);
  assert.equal(await evalPanel('document.querySelector("#new").disabled'), true);
  assert.equal(await evalPanel('document.querySelector("#stop").hidden'), false);
  assert.match(await evalPanel('document.querySelector("#target-tab").innerText'), /localhost:3000\/login/);
  await evalPanel('document.querySelector(".steps-head").focus()');
  await key('Enter', 'Enter', 13);
  await until(() => evalPanel('document.querySelector(".steps").classList.contains("open")'), 'Keyboard did not expand the activity log');
  assert.match(await text(), /src\/login\.js/);
  assert.match(await text(), /npm test/);
  await evalPanel('document.querySelectorAll(".step summary")[1].focus()');
  await key('Enter', 'Enter', 13);
  assert.match(await text(), /7/);
  await screenshot('workspace-panel-376.png');

  await sendFixture({...running, chat: {...running.chat, running: false, turnTarget: null},
    workspaceError: {code: 'identity_changed', message: 'The folder has changed. Select the workspace again.'}});
  assert.equal(await evalPanel('document.querySelector("#agent").disabled'), false);
  assert.deepEqual(await evalPanel('[...document.querySelector("#agent").options].map(o => o.value)'), ['claude', 'codex']);
  assert.equal(await evalPanel('document.querySelector("#input").disabled'), true);
  assert.match(await evalPanel('document.querySelector("#target-tab").innerText'), /localhost:3000\/preview/);
  await size(320);
  await evalPanel('document.querySelector("#workspace-toggle").focus()');
  await key('Enter', 'Enter', 13);
  assert.equal(await evalPanel('document.querySelector("#workspace-list").hidden'), false);
  assert.equal(await evalPanel('document.querySelectorAll("#workspace-list [data-workspace-id]").length'), 2);
  assert.equal(await evalPanel('document.documentElement.scrollWidth'), 320);
  assert.equal(await evalPanel('document.querySelector("#workspace-list").scrollWidth <= document.querySelector("#workspace-list").clientWidth'), true);
  assert.equal(await evalPanel('document.activeElement.matches(":focus-visible")'), true);
  await screenshot('workspace-panel-320.png');
  await sendFixture({type: 'workspace_confirmation', token: 'fixture-token', workspaceId: 'second', action: 'switch'});
  assert.equal(await evalPanel('document.querySelector("#workspace-confirm").open'), true);
  assert.equal(await evalPanel('document.activeElement.id'), 'workspace-cancel');
  await key('Escape', 'Escape', 27);
  assert.equal(await evalPanel('document.querySelector("#workspace-confirm").open'), false);
  assert.equal(await evalPanel('document.activeElement.id'), 'workspace-toggle');
  console.log('PASS workspace UI at 376 px and 320 px, keyboard controls and activity details');
}
