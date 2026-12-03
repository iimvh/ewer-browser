import {drawPointer, cursorPosition, mutationAge, showControlIndicator, removeOverlays} from './cursor.js';
import {harvest, summarize} from './collect.js';

const attached = new Map();
const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
const message = text => ({content:[{type:'text',text}]});
const indicatorExpression = lifetime => '('+showControlIndicator.toString()+')('+lifetime+')';
// About 5.5k tokens. Pages above this are trimmed around the viewport.
const BUDGET = 20000;
// Below the host's 45 s deadline, so the agent hears why instead of timing out.
const COMMAND_LIMIT = 30000;
// An outline that took this long to build is worth reusing while the page is unchanged.
const SLOW_BUILD = 400;
const TOO_LARGE = 'This page is too large to read in time. Use screenshot to look at it.';

function within(promise,limit,reason) {
  let timer;
  const expired=new Promise((_,reject)=>{ timer=setTimeout(()=>reject(Error(reason)),limit); });
  return Promise.race([promise,expired]).finally(()=>clearTimeout(timer));
}

function command(tabId,method,params={}) {
  const state=attached.get(tabId);
  if (!state || state.signal?.aborted) throw Error('Browser control stopped.');
  return within(chrome.debugger.sendCommand({tabId},method,params),COMMAND_LIMIT,
    method==='Accessibility.getFullAXTree' || method==='DOMSnapshot.captureSnapshot'
      ? TOO_LARGE : method==='Page.navigate' ? 'The website did not respond in time.'
      : 'Chrome did not answer. The page may be busy or showing a dialog.');
}

export function forget(tabId) {
  attached.delete(tabId);
}
export async function release(tabId) {
  const state=attached.get(tabId);
  if (!state) return;
  forget(tabId);
  if (state.world && !state.dialog) {
    // A busy page must not keep the debugger attached.
    await within(chrome.debugger.sendCommand({tabId},'Runtime.evaluate',{
      contextId:state.world, expression:'('+removeOverlays.toString()+')()',
    }),1000,'Overlay removal timed out.').catch(()=>{});
  }
  try { await chrome.debugger.detach({tabId}); } catch { /* Tab closed or already detached. */ }
}

function newDocument(state) {
  state.world=null;
  state.nodes.clear();
  state.names.clear();
  state.last=null;
  state.outline=null;
  state.page=null;
  state.committed++;
}
const dialogOutcomes={
  alert:'It was closed.',
  confirm:'It was answered Cancel. If the user wants to proceed, ask them to do this step themselves.',
  prompt:'It was dismissed. If it needs an answer, ask the user to do this step themselves.',
  beforeunload:'The page stayed open because it has unsaved changes.'
};
// A dialog freezes the page and every command sent to it, so the running action answers it.
// OK on a confirm or prompt could pay, send or delete, so only an alert is accepted, and a
// leave-page warning when the action is meant to discard the page.
function answerDialog(tabId,state) {
  const {type,message:text}=state.dialog;
  const accept=type==='alert' || type==='beforeunload' && state.discarding;
  if (type==='beforeunload' && !accept) state.kept=true;
  if (!accept || type==='alert') {
    state.notes.push('The page opened a '+type+' dialog'+(text?': '+JSON.stringify(clean(text,200)):'')+'. '+dialogOutcomes[type]);
  }
  chrome.debugger.sendCommand({tabId},'Page.handleJavaScriptDialog',{accept}).catch(()=>{});
}

// Navigation and request tracking lets an action wait exactly as long as the page needs.
chrome.debugger.onEvent.addListener(({tabId},method,params) => {
  const state=attached.get(tabId);
  if (!state) return;
  const main = params?.frameId===state.mainFrame;
  switch (method) {
    case 'Page.javascriptDialogOpening':
      state.dialog=params;
      // A dialog that opens between actions belongs to the user.
      if (state.running) answerDialog(tabId,state);
      break;
    case 'Page.javascriptDialogClosed':
      state.dialog=null;
      break;
    case 'Page.frameRequestedNavigation':
      if (main && params.disposition==='currentTab') state.pending=Date.now();
      break;
    case 'Page.frameStartedLoading':
      if (main) state.pending=Date.now();
      break;
    case 'Page.frameStoppedLoading':
      if (main) state.pending=false;
      break;
    case 'Page.frameNavigated':
      if (!params.frame.parentId) {
        state.mainFrame=params.frame.id;
        state.pending=false;
        newDocument(state);
      }
      break;
    case 'Page.domContentEventFired':
      state.refreshIndicator?.();
      break;
    case 'Network.requestWillBeSent':
      if (['XHR','Fetch','Document'].includes(params.type)) state.inflight.set(params.requestId,Date.now());
      break;
    case 'Network.loadingFinished': case 'Network.loadingFailed':
      state.inflight.delete(params.requestId);
      break;
  }
});

async function attach(tabId,signal) {
  if (signal?.aborted) throw Error('Browser control stopped.');
  if (attached.has(tabId)) return attached.get(tabId);
  await chrome.debugger.attach({tabId},'1.3');
  if (signal?.aborted) {
    await chrome.debugger.detach({tabId}).catch(()=>{});
    throw Error('Browser control stopped.');
  }
  const state = {nodes:new Set(), names:new Map(), world:null, last:null, committed:0, pending:false,
    inflight:new Map(), mainFrame:null, signal, dialog:null, running:false, discarding:false, kept:false, notes:[]};
  attached.set(tabId,state);
  try {
    await command(tabId,'Emulation.setFocusEmulationEnabled',{enabled:true});
    await command(tabId,'Page.enable');
    await command(tabId,'Network.enable',{maxPostDataSize:0});
    state.mainFrame=(await command(tabId,'Page.getFrameTree')).frameTree.frame.id;
  } catch (e) { await release(tabId); throw e; }
  return state;
}
function httpUrl(input) {
  if (typeof input !== 'string' || input.length>8192) throw Error('Expected an HTTP(S) URL.');
  const url = new URL(input);
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password) throw Error('Expected an HTTP(S) URL without credentials.');
  return url.href;
}
async function currentFrame(tabId,loader) {
  const deadline = Date.now()+15000;
  while (Date.now()<deadline) {
    const {frameTree:{frame}} = await command(tabId,'Page.getFrameTree');
    if (frame.unreachableUrl) throw Error('Chrome could not load the page.');
    if (frame.url && frame.url!==':' && frame.url!=='about:blank' && (!loader || frame.loaderId===loader)) {
      httpUrl(frame.url);
      return frame;
    }
    await wait(60);
  }
  throw Error('Timed out waiting for the page to commit. Inspect the tab, then retry.');
}

function unpack(reply) {
  if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description?.split('\n')[0] || reply.exceptionDetails.text);
  return reply.result.value;
}
// One isolated world per document: the overlay and mutation observer live in it,
// and page scripts cannot see or tamper with it.
async function world(tabId,state) {
  if (state.world) return state.world;
  const documentVersion=state.committed;
  const {frameTree:{frame}} = await command(tabId,'Page.getFrameTree');
  const {executionContextId} = await command(tabId,'Page.createIsolatedWorld',{frameId:frame.id,worldName:'Ewer Browser'});
  if (state.committed===documentVersion) state.world=executionContextId;
  return executionContextId;
}
async function evaluate(tabId,state,fn,...args) {
  const expression = '('+fn.toString()+')('+args.map(arg=>JSON.stringify(arg)).join(',')+')';
  for (let attempt=0; ; attempt++) {
    const contextId=await world(tabId,state);
    let reply;
    try { reply=await command(tabId,'Runtime.evaluate',{contextId,expression,returnByValue:true,awaitPromise:true}); }
    catch (e) {
      // The document was replaced since the world was created.
      if (attempt<3 && /context/i.test(e.message)) {
        if (state.world===contextId) state.world=null;
        await wait(50);
        continue;
      }
      throw e;
    }
    return unpack(reply);
  }
}
async function ready(tabId,state) {
  const deadline = Date.now()+10000;
  while (Date.now()<deadline) {
    try { if (await evaluate(tabId,state,()=>document.readyState!=='loading')) return; }
    catch (e) { if (state.signal?.aborted) throw e; }
    await wait(60);
  }
  throw Error('Page is still loading. Take another snapshot.');
}

// Wait until the page stops changing: navigation committed and parsed, no new
// fetch/XHR in flight, and no DOM mutation for a short quiet period.
async function settle(tabId,state,since) {
  const hardStop=Date.now()+12000;
  let quietStop=Date.now()+2500, seen=state.committed;
  await wait(40);
  while (Date.now()<hardStop) {
    if (state.signal?.aborted) throw Error('Browser control stopped.');
    // A navigation that has not committed within 8s is reported rather than awaited.
    if (state.pending && Date.now()-state.pending>8000) state.pending=false;
    if (state.pending) { await wait(50); continue; }
    if (state.committed!==seen) { seen=state.committed; quietStop=Date.now()+2500; }
    let page;
    try { page=await evaluate(tabId,state,()=>({ready:document.readyState!=='loading',age:globalThis.__ewerMutations?performance.now()-globalThis.__ewerMutations.last:-1})); }
    catch { await wait(60); continue; }
    if (page.age<0) await evaluate(tabId,state,mutationAge).catch(()=>{});
    const busy=[...state.inflight.values()].some(started=>started>=since && Date.now()-started<5000);
    if (page.ready && page.age>=180 && !busy && !state.pending) return;
    if (page.ready && Date.now()>quietStop) return;
    await wait(60);
  }
}

const INTERACTIVE = new Set(['button','link','textbox','searchbox','combobox','checkbox','radio','switch','slider',
  'spinbutton','tab','menuitem','menuitemcheckbox','menuitemradio','option','listbox','treeitem','MenuListOption',
  'DisclosureTriangle','ColorWell','Date','DateTime','InputTime','PopUpButton','ToggleButton']);
const LANDMARK = new Set(['main','navigation','banner','contentinfo','complementary','form','search','dialog',
  'alertdialog','alert','tablist','menu','menubar','tree','grid','toolbar']);
const NAMED_ONLY = new Set(['region','group','table','article','figure','image','img','radiogroup','list','status']);
const SHOWN_PROPS = ['checked','pressed','expanded','selected','disabled','required','invalid','focused','level'];
const clean = (s,max) => { s=String(s??'').replace(/\s+/g,' ').trim(); return s.length>max ? s.slice(0,max-1)+'…' : s; };

// Containers whose text reads as prose: their links are inlined as [name](uid).
const PROSE = new Set(['paragraph','blockquote','definition','caption','Abbr','emphasis','strong','superscript','subscript','mark','code','time']);
function hasInteractiveChild(node,byId,depth=0) {
  if (depth>6) return true;
  return (node.childIds||[]).some(id=>{ const c=byId.get(id); return c && (INTERACTIVE.has(c.role?.value) || hasInteractiveChild(c,byId,depth+1)); });
}

// Depth-first over childIds gives document order; nameless generic wrappers are flattened.
function outline(nodes,state) {
  const byId=new Map(nodes.map(n=>[n.nodeId,n]));
  const root=nodes.find(n=>!n.parentId) || nodes[0];
  const lines=[];
  let run=null;
  const emit=(line)=>{ run=null; lines.push(line); return lines.length-1; };
  const register=(node,name,role)=>{
    const uid='e'+node.backendDOMNodeId;
    state.nodes.add(uid);
    state.names.set(uid,name||role);
    return uid;
  };
  const append=(depth,parent,piece,kind,id)=>{
    if (run && run.depth===depth && run.parent===parent && run.s.length<900) {
      run.s+=(/^[,.;:!?)\]]/.test(piece)?'':' ')+piece;
      if (kind==='mixed') run.kind='mixed';
    } else lines.push(run={depth,parent,kind,s:piece,id});
  };
  // inside: an ancestor is already an interactive or clickable line.
  const visit=(node,depth,parent,context,prose,inside) => {
    if (!node) return;
    let role=node.role?.value || '';
    let name=clean(node.name?.value,160);
    const props=Object.fromEntries((node.properties||[]).map(p=>[p.name,p.value?.value]));
    let interactive=INTERACTIVE.has(role) || (props.focusable && name && !['RootWebArea','WebArea','paragraph','Iframe','IframePresentational'].includes(role));
    const structural=role==='heading' || LANDMARK.has(role) || (NAMED_ONLY.has(role) && name) || role==='Iframe';
    // Plain divs with cursor:pointer are controls in web apps, even when AX ignores them.
    const pointer=interactive || structural || inside ? undefined : state.page.pointers.get(node.backendDOMNodeId);
    // A nameless one tells the agent nothing it could act on, so it stays out.
    if (pointer!==undefined && (name || pointer)) { role='clickable'; name=name||pointer; interactive=true; }
    else if (node.ignored) {
      for (const id of node.childIds||[]) visit(byId.get(id),depth,parent,context,prose,inside);
      return;
    }
    if (role==='InlineTextBox' || role==='LineBreak') return;
    if (role==='StaticText') {
      if (name && !context.includes(name.toLowerCase())) append(depth,parent,name,'text',node.backendDOMNodeId);
      return;
    }
    const inRun=run && run.depth===depth && run.parent===parent;
    if (role==='link' && name && node.backendDOMNodeId && (prose || inRun) && !hasInteractiveChild(node,byId)) {
      append(depth,parent,'['+name+']('+register(node,name,role)+')','mixed',node.backendDOMNodeId);
      return;
    }
    if (!interactive && !structural) {
      const flows=prose || PROSE.has(role);
      for (const id of node.childIds||[]) visit(byId.get(id),depth,parent,context,flows,inside);
      if (role==='paragraph' || role==='listitem' || role==='row') run=null;
      return;
    }
    const shown=SHOWN_PROPS.filter(p=>props[p]!==undefined && props[p]!==false && props[p]!=='false').map(p=>p==='level'?'h'+props[p]:props[p]===true||props[p]==='true'?p:p+'='+props[p]);
    const value=node.value?.value;
    if (value!=null && value!=='' && String(value)!==name) shown.push('value='+JSON.stringify(clean(value,200)));
    let s=(role==='Iframe'?'iframe (contents not readable)':role)+(name?' '+JSON.stringify(name):'')+(shown.length?' '+shown.join(' '):'');
    if (interactive && node.backendDOMNodeId) s='['+register(node,name,role)+'] '+s;
    const index=emit({depth,parent,kind:interactive?'act':'struct',s,id:node.backendDOMNodeId});
    for (const id of node.childIds||[]) visit(byId.get(id),depth+1,index,(name+' '+(value??'')).toLowerCase(),false,inside||interactive);
    run=null;
  };
  for (const id of root?.childIds||[]) visit(byId.get(id),0,-1,clean(root?.name?.value,160).toLowerCase(),false,false);
  return lines;
}

async function pageInfo(tabId,state) {
  return evaluate(tabId,state,()=>{
    if (!globalThis.__ewerMutations) {
      const watch=globalThis.__ewerMutations={last:performance.now()};
      new MutationObserver(records=>{
        const ours=n=>n.matches?.('[data-ewer-browser-cursor], [data-ewer-browser-control]');
        if (records.some(r=>!(ours(r.target) || r.type==='childList' && [...r.addedNodes,...r.removedNodes].every(ours)))) watch.last=performance.now();
      }).observe(document,{subtree:true,childList:true,attributes:true,characterData:true});
    }
    // The document observer does not see inside shadow roots, so watch the open ones too,
    // including any attached since the last look.
    const shadows=globalThis.__ewerShadows||={seen:new WeakSet(),
      observer:new MutationObserver(()=>{ globalThis.__ewerMutations.last=performance.now(); })};
    const visit=root=>{
      for (const element of root.querySelectorAll('*')) {
        const shadow=element.shadowRoot;
        if (!shadow) continue;
        if (!shadows.seen.has(shadow)) {
          shadows.seen.add(shadow);
          shadows.observer.observe(shadow,{subtree:true,childList:true,attributes:true,characterData:true});
          globalThis.__ewerMutations.last=performance.now();
        }
        visit(shadow);
      }
    };
    visit(document);
    return {url:location.href,title:document.title,y:Math.round(scrollY),vh:innerHeight,
      height:Math.round(document.documentElement.scrollHeight),stamp:globalThis.__ewerMutations.last};
  });
}
function render(lines,keep) {
  const out=[];
  let skipped=false;
  lines.forEach((line,i)=>{
    if (keep && !keep.has(i)) { skipped=true; return; }
    if (skipped) { out.push('  '.repeat(line.depth)+'…'); skipped=false; }
    out.push('  '.repeat(line.depth)+line.s);
  });
  if (skipped) out.push('…');
  return out;
}
const cost=line=>line.s.length+line.depth*2+1;
// When the outline is over budget, keep everything near the viewport, then interactive
// elements and landmarks by distance, then text, always with their ancestors.
async function fitBudget(tabId,state,lines,info) {
  for (const line of lines) if (line.kind==='text' && line.s.length>160) line.s=line.s.slice(0,159)+'…';
  if (lines.reduce((n,l)=>n+cost(l),0)<=BUDGET) return null;
  const {top}=state.page;
  let y=0;
  const from=info.y-info.vh*.5, to=info.y+info.vh*1.5, center=info.y+info.vh/2;
  const ranked=lines.map((line,i)=>{
    if (top.has(line.id)) y=top.get(line.id);
    const near=y>=from && y<=to;
    return {i,rank:near?0:line.kind==='text'?2:1,distance:Math.abs(y-center)};
  }).sort((a,b)=>a.rank-b.rank || a.distance-b.distance);
  const keep=new Set();
  let used=0;
  for (const {i} of ranked) {
    const chain=[];
    for (let j=i; j>=0 && !keep.has(j); j=lines[j].parent) chain.push(j);
    // Each kept run after a gap also pays for one "…" marker.
    const price=chain.reduce((n,j)=>n+cost(lines[j]),0)+chain.length*2;
    if (used+price>BUDGET) { if (used>BUDGET*.97) break; continue; }
    used+=price;
    for (const j of chain) keep.add(j);
  }
  return keep;
}
// One DOM snapshot per outline build: element tops for fitBudget, and pointer roots
// (cursor:pointer under a parent without it) mapped to a label for outline.
async function pageLayout(tabId) {
  const {documents:[doc],strings}=await command(tabId,'DOMSnapshot.captureSnapshot',{computedStyles:['cursor','background-color']});
  const {nodes,layout}=doc, str=i=>i>=0?strings[i]:'';
  const top=new Map(), box=new Map();
  layout.nodeIndex.forEach((node,i)=>{
    const b=layout.bounds[i];
    if (b[3]>0 || b[2]>0) top.set(nodes.backendNodeId[node],b[1]);
    box.set(node,i);
  });
  const pointer=node=>box.has(node) && str(layout.styles[box.get(node)][0])==='pointer';
  // Nodes come in document order, so a parent's owning root is known before its children.
  const owner=[], text=new Map();
  nodes.parentIndex.forEach((parent,node)=>{
    if (nodes.nodeType[node]===1 && pointer(node) && !pointer(parent)) { owner[node]=node; text.set(node,''); }
    else owner[node]=owner[parent];
    if (nodes.nodeType[node]===3 && text.has(owner[node]) && box.has(node)) text.set(owner[node],text.get(owner[node])+' '+str(nodes.nodeValue[node]));
  });
  const pointers=new Map();
  for (const [node,content] of text) {
    const attrs=nodes.attributes[node], attr=n=>{ for (let i=0; i<attrs.length; i+=2) if (str(attrs[i])===n) return clean(str(attrs[i+1]),160); return ''; };
    const rgb=str(layout.styles[box.get(node)][1]).match(/^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/);
    const colour=rgb && +(rgb[4]??1)>0 ? '#'+rgb.slice(1,4).map(n=>(+n).toString(16).padStart(2,'0')).join('') : '';
    pointers.set(nodes.backendNodeId[node],['aria-label','title','data-tooltip','alt'].map(attr).find(Boolean) || clean(content,160) || colour);
  }
  return {top,pointers};
}
// Small pages are always read afresh. A slow outline is reused while no observed DOM has
// changed, which leaves only closed shadow roots on very large pages unnoticed.
async function outlineFor(tabId,state,info) {
  const cached=state.outline;
  if (cached && cached.world===state.world && cached.stamp===info.stamp) return cached.lines;
  const started=Date.now();
  const [{nodes},page]=await Promise.all([command(tabId,'Accessibility.getFullAXTree'),pageLayout(tabId)]);
  state.page=page;
  const lines=outline(nodes,state);
  state.outline=Date.now()-started>=SLOW_BUILD ? {world:state.world,stamp:info.stamp,lines} : null;
  return lines;
}
async function snapshot(tabId,state,find) {
  await ready(tabId,state);
  const info=await pageInfo(tabId,state);
  httpUrl(info.url);
  const lines=await outlineFor(tabId,state,info);
  const header=['Page: '+clean(info.title,200),'URL: '+info.url,
    'Viewport: '+info.y+'-'+(info.y+info.vh)+' of '+info.height+'px'];
  if (find) {
    const query=find.toLowerCase(), keep=new Set();
    let matches=0;
    lines.forEach((line,i)=>{
      if (matches>=60 || !line.s.toLowerCase().includes(query)) return;
      matches++;
      for (let j=i; j>=0 && !keep.has(j); j=lines[j].parent) keep.add(j);
    });
    return {header,lines:null,text:header.join('\n')+'\n'+(matches?matches+(matches>=60?'+':'')+' matches for '+JSON.stringify(find)+':\n'+render(lines,keep).join('\n'):'No element contains '+JSON.stringify(find)+'.')};
  }
  const keep=await fitBudget(tabId,state,lines,info);
  const rendered=render(lines,keep);
  const note=keep?['(Trimmed to the area around the viewport; … marks omitted lines. Scroll or use snapshot with find for the rest.)']:[];
  return {header:[...header,...note],url:info.url,lines:rendered,text:[...header,...note,...rendered].join('\n')};
}
// Report an action's effect: the whole outline on a new URL, otherwise only what changed.
async function report(tabId,state,headline,whole=false) {
  const snap=await snapshot(tabId,state);
  const previous=state.last;
  state.last={url:snap.url,lines:snap.lines};
  const lead=headline?headline+'\n':'';
  if (whole || !previous || previous.url!==snap.url) return message(lead+snap.text);
  const counts=new Map();
  for (const line of previous.lines) counts.set(line,(counts.get(line)||0)+1);
  const added=[];
  snap.lines.forEach((line,i)=>{
    const n=counts.get(line);
    if (n) counts.set(line,n-1); else if (!line.trimStart().startsWith('…')) added.push(i);
  });
  const removed=[...counts.values()].reduce((a,b)=>a+b,0);
  if (!added.length && !removed) return message(lead+snap.header.join('\n')+'\nNo change in the page outline.');
  if (added.length+removed > Math.max(12,snap.lines.length*.5)) return message(lead+snap.text);
  return message(lead+snap.header.join('\n')+'\nChanged: '+added.length+' lines added, '+removed+' removed. New or changed lines:\n'+added.map(i=>snap.lines[i]).join('\n'));
}

// Called on a node resolved in the isolated world. Check what would receive
// the pointer before dispatching a real click (including shadow controls).
function visiblePoint() {
  const element=this.nodeType===Node.TEXT_NODE?this.parentElement:this;
  if (!element?.isConnected) throw Error('Element disappeared. Take another snapshot.');
  const list=element instanceof HTMLOptionElement && element.closest('select');
  if (list && !list.multiple && list.size<=1) throw Error('An option of a closed drop-down cannot be clicked. Call select_option with the uid of the drop-down and the option text.');
  const root=element.getRootNode();
  const labels=[...(element.labels||[])];
  const accepts=hit=>hit && (hit===element || element.contains(hit) || labels.some(l=>l===hit || l.contains(hit)));
  // Styled checkboxes often hide the input and show its <label>; aim at the label then.
  const visible=[element,...labels].find(e=>{ const r=e.getBoundingClientRect(); return r.width>=4 && r.height>=4; }) || element;
  const whole=visible.getBoundingClientRect();
  for (const rect of visible.getClientRects()) {
    const left=Math.max(0,rect.left), top=Math.max(0,rect.top);
    const right=Math.min(innerWidth,rect.right), bottom=Math.min(innerHeight,rect.bottom);
    if (right<=left || bottom<=top) continue;
    for (const [fx,fy] of [[.5,.5],[.2,.5],[.8,.5],[.5,.25],[.5,.75]]) {
      const x=left+(right-left)*fx, y=top+(bottom-top)*fy;
      const hit=root.elementFromPoint(x,y);
      if (accepts(hit)) {
        const link=hit.closest?.('a[href],area[href]');
        const target=link?.getAttribute('target') || document.querySelector('base[target]')?.target;
        const modifiers=link && target?.toLowerCase()==='_blank'?/Mac/.test(navigator.platform)?4:2:0;
        return {x,y,modifiers};
      }
    }
  }
  const hit=whole.width && whole.height ? root.elementFromPoint(whole.left+whole.width/2,whole.top+whole.height/2) : null;
  if (hit) throw Error('Element is covered by another element ('+(hit.getAttribute('aria-label')||hit.tagName.toLowerCase())+'). Close the overlay or take another snapshot.');
  throw Error('Element is hidden or outside the viewport. Take another snapshot.');
}
function centre() {
  (this.nodeType===Node.TEXT_NODE?this.parentElement:this)?.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
}
function prepareText(value) {
  const active=this.getRootNode().activeElement;
  if (this!==active) throw Error('Input did not receive focus.');
  if (this instanceof HTMLTextAreaElement || this instanceof HTMLInputElement) {
    if (this.disabled || this.readOnly) throw Error('Field is disabled or read-only.');
    if (this instanceof HTMLTextAreaElement || ['text','password','search','email','url','tel',''].includes(this.type)) {
      this.select();
      return {mode:'type',value:this instanceof HTMLTextAreaElement?value.replace(/\r\n?/g,'\n'):value};
    }
    if (['number','date','time','datetime-local','month','week','color','range'].includes(this.type)) return {mode:'set',value};
    throw Error('This input type cannot be filled as text. Use click for checkboxes, radios and buttons.');
  }
  if (!this.isContentEditable) throw Error('Element is not an editable text field.');
  const selection=window.getSelection(), range=document.createRange();
  range.selectNodeContents(this); selection.removeAllRanges(); selection.addRange(range);
  return {mode:'type',value:value.replace(/\r\n?/g,'\n')};
}
async function verifyText(value,submit) {
  if (!this.isConnected) throw Error('The field was replaced. Take another snapshot.');
  const active=this.getRootNode().activeElement;
  if (submit && this!==active) throw Error('The field lost focus. The form was not submitted.');
  let actual;
  if (this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement) actual=this.value;
  else {
    if (this.innerText===value) return;
    if (this!==active) throw Error('The editable field could not be verified after focus changed. Take another snapshot.');
    const selection=window.getSelection(), ranges=[];
    for (let i=0;i<selection.rangeCount;i++) ranges.push(selection.getRangeAt(i).cloneRange());
    const {anchorNode,anchorOffset,focusNode,focusOffset}=selection;
    const markup=this.innerHTML;
    let changed;
    const observed=new Promise(resolve=>{
      changed=resolve;
      document.addEventListener('selectionchange',changed,{once:true});
    });
    try {
      try {
        const range=document.createRange();
        range.selectNodeContents(this); selection.removeAllRanges(); selection.addRange(range);
        actual=selection.toString();
      } finally {
        selection.removeAllRanges();
        if (ranges.length===1) selection.setBaseAndExtent(anchorNode,anchorOffset,focusNode,focusOffset);
        else for (const range of ranges) selection.addRange(range);
      }
      await observed;
      await new Promise(resolve=>setTimeout(resolve,0));
      if (!this.isConnected || this.innerHTML!==markup) throw Error('The editable field changed during verification. Take another snapshot.');
      if (submit && this.getRootNode().activeElement!==this) throw Error('The field lost focus. The form was not submitted.');
    } finally {
      document.removeEventListener('selectionchange',changed);
    }
  }
  if (actual!==value) throw Error('The field did not retain the requested value. Take another snapshot.');
}
function setValue(value) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(this,value);
  if (this.value!==value) throw Error('The field rejected the requested value.');
  this.dispatchEvent(new Event('input',{bubbles:true}));
  this.dispatchEvent(new Event('change',{bubbles:true}));
}
function chooseOption(wanted) {
  const select=this instanceof HTMLSelectElement?this:this.closest?.('select');
  if (!select) throw Error('Element is not a native <select>. Click it, then click the option.');
  if (select.disabled) throw Error('The select is disabled.');
  const norm=s=>s.replace(/\s+/g,' ').trim().toLowerCase(), want=norm(wanted), options=[...select.options];
  const byValue=options.find(o=>o.value===wanted);
  const option=byValue || options.find(o=>norm(o.label)===want) || options.find(o=>norm(o.label).includes(want));
  if (!option) throw Error('No option matches. Options: '+options.slice(0,40).map(o=>o.label.trim()).join(' | '));
  if (option.disabled) throw Error('That option is disabled.');
  const expected={label:option.label.trim(),value:option.value,byValue:!!byValue};
  option.selected=true;
  select.dispatchEvent(new Event('input',{bubbles:true}));
  select.dispatchEvent(new Event('change',{bubbles:true}));
  return expected;
}
function verifyOption(expected) {
  const select=this instanceof HTMLSelectElement?this:this.closest?.('select');
  if (!this.isConnected || !select?.isConnected || ![...select.selectedOptions].some(option=>option.value===expected.value && (expected.byValue || option.label.trim()===expected.label))) {
    throw Error('The select did not retain the requested option. Take another snapshot.');
  }
}
const verbs={click:'Click',hover:'Hover',fill:'Enter',select_option:'Select',upload_file:'Upload file'};
async function typeVisibly(tabId,value) {
  if (value.length>300) return command(tabId,'Input.insertText',{text:value});
  const chars=[...value], steps=Math.min(chars.length,24), size=Math.ceil(chars.length/steps);
  for (let i=0; i<chars.length; i+=size) {
    await command(tabId,'Input.insertText',{text:chars.slice(i,i+size).join('')});
    if (i+size<chars.length) await wait(14);
  }
}
async function elementAction(tabId,state,name,args) {
  if (!state.nodes.has(args.uid)) throw Error('Unknown uid '+args.uid+' for the current page. Take a snapshot.');
  const backendNodeId=Number(args.uid.slice(1));
  const label=clean(state.names.get(args.uid),40);
  const contextId=await world(tabId,state);
  let object;
  try { ({object}=await command(tabId,'DOM.resolveNode',{backendNodeId,executionContextId:contextId})); }
  catch { throw Error('Element '+args.uid+' no longer exists. Take a snapshot.'); }
  const onNode=async (fn,...values)=>unpack(await command(tabId,'Runtime.callFunctionOn',{objectId:object.objectId,functionDeclaration:fn.toString(),
    arguments:values.map(value=>({value})),returnByValue:true,awaitPromise:true}));
  const since=Date.now();
  let detail='', expected;
  const documentVersion=state.committed;
  try {
    await command(tabId,'DOM.scrollIntoViewIfNeeded',{backendNodeId}).catch(()=>{});
    // A sticky header or footer can cover an element left at the edge of the viewport.
    let {x,y,modifiers:pointModifiers}=await onNode(visiblePoint).catch(async()=>{
      await onNode(centre);
      return onNode(visiblePoint);
    });
    const caption=verbs[name]+' “'+label+'”';
    for (let attempt=1; ; attempt++) {
      const duration=await evaluate(tabId,state,drawPointer,x,y,{pulse:name!=='hover',caption});
      await wait(duration);
      const checked=await onNode(visiblePoint);
      if (Math.abs(checked.x-x)<=2 && Math.abs(checked.y-y)<=2) { ({x,y,modifiers:pointModifiers}=checked); break; }
      if (attempt===3) throw Error('Target is still moving. Take another snapshot.');
      ({x,y,modifiers:pointModifiers}=checked);
    }
    const modifiers=name==='click'?pointModifiers:0;
    const mouse=(type,options={})=>command(tabId,'Input.dispatchMouseEvent',{type,x,y,modifiers,...options});
    await mouse('mouseMoved');
    if (name==='click' || name==='upload_file') {
      await mouse('mousePressed',{button:'left',buttons:1,clickCount:1});
      await mouse('mouseReleased',{button:'left',buttons:0,clickCount:1});
    } else if (name==='fill') {
      await command(tabId,'DOM.focus',{backendNodeId});
      expected=await onNode(prepareText,args.value);
      if (expected.mode==='set') await onNode(setValue,expected.value);
      else if (expected.value==='') await pressKey(tabId,'Backspace');
      else await typeVisibly(tabId,expected.value);
    } else if (name==='select_option') {
      expected=await onNode(chooseOption,args.value);
      detail=' "'+expected.label+'"';
    }
    await settle(tabId,state,since);
    if (name==='fill' || name==='select_option') {
      if (state.committed!==documentVersion) throw Error('The page changed before the requested value could be verified. Take another snapshot.');
      if (name==='select_option') await onNode(verifyOption,expected);
      else {
        await onNode(verifyText,expected.value,!!args.submit);
        if (args.submit) {
          const submitted=Date.now();
          await pressKey(tabId,'Enter');
          await settle(tabId,state,submitted);
        }
      }
    }
  } finally { await command(tabId,'Runtime.releaseObject',{objectId:object.objectId}).catch(()=>{}); }
  return report(tabId,state,name+' '+JSON.stringify(label)+' ('+args.uid+')'+detail+' done.');
}

// Pages open the picker from script after a click. Intercepting it keeps the native dialog
// away and names the input that asked for the file.
async function uploadFile(tabId,state,args) {
  let listen,timer;
  const chooser=new Promise((resolve,reject)=>{
    listen=({tabId:id},method,params)=>{ if (id===tabId && method==='Page.fileChooserOpened') resolve(params); };
    timer=setTimeout(()=>reject(Error('No file picker opened. Pass the uid of the button or file input that opens it.')),5000);
    chrome.debugger.onEvent.addListener(listen);
  });
  chooser.catch(()=>{});
  await command(tabId,'Page.setInterceptFileChooserDialog',{enabled:true});
  try {
    await elementAction(tabId,state,'upload_file',args);
    const {backendNodeId}=await chooser;
    if (backendNodeId===undefined) throw Error('The picker is not tied to a file input on this page.');
    const since=Date.now();
    await command(tabId,'DOM.setFileInputFiles',{files:[args.path],backendNodeId});
    await settle(tabId,state,since);
  } finally {
    clearTimeout(timer);
    chrome.debugger.onEvent.removeListener(listen);
    await command(tabId,'Page.setInterceptFileChooserDialog',{enabled:false}).catch(()=>{});
  }
  const file=args.path.split(/[\\/]/).pop();
  return report(tabId,state,'Attached '+JSON.stringify(file)+' through '+JSON.stringify(clean(state.names.get(args.uid)||'',40))+' ('+args.uid+').');
}

const specialKeys={
  Enter:13,Tab:9,Backspace:8,Escape:27,Delete:46,Insert:45,ArrowLeft:37,ArrowUp:38,
  ArrowRight:39,ArrowDown:40,Home:36,End:35,PageUp:33,PageDown:34,Space:32,
  F1:112,F2:113,F3:114,F4:115,F5:116,F6:117,F7:118,F8:119,F9:120,F10:121,F11:122,F12:123
};
const modifiers={Alt:1,Control:2,Ctrl:2,Meta:4,Shift:8};
const punctuation={' ':['Space',32],'/':['Slash',191],'?':['Slash',191,1],'.':['Period',190],'>':['Period',190,1],
  ',':['Comma',188],'<':['Comma',188,1],'-':['Minus',189],'_':['Minus',189,1],'=':['Equal',187],'+':['Equal',187,1],
  ';':['Semicolon',186],':':['Semicolon',186,1],"'":['Quote',222],'"':['Quote',222,1],'[':['BracketLeft',219],
  '{':['BracketLeft',219,1],']':['BracketRight',221],'}':['BracketRight',221,1],'\\':['Backslash',220],
  '|':['Backslash',220,1],'`':['Backquote',192],'~':['Backquote',192,1]};
async function pressKey(tabId,input) {
  if (typeof input!=='string' || input.length>40) throw Error('Invalid key.');
  const parts=input==='+'?['+']:input.endsWith('++')?[...input.slice(0,-2).split('+'),'+']:input.split('+'), key=parts.pop();
  if (parts.some(p=>!Object.hasOwn(modifiers,p))) throw Error('Unknown key modifier.');
  let mask=parts.reduce((sum,p)=>sum|modifiers[p],0);
  const alnum=/^[a-zA-Z0-9]$/.test(key);
  const symbol=Object.hasOwn(punctuation,key)?punctuation[key]:null;
  const named=Object.keys(specialKeys).find(k=>k.toLowerCase()===key.toLowerCase());
  if (!alnum && !symbol && !named) throw Error('Unsupported key '+key+'. Use fill to type text.');
  if (symbol?.[2]) mask|=8;
  const code=symbol?.[0] ?? (alnum ? (/\d/.test(key)?'Digit':'Key')+key.toUpperCase() : named);
  const keyValue=named==='Space'?' ':named || (alnum && (mask&8)?key.toUpperCase():key);
  const virtual=symbol?.[1] ?? (alnum?key.toUpperCase().charCodeAt(0):specialKeys[named]);
  const params={key:keyValue,code,windowsVirtualKeyCode:virtual,modifiers:mask};
  const text=named==='Enter'?'\r':keyValue.length===1?keyValue:'';
  await command(tabId,'Input.dispatchKeyEvent',{type:text && !(mask&7)?'keyDown':'rawKeyDown',...params,...(text && !(mask&7)?{text}:{})});
  await command(tabId,'Input.dispatchKeyEvent',{type:'keyUp',...params});
}
async function caption(tabId,state,text) {
  try {
    const {x,y}=await evaluate(tabId,state,cursorPosition);
    await evaluate(tabId,state,drawPointer,x,y,{caption:text});
  } catch { /* The overlay is cosmetic; never fail an action because of it. */ }
}
async function history(tabId,direction) {
  const {currentIndex,entries}=await command(tabId,'Page.getNavigationHistory');
  const entry=entries[currentIndex+(direction==='back'?-1:1)];
  // A tab the agent opened starts on a blank page that is not worth going back to.
  if (!entry || entry.url==='about:blank') throw Error('No page to go '+direction+' to.');
  httpUrl(entry.url);
  await command(tabId,'Page.navigateToHistoryEntry',{entryId:entry.id});
}

async function navigateTo(tabId,url) {
  const result=await command(tabId,'Page.navigate',{url:httpUrl(url)});
  if (result.isDownload) throw Error('Destination started a download.');
  if (result.errorText) throw Error(result.errorText);
  return result;
}

export async function closeTab(tabId,discarding,signal) {
  const state=await attach(tabId,signal).catch(e=>{ if (signal?.aborted) throw e; return null; });
  // Chrome's own pages refuse the debugger, and they have no input to protect.
  if (!state) { await chrome.tabs.remove(tabId); return 'Tab closed'; }
  Object.assign(state,{notes:[],running:true,discarding,kept:false});
  try {
    // Chrome does not settle remove() while the page is asking whether to stay.
    chrome.tabs.remove(tabId).catch(()=>{});
    const deadline=Date.now()+COMMAND_LIMIT;
    while (Date.now()<deadline) {
      if (!await chrome.tabs.get(tabId).catch(()=>null)) return 'Tab closed';
      if (state.kept) throw Error(['The tab stayed open.',...state.notes].join(' '));
      await wait(50);
    }
    await release(tabId);
    return 'The page is busy, so the tab has not closed yet.';
  } finally { Object.assign(state,{running:false,discarding:false}); }
}

export async function act(tabId,name,args,signal) {
  const state=await attach(tabId,signal);
  let refreshing;
  const refresh=async () => {
    const version=state.committed;
    if (refreshing===version || attached.get(tabId)!==state || state.signal?.aborted) return;
    refreshing=version;
    try {
      const contextId=await world(tabId,state);
      if (attached.get(tabId)===state && state.refreshIndicator===refresh && state.committed===version) {
        await command(tabId,'Runtime.evaluate',{contextId,expression:indicatorExpression(3500)});
      }
    } catch { /* Navigation can replace the context before the indicator is drawn. */ }
    finally { if (refreshing===version) refreshing=undefined; }
  };
  state.notes=[];
  state.running=true;
  if (state.dialog) {
    state.running=false;
    throw Error('A dialog is open on this page: '+JSON.stringify(clean(state.dialog.message,200))+'. Ask the user to close it, then try again.');
  }
  state.refreshIndicator=refresh;
  const heartbeat=setInterval(refresh,600);
  try {
    await refresh();
    const result=await runAction(tabId,state,name,args);
    const first=result.content?.[0];
    if (state.notes.length && first?.type==='text') {
      const [headline,...rest]=first.text.split('\n');
      first.text=[headline,...state.notes,...rest].join('\n');
    }
    return result;
  } catch (e) {
    if (state.notes.length) throw Error(e.message+'\n'+state.notes.join('\n'));
    throw e;
  } finally {
    state.running=false;
    clearInterval(heartbeat);
    state.refreshIndicator=null;
    if (attached.get(tabId)===state && state.world && !signal?.aborted) {
      // Leave short actions visible long enough to notice.
      command(tabId,'Runtime.evaluate',{contextId:state.world,expression:indicatorExpression(1200)}).catch(()=>{});
    }
  }
}

// Stays under the host's 45 s deadline.
const COLLECT_TIME = 36000;
async function collect(tabId,state,args) {
  const started=Date.now(), maxPages=args.max_pages||30;
  const all=[], visited=new Set();
  // Records of the open page by text. The largest number seen at once survives lists that
  // drop old rows, and keeps real duplicates.
  let skippedHere=0, skipped=0;
  let here=new Map(), lock=null, header=null, declared=null, pages=1, quiet=0, stop='', natural=false;
  const merge=found=>{
    lock??=found.lock; header??=found.header; declared??=found.declared;
    skippedHere=Math.max(skippedHere,found.skipped);
    const counts=new Map();
    for (const r of found.records) {
      const entry=counts.get(r.text)??{n:0,cells:r.cells};
      entry.n++; counts.set(r.text,entry);
    }
    let added=0;
    for (const [text,entry] of counts) {
      const before=here.get(text)?.n??0;
      if (entry.n>before) { added+=entry.n-before; here.set(text,entry); }
    }
    return added;
  };
  const flush=()=>{ skipped+=skippedHere; skippedHere=0; for (const [text,{n,cells}] of here) for (let i=0; i<n; i++) all.push({text,cells,page:pages}); here=new Map(); };
  await caption(tabId,state,'Collect items');
  await ready(tabId,state);
  const start=(await pageInfo(tabId,state)).url;
  while (true) {
    if (state.signal?.aborted) throw Error('Browser control stopped.');
    const found=await evaluate(tabId,state,harvest,lock);
    merge(found);
    if (!lock) throw Error('No list or table with repeated items on this page.');
    if (Date.now()-started>COLLECT_TIME) { stop='time limit reached'; break; }
    if (found.next) {
      if (visited.has(found.next)) { stop='the Next link leads to a page already read'; natural=true; break; }
      if (pages>=maxPages) { stop='max_pages reached'; break; }
      visited.add(found.next);
      flush();
      const since=Date.now();
      const result=await navigateTo(tabId,found.next);
      await currentFrame(tabId,result.loaderId);
      await settle(tabId,state,since);
      await ready(tabId,state);
      pages++;
      continue;
    }
    const since=Date.now();
    await evaluate(tabId,state,harvest,lock,found.more?'more':'scroll');
    await wait(500);
    await settle(tabId,state,since);
    const added=merge(await evaluate(tabId,state,harvest,lock));
    if (added) { quiet=0; continue; }
    if (++quiet>=(found.more?1:2)) {
      stop=found.more?'the Load more button added nothing':visited.size?'no further Next link':'scrolling added nothing';
      natural=true;
      break;
    }
  }
  flush();
  const set=lock.child+' inside '+lock.parent;
  // A second call must see the whole list again, so leave the tab where the list begins.
  if (visited.size) {
    const since=Date.now();
    const result=await navigateTo(tabId,start);
    await currentFrame(tabId,result.loaderId);
    await settle(tabId,state,since);
  }
  state.outline=null; state.last=null;
  return message('The tab is on the page where the list starts: '+start+'\n'+summarize({records:all,header,pages,stop,natural,declared,set,skipped},args));
}

async function runAction(tabId,state,name,args) {
  // Values typed into fields and focus changes do not mutate the DOM, so writes always re-read.
  if (!['snapshot','scroll','screenshot'].includes(name)) state.outline=null;
  if (name==='opened') {
    const since=Date.now();
    const result=await navigateTo(tabId,args.url);
    await currentFrame(tabId,result.loaderId);
    await settle(tabId,state,since);
    // The page did open. Keep the tab so the agent can still look at it.
    return report(tabId,state,'').catch(e=>{ if (e.message!==TOO_LARGE) throw e; return message(TOO_LARGE); });
  }
  await currentFrame(tabId);
  if (name==='navigate') {
    state.last=null;
    const since=Date.now();
    if (args.url==='back' || args.url==='forward') await history(tabId,args.url);
    else {
      const result=await navigateTo(tabId,args.url);
      await currentFrame(tabId,result.loaderId);
    }
    await settle(tabId,state,since);
    return report(tabId,state,'Navigated.');
  }
  if (name==='snapshot') {
    await caption(tabId,state,'Read page');
    const snap=await snapshot(tabId,state,args.find);
    if (!args.find) state.last={url:snap.url,lines:snap.lines};
    return message(snap.text);
  }
  if (['click','hover','fill','select_option'].includes(name)) return elementAction(tabId,state,name,args);
  if (name==='upload_file') return uploadFile(tabId,state,args);
  if (name==='press_key') {
    await caption(tabId,state,'Key '+args.key);
    const since=Date.now();
    await pressKey(tabId,args.key);
    await settle(tabId,state,since);
    return report(tabId,state,'Pressed '+args.key+'.');
  }
  if (name==='scroll') {
    const since=Date.now();
    if (args.uid) {
      if (!state.nodes.has(args.uid)) throw Error('Unknown uid '+args.uid+' for the current page. Take a snapshot.');
      await command(tabId,'DOM.scrollIntoViewIfNeeded',{backendNodeId:Number(args.uid.slice(1))});
      await caption(tabId,state,'Scroll to “'+clean(state.names.get(args.uid),40)+'”');
    } else {
      if (!Number.isInteger(args.pixels) || Math.abs(args.pixels)>5000) throw Error('Invalid scroll distance.');
      const {x,y}=await evaluate(tabId,state,()=>({x:Math.floor(innerWidth*.52),y:Math.floor(innerHeight*.54)}));
      const duration=await evaluate(tabId,state,drawPointer,x,y,{caption:args.pixels>0?'Scroll down':'Scroll up'});
      await wait(duration);
      await evaluate(tabId,state,pixels=>window.scrollBy({top:pixels,behavior:'instant'}),args.pixels);
    }
    // Smooth scrolling animates; wait for the position to stop moving.
    let last=-1;
    for (let i=0; i<20; i++) {
      await wait(60);
      const now=await evaluate(tabId,state,()=>scrollY);
      if (now===last) break;
      last=now;
    }
    await settle(tabId,state,since);
    return report(tabId,state,'Scrolled.',true);
  }
  if (name==='collect') return collect(tabId,state,args);
  if (name==='screenshot') {
    const {data}=await command(tabId,'Page.captureScreenshot',{format:'jpeg',quality:80,captureBeyondViewport:false});
    if (data.length>7*1024*1024) throw Error('Screenshot exceeds the transport limit.');
    return {content:[{type:'image',mimeType:'image/jpeg',data}]};
  }
  throw Error('Unknown tab action.');
}
