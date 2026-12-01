// ===== call 1 =====
return { file: penpot.currentFile?.name, pages: penpotUtils.getPages(), current: penpot.currentPage?.name, structure: penpotUtils.shapeStructure(penpot.root, 2), colors: penpot.library.local.colors.map(c=>c.name), components: penpot.library.local.components.map(c=>c.name) };

// ===== call 2 =====
return { file: penpot.currentFile?.name, pages: penpotUtils.getPages(), current: penpot.currentPage?.name, structure: penpotUtils.shapeStructure(penpot.root, 2), colors: penpot.library.local.colors.map(c=>c.name), components: penpot.library.local.components.map(c=>c.name) };

// ===== call 3 =====
return { file: penpot.currentFile?.name, pages: penpotUtils.getPages(), current: penpot.currentPage?.name, structure: penpotUtils.shapeStructure(penpot.root, 2), colors: penpot.library.local.colors.map(c=>c.name), components: penpot.library.local.components.map(c=>c.name) };

// ===== call 4 =====
return { file: penpot.currentFile?.name, pages: penpotUtils.getPages(), current: penpot.currentPage?.name, structure: penpotUtils.shapeStructure(penpot.root, 2), colors: penpot.library.local.colors.map(c=>c.name), components: penpot.library.local.components.map(c=>c.name) };

// ===== call 5 =====
const pages = penpotUtils.getPages();
return { file: penpot.currentFile?.name, current: penpot.currentPage?.name,
  pages: pages.map(p => { const pg = penpotUtils.getPageById(p.id); return { name: p.name, boards: (pg.root.children||[]).map(c => ({name: c.name, type: c.type, w: Math.round(c.width), h: Math.round(c.height), x: Math.round(c.x), y: Math.round(c.y)})) }; }),
  colors: penpot.library.local.colors.map(c=>c.name+' '+c.color), components: penpot.library.local.components.map(c=>c.name), typographies: penpot.library.local.typographies.map(t=>t.name) };

// ===== call 6 =====
const pages = penpotUtils.getPages();
return { file: penpot.currentFile?.name, current: penpot.currentPage?.name,
  pages: pages.map(p => { const pg = penpotUtils.getPageById(p.id); return { name: p.name, boards: (pg.root.children||[]).map(c => ({name: c.name, type: c.type, w: Math.round(c.width), h: Math.round(c.height), x: Math.round(c.x), y: Math.round(c.y)})) }; }),
  colors: penpot.library.local.colors.map(c=>c.name+' '+c.color), components: penpot.library.local.components.map(c=>c.name), typographies: penpot.library.local.typographies.map(t=>t.name) };

// ===== call 7 =====
const b = penpot.root.children.find(c => c.name === 'Lượt coding và kiểm tra tab'); return {id: b.id};

// ===== call 8 =====
const out = {};
for (const n of ['Geist','Geist Mono','IBM Plex Mono','Inter']) { const f = penpot.fonts.findByName(n); out[n] = f ? {id: f.fontId, name: f.name, weights: f.variants.map(v=>v.fontWeight+(v.fontStyle==='italic'?'i':''))} : null; }
return out;

// ===== call 9 =====
const out = {};
for (const n of ['Geist','Geist Mono','IBM Plex Mono','Inter']) { const f = penpot.fonts.findByName(n); out[n] = f ? {id: f.fontId, name: f.name, weights: f.variants.map(v=>v.fontWeight+(v.fontStyle==='italic'?'i':''))} : null; }
return out;

// ===== call 10 =====
const page = penpot.createPage(); page.name = 'Ewer · Mono Gloss v2';
await penpot.openPage(page);
storage.pageId = page.id;
const svg = penpot.createShapeFromSvg('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 20 20"><rect width="20" height="20" fill="none" opacity="0"/><path d="M5 10h10M10 5v10" fill="none" stroke="#FF0000" stroke-width="1.5"/></svg>');
const info = penpotUtils.shapeStructure(svg, 3);
const r = {info, w: svg.width, h: svg.height, kids: svg.children.map(c=>({n:c.name,t:c.type,x:c.x-svg.x,y:c.y-svg.y,w:c.width,h:c.height, fills:c.fills, strokes:c.strokes}))};
svg.remove();
return r;

// ===== call 11 =====
storage.C = {
  bg:'#060607', s1:'#0E0E10', s2:'#161619', s3:'#222226', white:'#FFFFFF', black:'#08080A',
  t1:'#F6F6F7', t2:'#ABABB2', t3:'#7E7E86'
};
const C = storage.C;
storage.solid = (c, o=1) => [{fillColor:c, fillOpacity:o}];
storage.grad = (dir, stops) => {
  const d = {v:[0.5,0,0.5,1], h:[0,0.5,1,0.5], d:[0,0,1,1]}[dir];
  return [{fillColorGradient:{type:'linear', startX:d[0], startY:d[1], endX:d[2], endY:d[3], width:1,
    stops: stops.map(([color,offset,opacity=1])=>({color,offset,opacity}))}}];
};
storage.line = (o=0.1, w=1, c='#FFFFFF') => [{strokeColor:c, strokeOpacity:o, strokeWidth:w, strokeStyle:'solid', strokeAlignment:'inner'}];
storage.G = {
  gloss: () => storage.grad('v', [['#FFFFFF',0],['#E9E9ED',0.48],['#D3D3D9',0.52],['#C4C4CB',1]]),
  card: () => storage.grad('d', [['#232327',0],['#131315',0.45],['#0C0C0E',1]]),
  raised: () => storage.grad('v', [['#212125',0],['#141416',1]]),
  app: () => storage.grad('v', [['#101012',0],['#060607',0.35],['#050506',1]]),
  edge: (peak=0.55, at=0.5) => storage.grad('h', [['#FFFFFF',0,0],['#FFFFFF',at,peak],['#FFFFFF',1,0]]),
  sweep: (peak) => storage.grad('h', [['#FFFFFF',0,0],['#FFFFFF',0.5,peak],['#FFFFFF',1,0]])
};
storage.shadow = (y, blur, o, c='#000000', style='drop-shadow') => ({style, offsetX:0, offsetY:y, blur, spread:0, color:{color:c, opacity:o}, hidden:false});

// auto-layout container
storage.box = (parent, o={}) => {
  const b = penpot.createBoard(); b.name = o.name || 'group';
  b.resize(o.w ?? 40, o.h ?? 40);
  b.fills = o.fill || [];
  if (o.r != null) b.borderRadius = o.r;
  if (o.stroke) b.strokes = o.stroke;
  if (o.shadows) b.shadows = o.shadows;
  if (parent) parent.appendChild(b); else { b.x = o.x ?? 0; b.y = o.y ?? 0; }
  const f = b.addFlexLayout();
  f.dir = o.dir || 'row';
  f.rowGap = o.gap ?? 0; f.columnGap = o.gap ?? 0;
  const p = o.p ?? 0; const [t,r,btm,l] = Array.isArray(p) ? (p.length===2 ? [p[0],p[1],p[0],p[1]] : p) : [p,p,p,p];
  f.topPadding=t; f.rightPadding=r; f.bottomPadding=btm; f.leftPadding=l;
  f.alignItems = o.align || 'start'; f.justifyContent = o.justify || 'start';
  const sw = o.sw || (o.w != null ? 'fix' : 'auto'), sh = o.sh || (o.h != null ? 'fix' : 'auto');
  f.horizontalSizing = sw; f.verticalSizing = sh;
  if (parent && b.layoutChild) { b.layoutChild.horizontalSizing = sw; b.layoutChild.verticalSizing = sh; }
  return b;
};
storage.text = (parent, chars, o={}) => {
  const t = penpot.createText(chars);
  const font = o.mono ? penpot.fonts.findByName('Geist Mono') : penpot.fonts.findByName('Geist');
  const w = String(o.weight || 400);
  font.applyToText(t, font.variants.find(v=>v.fontWeight===w && v.fontStyle!=='italic'));
  t.fontSize = String(o.size || 13);
  t.lineHeight = String(o.lh || 1.4);
  if (o.ls != null) t.letterSpacing = String(o.ls);
  t.fills = o.fill || storage.solid(o.color || C.t1, o.op ?? 1);
  if (o.upper) t.textTransform = 'uppercase';
  t.name = o.name || chars.slice(0,32);
  if (o.w) { t.resize(o.w, Math.ceil((o.size||13)*(o.lh||1.4))*(o.lines||1)); t.growType = 'auto-height'; }
  else t.growType = 'auto-width';
  if (o.align) t.align = o.align;
  parent.appendChild(t);
  if (t.layoutChild) { if (o.fillW) t.layoutChild.horizontalSizing = 'fill'; }
  return t;
};
storage.ICONS = {
  prompt:'M4 6l4 4-4 4M10.5 14H16', plus:'M10 4v12M4 10h12', compose:'M9 4H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-4M14.5 3.5l2 2L10 12l-2.5.5.5-2.5z',
  folder:'M2.5 5.5h5l1.5 2h8.5v8h-15z', down:'M5 8l5 5 5-5', right:'M8 5l5 5-5 5', up:'M10 16V4M5 9l5-5 5 5', stop:'M6.5 6.5h7v7h-7z',
  globe:'M10 3a7 7 0 1 0 0 14a7 7 0 1 0 0-14M3 10h14M10 3c-4.5 4-4.5 10 0 14M10 3c4.5 4 4.5 10 0 14', check:'M4.5 10.5l3.5 3.5 7.5-8',
  x:'M5.5 5.5l9 9M14.5 5.5l-9 9', shield:'M10 3l6 2.2v4.6c0 3.600-2.500 6-6 7.200c-3.500-1.200-6-3.600-6-7.200V5.2z', alert:'M10 3.5l7.5 13h-15zM10 8v4M10 14.3v.2',
  chat:'M4 4.500h12v9H9l-4 3v-3H4z', power:'M10 3v6M6.2 5.5a6 6 0 1 0 7.6 0', minus:'M5 10h10', unplug:'M7 3v4M13 3v4M5 7h10v2a5 5 0 0 1-10 0zM10 14v3',
  refresh:'M15.500 8A6 6 0 1 0 16 11M16 4v4h-4', spark:'M10 3l1.7 5.3L17 10l-5.3 1.7L10 17l-1.7-5.3L3 10l5.300-1.700z'
};
storage.icon = (parent, name, size=16, color=C.t1, sw=1.5, solid=false) => {
  const g = penpot.createShapeFromSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="${storage.ICONS[name]}" fill="${solid?color:'none'}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/></svg>`);
  g.name = 'icon/' + name; g.resize(size,size); parent.appendChild(g);
  return g;
};
storage.rect = (parent, w, h, o={}) => {
  const r = penpot.createRectangle(); r.resize(w,h); r.name = o.name || 'shape'; r.fills = o.fill || [];
  if (o.r != null) r.borderRadius = o.r; if (o.stroke) r.strokes = o.stroke; if (o.shadows) r.shadows = o.shadows;
  parent.appendChild(r); if (o.fillW && r.layoutChild) r.layoutChild.horizontalSizing='fill';
  return r;
};
storage.abs = (shape, x, y) => { shape.layoutChild.absolute = true; shape.x = shape.parent.x + x; shape.y = shape.parent.y + y; return shape; };
storage.dot = (parent, d, o={}) => storage.rect(parent, d, d, {...o, r:d/2, name:o.name||'dot'});
storage.spacer = (parent) => { const s = storage.box(parent, {name:'spacer', w:1, h:1, sw:'fill'}); return s; };

// components
storage.button = (parent, label, o={}) => {
  const kind = o.kind || 'primary';
  const h = o.h || 44;
  const style = {
    primary:{fill:storage.G.gloss(), fg:C.black, stroke:storage.line(0.9), shadows:[storage.shadow(6,18,0.16,'#FFFFFF')]},
    secondary:{fill:storage.G.raised(), fg:C.t1, stroke:storage.line(0.16)},
    ghost:{fill:[], fg:C.t2, stroke:storage.line(0.14)},
    disabled:{fill:storage.solid(C.s2), fg:C.t3, stroke:storage.line(0.08)}
  }[kind];
  const b = storage.box(parent, {name:'button/'+kind, h, w:o.w, sw:o.sw, gap:8, p:[0,o.px??14], r:o.r ?? 12, align:'center', justify:'center', fill:style.fill, stroke:style.stroke, shadows:style.shadows});
  if (o.icon) storage.icon(b, o.icon, 16, style.fg);
  if (label) storage.text(b, label, {size:o.size||13, weight:600, color:style.fg});
  return b;
};
// light band laid over a clipped surface
storage.sweepBand = (target, x, w, peak) => {
  const r = storage.rect(target, w, target.height || 44, {name:'light-sweep', fill:storage.G.sweep(peak)});
  r.layoutChild.absolute = true; r.x = target.x + x; r.y = target.y;
  return r;
};
return 'ok';

// ===== call 12 =====
const S = storage, C = S.C, G = S.G;
S.popup = (x, y, state) => {
  const P = S.box(null, {name:'Popup · '+state.name, x, y, w:360, sh:'auto', dir:'column', r:16, fill:G.app(), stroke:S.line(0.12)});
  // header
  const head = S.box(P, {name:'header', sw:'fill', h:64, p:[0,16], gap:12, align:'center'});
  S.logo(head, 36);
  const tt = S.box(head, {name:'title', sw:'fill', sh:'auto', dir:'column', gap:0});
  S.text(tt, 'Ewer Browser', {size:16, weight:600, ls:-0.3, lh:1.3});
  S.text(tt, 'Profile Chrome này', {size:12, color:C.t3});
  S.pill(head, state.pill, state.dot);
  S.edge(P, state.busy ? 0.95 : 0.4, state.busy ? 0.72 : 0.5);
  const body = S.box(P, {name:'body', sw:'fill', sh:'auto', dir:'column', gap:12, p:16});
  const card = S.box(body, {name:'status-card', sw:'fill', sh:'auto', dir:'column', gap:6, p:16, r:16, fill:G.card(), stroke:S.line(state.on?0.28:0.12), shadows:[S.shadow(10,24,0.5)]});
  const row = S.box(card, {name:'status-title', sw:'fill', sh:'auto', gap:10, align:'center'});
  S.light(row, state.dot);
  S.text(row, state.title, {size:20, weight:600, ls:-0.5, lh:1.3});
  S.text(card, state.detail, {size:13, color:C.t2, w:294, lh:1.5});
  if (state.busy) {
    const track = S.box(card, {name:'progress', sw:'fill', h:2, r:1, fill:S.solid('#FFFFFF',0.1)});
    const bar = S.rect(track, 110, 2, {name:'progress-light', r:1, fill:G.sweep(1)}); S.abs(bar, 150, 0);
  }
  if (state.on) { const band = S.rect(card, 120, 92, {name:'light-sweep', fill:G.sweep(0.09)}); S.abs(band, 176, 0); }
  if (state.sessions) {
    const sec = S.box(body, {name:'sessions', sw:'fill', sh:'auto', dir:'column', gap:6});
    S.text(sec, 'Agent đang kết nối', {size:12, weight:500, color:C.t3});
    const list = S.box(sec, {name:'session-list', sw:'fill', sh:'auto', dir:'column', r:12, fill:S.solid(C.s1), stroke:S.line(0.1)});
    state.sessions.forEach(([mono,name,meta], i) => {
      if (i) S.rect(list, 326, 1, {name:'divider', fill:S.solid('#FFFFFF',0.08), fillW:true});
      const it = S.box(list, {name:'session', sw:'fill', h:52, p:[0,12], gap:10, align:'center'});
      const av = S.box(it, {name:'avatar', w:28, h:28, r:8, align:'center', justify:'center', fill:G.raised(), stroke:S.line(0.18)});
      S.text(av, mono, {size:11, weight:600, mono:true});
      const col = S.box(it, {name:'session-text', sw:'fill', sh:'auto', dir:'column'});
      S.text(col, name, {size:13, weight:600});
      S.text(col, meta, {size:12, color:C.t2});
    });
  }
  const actions = S.box(body, {name:'actions', sw:'fill', sh:'auto', dir:'column', gap:8, p:[4,0,0,0]});
  if (state.error) {
    const e = S.box(actions, {name:'chat-error', sw:'fill', sh:'auto', gap:10, p:12, r:12, fill:S.solid('#FFFFFF',0.06), stroke:S.line(0.7)});
    S.icon(e, 'alert', 16, C.t1);
    S.text(e, state.error, {size:12, w:270, lh:1.5});
  }
  state.buttons.forEach(([label, kind, icon]) => S.button(actions, label, {kind, icon, sw:'fill', h: kind==='primary'?44:40}));
  return P;
};
S.logo = (parent, size) => {
  const m = S.box(parent, {name:'logo', w:size, h:size, r:Math.round(size*0.28), align:'center', justify:'center', fill:G.gloss(), shadows:[S.shadow(4,14,0.22,'#FFFFFF')]});
  S.icon(m, 'prompt', Math.round(size*0.55), C.black, 2);
  return m;
};
S.light = (parent, kind) => {
  if (kind === 'on') return S.dot(parent, 10, {name:'light/on', fill:S.solid('#FFFFFF'), shadows:[S.shadow(0,10,0.9,'#FFFFFF')]});
  if (kind === 'busy') return S.dot(parent, 10, {name:'light/busy', fill:S.grad('h',[['#FFFFFF',0,0.2],['#FFFFFF',1,1]]), shadows:[S.shadow(0,8,0.5,'#FFFFFF')]});
  return S.dot(parent, 10, {name:'light/off', stroke:S.line(0.55, 1.5)});
};
S.pill = (parent, label, kind) => {
  const p = S.box(parent, {name:'status-pill', h:24, p:[0,10], gap:6, r:12, align:'center', fill:S.solid('#FFFFFF', kind==='on'?0.1:0.04), stroke:S.line(kind==='on'?0.3:0.14)});
  const d = S.light(p, kind); d.resize(6,6); d.borderRadius = 3;
  S.text(p, label, {size:11, weight:600, color: kind==='off'?C.t2:C.t1});
  return p;
};
S.edge = (parent, peak, at) => S.rect(parent, parent.width, 1, {name:'light-line', fill:G.edge(peak, at), fillW:true});

const states = [
  {name:'Đã kết nối', pill:'Online', dot:'on', on:true, title:'Đã kết nối', detail:'Agent có thể mở và thao tác trong nhóm tab riêng.',
    sessions:[['CC','Claude Code CLI','2 tab · Sẵn sàng'],['CX','Codex CLI','1 tab · Đọc trang']],
    buttons:[['Mở chat với agent','primary','chat'],['Ngắt kết nối','ghost','power']]},
  {name:'Chưa kết nối', pill:'Offline', dot:'off', title:'Chưa kết nối', detail:'Kết nối để agent dùng các tab mới trong profile Chrome này.',
    buttons:[['Kết nối profile này','primary','power'],['Mở chat với agent','secondary','chat']]},
  {name:'Đang kết nối', pill:'Đang nối', dot:'busy', busy:true, title:'Đang kết nối', detail:'Đang mở chương trình Ewer Browser trên máy…',
    buttons:[['Mở chat với agent','secondary','chat'],['Ngắt kết nối','ghost','power']]},
  {name:'Lỗi mở chat', pill:'Online', dot:'on', on:true, title:'Đã kết nối', detail:'Agent có thể mở và thao tác trong nhóm tab riêng.',
    error:'Chrome chưa nạp quyền side panel. Mở chrome://extensions và bấm Reload ở Ewer Browser.',
    buttons:[['Mở chat với agent','primary','chat'],['Ngắt kết nối','ghost','power']]}
];
const boards = states.map((s,i) => S.popup(i*420, 0, s));
await penpot.waitForLayoutUpdate();
return boards.map(b => ({id:b.id, name:b.name, w:b.width, h:b.height}));

// ===== call 13 =====
for (const b of penpot.root.children) {
  const card = penpotUtils.findShape(s=>s.name==='status-card', b);
  const band = penpotUtils.findShape(s=>s.name==='light-sweep', b);
  if (card && band) { band.resize(120, card.height); band.x = card.x+180; band.y = card.y; }
}
const S = storage, C = S.C, G = S.G;
// ---------- panel parts
S.iconButton = (parent, icon, o={}) => {
  const s = o.size || 36;
  const b = S.box(parent, {name:'icon-button/'+icon, w:s, h:s, r:o.r??10, align:'center', justify:'center', fill:o.fill||G.raised(), stroke:o.stroke||S.line(0.14), shadows:o.shadows});
  S.icon(b, icon, o.is||16, o.color||C.t1, o.sw||1.5, o.solid);
  return b;
};
S.chip = (parent, label, o={}) => {
  const c = S.box(parent, {name:'select/'+label, h:28, p:[0,8,0,10], gap:4, r:14, align:'center', fill:S.solid('#FFFFFF',0.05), stroke:S.line(0.14)});
  S.text(c, label, {size:12, weight:500, color:o.color||C.t1});
  S.icon(c, 'down', 12, C.t2);
  return c;
};
S.appbar = (P, o) => {
  const h = S.box(P, {name:'app-bar', sw:'fill', h:56, p:[0,12], gap:10, align:'center'});
  S.logo(h, 32);
  const t = S.box(h, {name:'title', sw:'fill', sh:'auto', dir:'column'});
  S.text(t, 'Ewer Chat', {size:15, weight:600, ls:-0.2, lh:1.3});
  const st = S.box(t, {name:'connection', sh:'auto', gap:6, align:'center'});
  const d = S.light(st, o.dot||'on'); d.resize(6,6); d.borderRadius=3;
  S.text(st, o.status||'Đã kết nối', {size:12, color:C.t2, fill: o.dot==='busy' ? G.sheenText() : undefined});
  S.iconButton(h, 'compose');
};
G.sheenText = () => S.grad('h', [['#77777F',0],['#FFFFFF',0.55],['#77777F',1]]);
S.workspace = (P, o) => {
  const w = S.box(P, {name:'workspace-bar', sw:'fill', sh:'auto', p:[0,12,12,12], gap:8, align:'center'});
  const t = S.box(w, {name:'workspace-toggle', sw:'fill', h:48, p:[0,12], gap:10, r:12, align:'center', fill:G.raised(), stroke:S.line(o.open?0.55:0.14, 1)});
  S.icon(t, o.lost?'alert':'folder', 18, C.t1);
  const col = S.box(t, {name:'workspace-text', sw:'fill', sh:'auto', dir:'column'});
  S.text(col, o.name||'Chưa chọn workspace', {size:13, weight:600});
  S.text(col, o.meta||'Chat chỉ dùng trình duyệt', {size:11, color:o.lost?C.t1:C.t2});
  S.icon(t, 'down', 14, C.t2);
  S.iconButton(w, 'plus', {size:48, r:12});
};
S.targetRow = (c, o) => {
  const r = S.box(c, {name:'target-tab', sw:'fill', h:32, p:[0,12], gap:8, align:'center'});
  S.icon(r, 'globe', 14, C.t2);
  S.text(r, 'Tab đích', {size:11, weight:500, color:C.t3});
  const u = S.box(r, {name:'url', sw:'fill', sh:'auto'});
  S.text(u, o.url||'github.com/trending', {size:11, mono:true, color:C.t1});
  if (o.status) S.text(r, o.status, {size:11, weight:600});
};
S.composer = (P, o={}) => {
  const wrap = S.box(P, {name:'composer-area', sw:'fill', sh:'auto', dir:'column', p:[4,12,12,12]});
  const c = S.box(wrap, {name:'composer', sw:'fill', sh:'auto', dir:'column', r:16, fill:G.card(), stroke:S.line(o.focus?0.6:0.16), shadows: o.focus?[S.shadow(0,16,0.12,'#FFFFFF')]:[S.shadow(8,24,0.45)]});
  S.targetRow(c, o);
  S.rect(c, c.width, 1, {name:'divider', fill:o.busy?G.edge(0.95,0.68):S.solid('#FFFFFF',0.08), fillW:true});
  const input = S.box(c, {name:'input', sw:'fill', h:44, p:[0,12], gap:2, align:'center'});
  if (o.typed) { S.text(input, o.typed, {size:14, mono:false}); S.rect(input, 1.5, 18, {name:'caret', fill:S.solid('#FFFFFF')}); }
  else S.text(input, o.placeholder||'Bạn muốn agent làm gì? Gõ / để xem lệnh', {size:13, color:C.t3});
  const bar = S.box(c, {name:'toolbar', sw:'fill', h:44, p:[0,8,8,8], gap:6, align:'center'});
  for (const label of (o.chips || ['Claude Code','Haiku','Mặc định'])) S.chip(bar, label, {color:o.disabled?C.t3:C.t1});
  S.spacer(bar);
  if (o.busy) S.iconButton(bar, 'stop', {size:32, r:16, solid:true, fill:S.solid('#FFFFFF',0.08), stroke:S.line(0.7)});
  else if (o.typed) S.iconButton(bar, 'up', {size:32, r:16, fill:G.gloss(), color:C.black, sw:2, stroke:S.line(0.9), shadows:[S.shadow(0,14,0.35,'#FFFFFF')]});
  else S.iconButton(bar, 'up', {size:32, r:16, fill:S.solid(C.s3), color:C.t3, stroke:S.line(0.08)});
};
S.log = (P, o={}) => S.box(P, {name:'log', sw:'fill', sh:'fill', dir:'column', gap:o.gap??12, p:[16,16,8,16], justify:o.justify||'start'});
S.user = (L, msg) => {
  const row = S.box(L, {name:'user-row', sw:'fill', sh:'auto', justify:'end'});
  const b = S.box(row, {name:'user-message', w:Math.min(280, row.width||280), sh:'auto', p:[10,14], r:14, fill:S.grad('v',[['#2C2C31',0],['#1D1D21',1]]), stroke:S.line(0.18)});
  b.borderRadiusBottomRight = 4;
  S.text(b, msg, {size:13, w:250, lh:1.5});
};
S.stepsHead = (L, label, o={}) => {
  const h = S.box(L, {name:o.running?'steps-head/running':'steps-head', h:36, p:[0,12,0,10], gap:8, r:10, align:'center', fill:o.running?G.card():S.solid('#FFFFFF',0.03), stroke:S.line(o.running?0.3:0.12)});
  S.icon(h, o.open?'down':'right', 14, C.t2);
  S.text(h, label, {size:13, weight:500, color:C.t2, fill:o.running?G.sheenText():undefined});
  if (o.extra) S.text(h, o.extra, {size:12, weight:o.strong?600:400, color:o.strong?C.t1:C.t3});
  return h;
};
S.stepList = (L, steps) => {
  const wrap = S.box(L, {name:'steps-list', sw:'fill', sh:'auto', p:[0,0,0,16], gap:12});
  const rail = S.rect(wrap, 1, 20, {name:'rail', fill:S.solid('#FFFFFF',0.16)}); rail.layoutChild.verticalSizing='fill';
  const col = S.box(wrap, {name:'items', sw:'fill', sh:'auto', dir:'column', gap:4});
  for (const [state, verb, target, result] of steps) {
    const r = S.box(col, {name:'step/'+state, sw:'fill', h:26, gap:8, align:'center'});
    if (state==='ok') S.icon(r, 'check', 14, C.t2, 1.8);
    else if (state==='error') { const m = S.box(r, {name:'error-mark', w:14, h:14, r:4, align:'center', justify:'center', fill:S.solid('#FFFFFF')}); S.icon(m, 'x', 10, C.black, 2.5); }
    else { const m = S.box(r, {name:'running-mark', w:14, h:14, align:'center', justify:'center'}); S.light(m, 'busy').resize(8,8); }
    S.text(r, verb, {size:12, weight:state==='error'?600:500, color:state==='ok'?C.t2:C.t1});
    S.text(r, target, {size:11, mono:true, color:C.t3});
    if (result) { const pre = S.box(col, {name:'result', sw:'fill', sh:'auto', p:[8,10], r:10, fill:S.solid('#000000'), stroke:S.line(state==='error'?0.45:0.12)}); S.text(pre, result, {size:11, mono:true, color:C.t2, w:280, lh:1.55}); }
  }
};
S.dialogShell = null;
S.panel = (x, y, name, o={}) => {
  const P = S.box(null, {name:'Panel · '+name, x, y, w:o.w||376, h:720, dir:'column', fill:G.app()});
  S.appbar(P, o.bar||{});
  S.workspace(P, o.ws||{});
  S.edge(P, o.bar?.dot==='busy'?0.95:0.38, o.bar?.dot==='busy'?0.68:0.5);
  return P;
};
return 'ok';

// ===== call 14 =====
const S = storage, C = S.C, G = S.G;
const Y = 560, X = i => i*420;
const boards = [];

// 1. empty / new chat
{ const P = S.panel(X(0), Y, '01 Chat mới', {ws:{}});
  const L = S.log(P, {justify:'center', gap:8});
  const hero = S.box(L, {name:'hero', sw:'fill', sh:'auto', dir:'column', gap:8, p:[0,0,12,0]});
  S.text(hero, 'Giao việc cho agent', {size:22, weight:600, ls:-0.6, lh:1.25, fill:G.sheenText()});
  S.text(hero, 'Nhờ agent làm việc trên trình duyệt. Bạn sẽ thấy từng thao tác ngay trên trang.', {size:13, color:C.t2, w:320, lh:1.55});
  ['Mở github.com/trending và tóm tắt 5 repo đứng đầu','Tìm crate “tokio” trên docs.rs và cho biết phiên bản mới nhất','Mở vi.wikipedia.org và đọc phần “Bài viết chọn lọc” hôm nay'].forEach((s,i) => {
    const c = S.box(L, {name:'suggestion', sw:'fill', sh:'auto', p:[12,14], gap:12, r:12, align:'center', fill:G.card(), stroke:S.line(i===0?0.4:0.12)});
    S.text(c, s, {size:13, w:280, lh:1.45});
    S.icon(c, 'right', 14, i===0?C.t1:C.t3);
    if (i===0) { const b = S.rect(c, 90, 62, {name:'light-sweep', fill:G.sweep(0.1)}); S.abs(b, 170, 0); }
  });
  S.composer(P, {}); boards.push(P); }

// 2. running
{ const P = S.panel(X(1), Y, '02 Đang chạy', {bar:{dot:'busy', status:'Agent đang làm việc…'}, ws:{name:'storefront', meta:'Toàn quyền CLI · Không hỏi duyệt'}});
  const L = S.log(P);
  S.user(L, 'Sửa nút đăng nhập, chạy test và kiểm tra trên tab đang mở.');
  S.stepsHead(L, 'Đọc trang localhost:3000/login', {open:true, running:true, extra:'· 3 bước'});
  S.stepList(L, [['ok','Sửa file','src/login.js'],['ok','Chạy lệnh','npm test','PASS  login.test.js\n4 tests passed'],['running','Đọc trang','localhost:3000/login']]);
  S.composer(P, {url:'localhost:3000/login', busy:true, chips:['Codex','gpt-5','Mặc định'], disabled:true}); boards.push(P); }

// 3. done with error
{ const P = S.panel(X(2), Y, '03 Kết quả và lỗi', {});
  const L = S.log(P, {gap:10});
  const a = S.box(L, {name:'assistant-message', sw:'fill', sh:'auto', dir:'column', gap:8});
  S.text(a, 'Phiên bản mới nhất của tokio trên docs.rs là 1.47.1, phát hành ngày 22/11/2026.', {size:13, w:344, lh:1.6});
  const code = S.box(a, {name:'code-block', sw:'fill', sh:'auto', p:[10,12], r:10, fill:S.solid('#000000'), stroke:S.line(0.14)});
  S.text(code, '[dependencies]\ntokio = "1.47.1"', {size:11, mono:true, w:318, lh:1.6});
  S.text(a, 'haiku · 8.4 giây · $0.0042', {size:11, color:C.t3});
  S.user(L, 'Mở github.com/trending và tóm tắt 5 repo đứng đầu');
  S.stepsHead(L, 'Đã thực hiện 3 bước', {open:true, extra:'· 1 lỗi', strong:true});
  S.stepList(L, [['ok','Mở trang','github.com/trending'],['error','Bấm','e88','Element e88 is no longer on the page. Take a new snapshot, then retry.'],['ok','Cuộn','xuống 900px']]);
  const n = S.box(L, {name:'notice', sw:'fill', sh:'auto', gap:10, align:'center'});
  const l1 = S.rect(n, 40, 1, {fill:G.edge(0.3,1)}); l1.layoutChild.horizontalSizing='fill';
  S.text(n, 'Đã dừng.', {size:11, color:C.t3});
  const l2 = S.rect(n, 40, 1, {fill:G.edge(0.3,0)}); l2.layoutChild.horizontalSizing='fill';
  S.composer(P, {typed:'Mở repo đầu tiên', focus:true}); boards.push(P); }

// 4. offline
{ const P = S.panel(X(3), Y, '04 Mất kết nối', {bar:{dot:'off', status:'Chưa kết nối'}});
  const L = S.log(P, {justify:'center', gap:12});
  const card = S.box(L, {name:'offline-card', sw:'fill', sh:'auto', dir:'column', gap:12, p:20, r:16, align:'center', fill:G.card(), stroke:S.line(0.2)});
  const ic = S.box(card, {name:'offline-icon', w:48, h:48, r:14, align:'center', justify:'center', fill:G.raised(), stroke:S.line(0.2)});
  S.icon(ic, 'unplug', 24, C.t1);
  S.text(card, 'Chưa kết nối', {size:18, weight:600, ls:-0.4});
  S.text(card, 'Profile này chưa kết nối với Ewer Browser.', {size:13, color:C.t2, w:290, align:'center'});
  S.button(card, 'Kết nối', {icon:'power', sw:'fill', h:40});
  S.composer(P, {disabled:true, url:'github.com/trending'}); boards.push(P); }

await penpot.waitForLayoutUpdate();
return boards.map(b => ({id:b.id, name:b.name, w:b.width, h:b.height}));

// ===== call 15 =====
return penpot.root.children.map(b => ({id:b.id, name:b.name, x:b.x, y:b.y, w:b.width, h:b.height}));

// ===== call 16 =====
storage.EN = {
 'Profile Chrome này':'This Chrome profile','Đang nối':'Connecting','Đã kết nối':'Connected','Chưa kết nối':'Not connected','Đang kết nối':'Connecting',
 'Agent có thể mở và thao tác trong nhóm tab riêng.':'Agents can open and control pages in their own tab group.',
 'Kết nối để agent dùng các tab mới trong profile Chrome này.':'Connect so agents can use new tabs in this Chrome profile.',
 'Đang mở chương trình Ewer Browser trên máy…':'Starting Ewer Browser on this computer…',
 'Agent đang kết nối':'Connected agents','2 tab · Sẵn sàng':'2 tabs · Ready','1 tab · Đọc trang':'1 tab · Reading page',
 'Mở chat với agent':'Open agent chat','Ngắt kết nối':'Disconnect','Kết nối profile này':'Connect this profile',
 'Chrome chưa nạp quyền side panel. Mở chrome://extensions và bấm Reload ở Ewer Browser.':'Chrome hasn’t loaded the side panel permission. Open chrome://extensions and click Reload on Ewer Browser.',
 'Agent đang làm việc…':'Agent is working…','Chưa chọn workspace':'No workspace selected','Chat chỉ dùng trình duyệt':'Browser-only chat',
 'Toàn quyền CLI · Không hỏi duyệt':'Full CLI access · No approval prompts','Tab đích':'Target tab',
 'Bạn muốn agent làm gì? Gõ / để xem lệnh':'Ask the agent… Type / for commands','Mặc định':'Default',
 'Giao việc cho agent':'Give your agent a task',
 'Nhờ agent làm việc trên trình duyệt. Bạn sẽ thấy từng thao tác ngay trên trang.':'Ask the agent to work in your browser. You’ll see every action right on the page.',
 'Mở github.com/trending và tóm tắt 5 repo đứng đầu':'Open github.com/trending and summarize the top 5 repos',
 'Tìm crate “tokio” trên docs.rs và cho biết phiên bản mới nhất':'Find the “tokio” crate on docs.rs and report its latest version',
 'Mở vi.wikipedia.org và đọc phần “Bài viết chọn lọc” hôm nay':'Open en.wikipedia.org and read today’s featured article',
 'Sửa nút đăng nhập, chạy test và kiểm tra trên tab đang mở.':'Fix the login button, run the tests, and check the open tab.',
 'Đọc trang localhost:3000/login':'Reading localhost:3000/login','· 3 bước':'· 3 steps','Sửa file':'Edit file','Chạy lệnh':'Run command','Đọc trang':'Read page',
 'Phiên bản mới nhất của tokio trên docs.rs là 1.47.1, phát hành ngày 22/11/2026.':'The latest version of tokio on docs.rs is 1.47.1, released on Nov 22, 2026.',
 'haiku · 8.4 giây · $0.0042':'haiku · 8.4 s · $0.0042','Đã thực hiện 3 bước':'Ran 3 steps','· 1 lỗi':'· 1 error','Mở trang':'Open page','Bấm':'Click','Cuộn':'Scroll','xuống 900px':'down 900px',
 'Đã dừng.':'Stopped.','Mở repo đầu tiên':'Open the first repo','Profile này chưa kết nối với Ewer Browser.':'This profile isn’t connected to Ewer Browser.','Kết nối':'Connect'
};
const names = {'Popup · Đã kết nối':'Popup · 01 Connected','Popup · Chưa kết nối':'Popup · 02 Disconnected','Popup · Đang kết nối':'Popup · 03 Connecting','Popup · Lỗi mở chat':'Popup · 04 Chat error',
 'Panel · 01 Chat mới':'Panel · 01 New chat','Panel · 02 Đang chạy':'Panel · 02 Running','Panel · 03 Kết quả và lỗi':'Panel · 03 Results and errors','Panel · 04 Mất kết nối':'Panel · 04 Offline'};
let n = 0;
for (const t of penpotUtils.findShapes(s=>s.type==='text', penpot.root)) {
  const v = storage.EN[t.characters];
  if (v) { t.characters = v; t.name = v.slice(0,32); n++; }
}
for (const s of penpotUtils.findShapes(s=>s.name.startsWith('select/'), penpot.root)) { const t = s.children.find(c=>c.type==='text'); if (t) s.name='select/'+t.characters; }
for (const b of penpot.root.children) if (names[b.name]) b.name = names[b.name];
const vi = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
return {translated:n, leftover: penpotUtils.findShapes(s=>s.type==='text' && vi.test(s.characters), penpot.root).map(t=>t.characters)};

// ===== call 17 =====
const S = storage;
// rewrite Vietnamese defaults inside stored helpers to English
for (const k of ['appbar','workspace','targetRow','composer','popup','panel']) {
  let src = S[k].toString();
  for (const [vi,en] of Object.entries({...S.EN, 'Đã kết nối':'Connected'})) src = src.split("'"+vi+"'").join("'"+en.replace(/'/g,"’")+"'");
  src = src.replace("||'Mặc định'","||'Default'").replace("'Claude Code','Haiku','Mặc định'","'Claude Code','Haiku','Default'");
  S[k] = (new Function('storage','penpot','penpotUtils','const S = storage, C = S.C, G = S.G; return (' + src + ');'))(storage, penpot, penpotUtils);
}
return ['appbar','workspace','targetRow','composer'].map(k=>S[k].toString().match(/'[^']*[À-ỹ][^']*'/g));

// ===== call 18 =====
await penpot.openPage(penpotUtils.getPageById(storage.pageId));
const pick = n => penpot.root.children.find(c=>c.name.startsWith(n));
const dump = (s, root, d=0) => ({n:s.name, x:Math.round(s.x-root.x), y:Math.round(s.y-root.y), w:Math.round(s.width), h:Math.round(s.height), sz: s.layoutChild ? s.layoutChild.horizontalSizing[0]+'/'+s.layoutChild.verticalSizing[0] : undefined, k: (s.children && d<5 && !s.name.startsWith('icon/')) ? s.children.map(c=>dump(c,root,d+1)) : undefined});
const a = pick('Panel · 02');
const log = a.children.find(c=>c.name==='log');
return {boards: penpot.root.children.map(b=>b.name), p2: a.children.map(c=>({n:c.name,y:Math.round(c.y-a.y),h:Math.round(c.height),w:Math.round(c.width)})), log: dump(log,a)};

// ===== call 19 =====
let fixed = {users:0, lists:0};
for (const b of penpot.root.children.filter(c=>c.name.startsWith('Panel'))) {
  for (const u of penpotUtils.findShapes(s=>s.name==='user-message', b)) {
    u.layoutChild.horizontalSizing = 'fix'; u.resize(280, u.height);
    u.flex.horizontalSizing = 'fix'; u.flex.verticalSizing = 'auto'; u.layoutChild.verticalSizing = 'auto'; fixed.users++;
  }
  for (const w of penpotUtils.findShapes(s=>s.name==='steps-list', b)) {
    const rail = w.children.find(c=>c.name==='rail'); if (rail) rail.remove();
    w.flex.leftPadding = 28; w.flex.columnGap = 0;
    w.flex.verticalSizing = 'auto'; w.layoutChild.verticalSizing = 'auto'; fixed.lists++;
  }
}
return fixed;

// ===== call 20 =====
const S = storage;
const addRail = w => {
  const items = w.children.find(c=>c.name==='items');
  let rail = w.children.find(c=>c.name==='rail');
  if (!rail) rail = S.rect(w, 1, 10, {name:'rail', fill:S.solid('#FFFFFF',0.16)});
  rail.resize(1, items.height); S.abs(rail, 16, 0);
};
for (const w of penpotUtils.findShapes(s=>s.name==='steps-list', penpot.root)) addRail(w);
S.stepsRail = addRail;
// app bar: history, skills, MCP, new chat
Object.assign(S.ICONS, {history:'M10 6.5V10l2.5 1.8M4 10a6 6 0 1 0 1.8-4.3M4 3.5v3h3', search:'M9 4a5 5 0 1 0 0 10a5 5 0 1 0 0-10M12.8 12.8L16.5 16.5', trash:'M4 6h12M8 6V4h4v2M6 6l.8 10h6.4L14 6', plug:'M7 3v4M13 3v4M5 7h10v2a5 5 0 0 1-10 0zM10 14v3', edit:'M13.5 3.8l2.7 2.7L7.5 15.200l-3.200.5.5-3.200z', back:'M12 5l-5 5 5 5'});
S.navButtons = (bar, active) => {
  const old = bar.children.find(c=>c.name.includes('compose')); if (old) old.remove();
  const nav = S.box(bar, {name:'nav', sh:'auto', gap:4, align:'center'});
  for (const [key, icon] of [['history','history'],['skills','spark'],['mcp','plug'],['new','compose']]) {
    const on = active === key;
    const btn = S.iconButton(nav, icon, {size:32, r:10, fill: on ? S.G.gloss() : S.G.raised(), color: on ? S.C.black : S.C.t1, stroke: S.line(on?0.9:0.14)});
    btn.name = 'nav-button · ' + key;
  }
};
for (const b of penpot.root.children.filter(c=>c.name.startsWith('Panel'))) S.navButtons(b.children.find(c=>c.name==='app-bar'));
return 'ok';

// ===== call 21 =====
let n=0; for (const d of penpotUtils.findShapes(s=>s.name.replace(/ /g,'')==='light/busy', penpot.root)) { d.shadows = []; n++; }
const orig = storage.light;
storage.light = (parent, kind) => { const d = orig(parent, kind); if (kind==='busy') d.shadows = []; return d; };
return n;

// ===== call 22 =====
await penpot.openPage(penpotUtils.getPageById(storage.pageId));
let n=0; for (const d of penpotUtils.findShapes(s=>s.name.replace(/ /g,'')==='light/busy', penpot.root)) { d.shadows = []; n++; }
const orig = storage.light0 || storage.light; storage.light0 = orig;
storage.light = (parent, kind) => { const d = orig(parent, kind); if (kind==='busy') d.shadows = []; return d; };
const S = storage, C = S.C, G = S.G;
S.user = (L, msg, w=280) => {
  const row = S.box(L, {name:'user-row', sw:'fill', sh:'auto', justify:'end'});
  const b = S.box(row, {name:'user-message', w, sh:'auto', p:[10,14], r:14, fill:S.grad('v',[['#2C2C31',0],['#1D1D21',1]]), stroke:S.line(0.18)});
  b.borderRadiusBottomRight = 4; S.text(b, msg, {size:13, w:w-30, lh:1.5}); return b;
};
Object.assign(S.ICONS, {folderOpen:'M2.5 15.5v-10h5l1.5 2h7v2.500M2.5 15.5l2.500-5.500h13l-2.500 5.500z', book:'M4 4.500h5a2 2 0 0 1 1 1.700a2 2 0 0 1 1-1.700h5v10.500h-5a2 2 0 0 0-1 1a2 2 0 0 0-1-1H4zM10 6.500v9', file:'M5 3h6l4 4v10H5zM11 3v4h4'});
S.toggle = (parent, on) => {
  const t = S.box(parent, {name:'switch/'+(on?'on':'off'), w:36, h:20, r:10, p:3, align:'center', justify:on?'end':'start', fill:on?G.gloss():S.solid(C.s3), stroke:S.line(on?0.9:0.16)});
  S.dot(t, 14, {name:'knob', fill:S.solid(on?C.black:'#8A8A92')}); return t;
};
S.segmented = (parent, items, active) => {
  const s = S.box(parent, {name:'segmented', sw:'fill', h:40, r:12, p:4, gap:4, fill:S.solid('#000000'), stroke:S.line(0.14)});
  items.forEach(([label,count], i) => {
    const on = i===active;
    const it = S.box(s, {name:'segment/'+label, w:154, h:32, r:9, gap:8, align:'center', justify:'center', fill:on?G.gloss():[]});
    S.text(it, label, {size:12, weight:600, color:on?C.black:C.t2});
    S.text(it, String(count), {size:11, mono:true, color:on?C.black:C.t3});
  });
  return s;
};
S.search = (parent, placeholder) => {
  const f = S.box(parent, {name:'search', sw:'fill', h:40, r:12, p:[0,12], gap:8, align:'center', fill:S.solid('#FFFFFF',0.04), stroke:S.line(0.14)});
  S.icon(f, 'search', 16, C.t2); S.text(f, placeholder, {size:13, color:C.t3}); return f;
};
S.source = (parent, path) => {
  const r = S.box(parent, {name:'source-path', sw:'fill', h:20, gap:6, align:'center'});
  S.icon(r, 'folderOpen', 14, C.t3); S.text(r, path, {size:11, mono:true, color:C.t2}); return r;
};
// panel behind + scrim + bottom sheet
S.sheet = (x, y, name, o) => {
  const base = penpot.root.children.find(c=>c.name==='Panel · 01 New chat');
  const P = base.clone(); P.name = 'Panel · '+name; penpot.root.appendChild(P); P.x = x; P.y = y;
  const scrim = S.rect(P, 376, 720, {name:'scrim', fill:S.solid('#000000',0.74)}); S.abs(scrim, 0, 0);
  const h = o.h || 640;
  const sh = S.box(P, {name:'sheet', w:376, h, dir:'column', fill:S.grad('v',[['#1B1B1F',0],['#0D0D0F',0.4],['#09090A',1]]), stroke:S.line(0.2), shadows:[S.shadow(-12,40,0.7)]});
  sh.borderRadiusTopLeft = 20; sh.borderRadiusTopRight = 20; sh.borderRadiusBottomLeft = 0; sh.borderRadiusBottomRight = 0;
  S.abs(sh, 0, 720-h);
  const grab = S.box(sh, {name:'grabber-row', sw:'fill', h:16, align:'center', justify:'center'});
  S.rect(grab, 36, 4, {name:'grabber', r:2, fill:S.solid('#FFFFFF',0.28)});
  const head = S.box(sh, {name:'sheet-header', sw:'fill', h:52, p:[0,16], gap:10, align:'center'});
  const t = S.box(head, {name:'sheet-title', sw:'fill', sh:'auto', dir:'column'});
  S.text(t, o.title, {size:17, weight:600, ls:-0.3, lh:1.3});
  S.text(t, o.sub, {size:12, color:C.t3});
  if (o.action) S.iconButton(head, o.action, {size:32});
  S.iconButton(head, 'x', {size:32});
  S.edge(sh, 0.5, 0.35);
  const body = S.box(sh, {name:'sheet-body', sw:'fill', sh:'fill', dir:'column', gap:o.gap??10, p:[12,16,16,16]});
  const nav = penpotUtils.findShape(s=>s.name.startsWith('nav'), P);
  return {P, sh, body};
};
return {n};

// ===== call 23 =====
await penpot.openPage(penpotUtils.getPageById(storage.pageId));
return {alive:true, hasStorage: !!storage.box, boards: penpot.root.children.map(b=>b.name)};

// ===== call 24 =====
const pg = penpotUtils.getPages().find(p=>p.name==='Ewer · Mono Gloss v2');
if (pg) await penpot.openPage(penpotUtils.getPageById(pg.id));
return {pg, hasStorage: !!storage.box, boards: penpot.root.children.map(b=>({n:b.name, id:b.id, x:b.x, y:b.y}))};

// ===== call 25 =====
const S = storage;
S.C = {bg:'#060607', s1:'#0E0E10', s2:'#161619', s3:'#222226', white:'#FFFFFF', black:'#08080A', t1:'#F6F6F7', t2:'#ABABB2', t3:'#7E7E86'};
const C = S.C;
S.solid = (c, o=1) => [{fillColor:c, fillOpacity:o}];
S.grad = (dir, stops) => { const d = {v:[0.5,0,0.5,1], h:[0,0.5,1,0.5], d:[0,0,1,1]}[dir];
  return [{fillColorGradient:{type:'linear', startX:d[0], startY:d[1], endX:d[2], endY:d[3], width:1, stops: stops.map(([color,offset,opacity=1])=>({color,offset,opacity}))}}]; };
S.line = (o=0.1, w=1, c='#FFFFFF') => [{strokeColor:c, strokeOpacity:o, strokeWidth:w, strokeStyle:'solid', strokeAlignment:'inner'}];
const G = S.G = {
  gloss: () => S.grad('v', [['#FFFFFF',0],['#E9E9ED',0.48],['#D3D3D9',0.52],['#C4C4CB',1]]),
  card: () => S.grad('d', [['#232327',0],['#131315',0.45],['#0C0C0E',1]]),
  raised: () => S.grad('v', [['#212125',0],['#141416',1]]),
  app: () => S.grad('v', [['#101012',0],['#060607',0.35],['#050506',1]]),
  sheet: () => S.grad('v', [['#1B1B1F',0],['#0D0D0F',0.4],['#09090A',1]]),
  edge: (peak=0.55, at=0.5) => S.grad('h', [['#FFFFFF',0,0],['#FFFFFF',at,peak],['#FFFFFF',1,0]]),
  sweep: (peak) => S.grad('h', [['#FFFFFF',0,0],['#FFFFFF',0.5,peak],['#FFFFFF',1,0]]),
  sheenText: () => S.grad('h', [['#77777F',0],['#FFFFFF',0.55],['#77777F',1]])
};
S.shadow = (y, blur, o, c='#000000') => ({style:'drop-shadow', offsetX:0, offsetY:y, blur, spread:0, color:{color:c, opacity:o}, hidden:false});
S.box = (parent, o={}) => {
  const b = penpot.createBoard(); b.name = o.name || 'group'; b.resize(o.w ?? 40, o.h ?? 40); b.fills = o.fill || [];
  if (o.r != null) b.borderRadius = o.r; if (o.stroke) b.strokes = o.stroke; if (o.shadows) b.shadows = o.shadows;
  if (parent) parent.appendChild(b); else { b.x = o.x ?? 0; b.y = o.y ?? 0; }
  const f = b.addFlexLayout(); f.dir = o.dir || 'row'; f.rowGap = o.gap ?? 0; f.columnGap = o.gap ?? 0;
  const p = o.p ?? 0; const [t,r,bt,l] = Array.isArray(p) ? (p.length===2 ? [p[0],p[1],p[0],p[1]] : p) : [p,p,p,p];
  f.topPadding=t; f.rightPadding=r; f.bottomPadding=bt; f.leftPadding=l; f.alignItems = o.align || 'start'; f.justifyContent = o.justify || 'start';
  const sw = o.sw || (o.w != null ? 'fix' : 'auto'), sh = o.sh || (o.h != null ? 'fix' : 'auto');
  f.horizontalSizing = sw; f.verticalSizing = sh;
  if (parent && b.layoutChild) { b.layoutChild.horizontalSizing = sw; b.layoutChild.verticalSizing = sh; }
  return b;
};
S.text = (parent, chars, o={}) => {
  const t = penpot.createText(chars); const font = penpot.fonts.findByName(o.mono?'Geist Mono':'Geist'); const w = String(o.weight || 400);
  font.applyToText(t, font.variants.find(v=>v.fontWeight===w && v.fontStyle!=='italic'));
  t.fontSize = String(o.size || 13); t.lineHeight = String(o.lh || 1.4); if (o.ls != null) t.letterSpacing = String(o.ls);
  t.fills = o.fill || S.solid(o.color || C.t1, o.op ?? 1); t.name = o.name || chars.slice(0,32);
  if (o.w) { t.resize(o.w, Math.ceil((o.size||13)*(o.lh||1.4))*(o.lines||1)); t.growType = 'auto-height'; } else t.growType = 'auto-width';
  if (o.align) t.align = o.align; parent.appendChild(t); if (t.layoutChild && o.fillW) t.layoutChild.horizontalSizing = 'fill'; return t;
};
S.ICONS = {
  prompt:'M4 6l4 4-4 4M10.5 14H16', plus:'M10 4v12M4 10h12', compose:'M9 4H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-4M14.5 3.5l2 2L10 12l-2.5.5.5-2.5z',
  folder:'M2.5 5.5h5l1.5 2h8.5v8h-15z', folderOpen:'M2.5 15.5v-10h5l1.5 2h7v2.5M2.5 15.5l2.5-5.5h13l-2.5 5.5z', down:'M5 8l5 5 5-5', right:'M8 5l5 5-5 5', up:'M10 16V4M5 9l5-5 5 5', stop:'M6.5 6.5h7v7h-7z',
  globe:'M10 3a7 7 0 1 0 0 14a7 7 0 1 0 0-14M3 10h14M10 3c-4.5 4-4.5 10 0 14M10 3c4.5 4 4.5 10 0 14', check:'M4.5 10.5l3.5 3.5 7.5-8', x:'M5.5 5.5l9 9M14.5 5.5l-9 9',
  shield:'M10 3l6 2.2v4.6c0 3.6-2.5 6-6 7.2c-3.5-1.2-6-3.6-6-7.2V5.2z', alert:'M10 3.5l7.5 13h-15zM10 8v4M10 14.3v.2', chat:'M4 4.5h12v9H9l-4 3v-3H4z', power:'M10 3v6M6.2 5.5a6 6 0 1 0 7.6 0', minus:'M5 10h10',
  unplug:'M7 3v4M13 3v4M5 7h10v2a5 5 0 0 1-10 0zM10 14v3', plug:'M7 3v4M13 3v4M5 7h10v2a5 5 0 0 1-10 0zM10 14v3', refresh:'M15.5 8A6 6 0 1 0 16 11M16 4v4h-4', spark:'M10 3l1.7 5.3L17 10l-5.3 1.7L10 17l-1.7-5.3L3 10l5.3-1.7z',
  history:'M10 6.5V10l2.5 1.8M4 10a6 6 0 1 0 1.8-4.3M4 3.5v3h3', search:'M9 4a5 5 0 1 0 0 10a5 5 0 1 0 0-10M12.8 12.8L16.5 16.5', trash:'M4 6h12M8 6V4h4v2M6 6l.8 10h6.4L14 6', file:'M5 3h6l4 4v10H5zM11 3v4h4', insert:'M5 14L14 5M7 5h7v7'
};
S.icon = (parent, name, size=16, color=C.t1, sw=1.5, solid=false) => {
  const g = penpot.createShapeFromSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="${S.ICONS[name]}" fill="${solid?color:'none'}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/></svg>`);
  g.name = 'icon-' + name; g.resize(size,size); parent.appendChild(g); return g;
};
S.rect = (parent, w, h, o={}) => { const r = penpot.createRectangle(); r.resize(w,h); r.name = o.name || 'shape'; r.fills = o.fill || [];
  if (o.r != null) r.borderRadius = o.r; if (o.stroke) r.strokes = o.stroke; if (o.shadows) r.shadows = o.shadows; parent.appendChild(r); if (o.fillW && r.layoutChild) r.layoutChild.horizontalSizing='fill'; return r; };
S.abs = (s, x, y) => { s.layoutChild.absolute = true; s.x = s.parent.x + x; s.y = s.parent.y + y; return s; };
S.dot = (parent, d, o={}) => S.rect(parent, d, d, {...o, r:d/2, name:o.name||'dot'});
S.spacer = parent => S.box(parent, {name:'spacer', w:1, h:1, sw:'fill'});
S.edge = (parent, peak, at) => S.rect(parent, parent.width, 1, {name:'light-line', fill:G.edge(peak, at), fillW:true});
S.light = (parent, kind) => {
  if (kind === 'on') return S.dot(parent, 10, {name:'light-on', fill:S.solid('#FFFFFF'), shadows:[S.shadow(0,10,0.9,'#FFFFFF')]});
  if (kind === 'busy') return S.dot(parent, 10, {name:'light-busy', fill:S.grad('h',[['#FFFFFF',0,0.2],['#FFFFFF',1,1]])});
  return S.dot(parent, 10, {name:'light-off', stroke:S.line(0.55, 1.5)});
};
S.logo = (parent, size) => { const m = S.box(parent, {name:'logo', w:size, h:size, r:Math.round(size*0.28), align:'center', justify:'center', fill:G.gloss(), shadows:[S.shadow(4,14,0.22,'#FFFFFF')]}); S.icon(m, 'prompt', Math.round(size*0.55), C.black, 2); return m; };
S.button = (parent, label, o={}) => {
  const kind = o.kind || 'primary';
  const st = {primary:{fill:G.gloss(), fg:C.black, stroke:S.line(0.9), shadows:[S.shadow(6,18,0.16,'#FFFFFF')]}, secondary:{fill:G.raised(), fg:C.t1, stroke:S.line(0.16)}, ghost:{fill:[], fg:C.t2, stroke:S.line(0.14)}, disabled:{fill:S.solid(C.s2), fg:C.t3, stroke:S.line(0.08)}}[kind];
  const b = S.box(parent, {name:'button-'+kind, h:o.h||44, w:o.w, sw:o.sw, gap:8, p:[0,o.px??14], r:o.r ?? 12, align:'center', justify:'center', fill:st.fill, stroke:st.stroke, shadows:st.shadows});
  if (o.icon) S.icon(b, o.icon, 16, st.fg); if (label) S.text(b, label, {size:o.size||13, weight:600, color:st.fg}); return b;
};
S.iconButton = (parent, icon, o={}) => { const s = o.size || 36; const b = S.box(parent, {name:'icon-button-'+icon, w:s, h:s, r:o.r??10, align:'center', justify:'center', fill:o.fill||G.raised(), stroke:o.stroke||S.line(0.14), shadows:o.shadows}); S.icon(b, icon, o.is||16, o.color||C.t1, o.sw||1.5, o.solid); return b; };
S.chip = (parent, label, o={}) => { const c = S.box(parent, {name:'select-'+label, h:28, p:[0,8,0,10], gap:4, r:14, align:'center', fill:S.solid('#FFFFFF',0.05), stroke:S.line(0.14)}); S.text(c, label, {size:12, weight:500, color:o.color||C.t1}); S.icon(c, 'down', 12, C.t2); return c; };
S.toggle = (parent, on) => { const t = S.box(parent, {name:'switch-'+(on?'on':'off'), w:36, h:20, r:10, p:3, align:'center', justify:on?'end':'start', fill:on?G.gloss():S.solid(C.s3), stroke:S.line(on?0.9:0.16)}); S.dot(t, 14, {name:'knob', fill:S.solid(on?C.black:'#8A8A92')}); return t; };
S.segmented = (parent, items, active, segW=162) => { const s = S.box(parent, {name:'segmented', sw:'fill', h:40, r:12, p:4, gap:4, fill:S.solid('#000000'), stroke:S.line(0.14)});
  items.forEach(([label,count], i) => { const on = i===active; const it = S.box(s, {name:'segment-'+label, w:segW, h:32, r:9, gap:8, align:'center', justify:'center', fill:on?G.gloss():[]}); S.text(it, label, {size:12, weight:600, color:on?C.black:C.t2}); S.text(it, String(count), {size:11, mono:true, color:on?C.black:C.t3}); }); return s; };
S.search = (parent, placeholder) => { const f = S.box(parent, {name:'search', sw:'fill', h:40, r:12, p:[0,12], gap:8, align:'center', fill:S.solid('#FFFFFF',0.04), stroke:S.line(0.14)}); S.icon(f, 'search', 16, C.t2); S.text(f, placeholder, {size:13, color:C.t3}); return f; };
S.source = (parent, path) => { const r = S.box(parent, {name:'source-path', sw:'fill', h:20, gap:6, align:'center'}); S.icon(r, 'folderOpen', 14, C.t3); S.text(r, path, {size:11, mono:true, color:C.t2}); return r; };
// panel behind + scrim + bottom sheet
S.sheet = (x, y, name, o) => {
  const base = penpot.root.children.find(c=>c.name==='Panel · 01 New chat');
  const P = base.clone(); P.name = 'Panel · '+name; penpot.root.appendChild(P); P.x = x; P.y = y;
  const scrim = S.rect(P, 376, 720, {name:'scrim', fill:S.solid('#000000',0.74)}); S.abs(scrim, 0, 0);
  const h = o.h || 648;
  const sh = S.box(P, {name:'sheet', w:376, h, dir:'column', fill:G.sheet(), stroke:S.line(0.2), shadows:[S.shadow(-12,40,0.7)]});
  sh.borderRadiusTopLeft = 20; sh.borderRadiusTopRight = 20; sh.borderRadiusBottomRight = 0; sh.borderRadiusBottomLeft = 0;
  S.abs(sh, 0, 720-h);
  const grab = S.box(sh, {name:'grabber-row', sw:'fill', h:16, align:'center', justify:'center'}); S.rect(grab, 36, 4, {name:'grabber', r:2, fill:S.solid('#FFFFFF',0.28)});
  const head = S.box(sh, {name:'sheet-header', sw:'fill', h:52, p:[0,16], gap:8, align:'center'});
  const t = S.box(head, {name:'sheet-title', sw:'fill', sh:'auto', dir:'column'});
  S.text(t, o.title, {size:17, weight:600, ls:-0.3, lh:1.3}); S.text(t, o.sub, {size:12, color:C.t3});
  if (o.action) S.iconButton(head, o.action, {size:32});
  S.iconButton(head, 'x', {size:32});
  S.edge(sh, 0.5, 0.35);
  const body = S.box(sh, {name:'sheet-body', sw:'fill', sh:'fill', dir:'column', gap:o.gap??10, p:[12,16,16,16]});
  return {P, sh, body};
};
S.footNote = (body, textValue) => S.text(body, textValue, {size:11, color:C.t3, w:344, lh:1.5});
return 'ready';

// ===== call 26 =====
const S = storage, C = S.C, G = S.G;
const {P, body} = S.sheet(0, 1360, '05 History', {title:'History', sub:'Saved in this Chrome profile', gap:8});
S.search(body, 'Search chats');
const group = label => { const g = S.box(body, {name:'group-label', sw:'fill', sh:'auto', p:[8,0,0,0]}); S.text(g, label, {size:11, weight:600, color:C.t3}); };
const item = (title, meta, o={}) => {
  const r = S.box(body, {name:o.current?'chat-item-current':'chat-item', sw:'fill', h:60, p:[0,10,0,12], gap:10, r:12, align:'center', fill:o.current?G.card():S.solid('#FFFFFF',0.03), stroke:S.line(o.current?0.45:0.1)});
  S.icon(r, o.ws?'folder':'globe', 16, o.current?C.t1:C.t2);
  const col = S.box(r, {name:'chat-text', sw:'fill', sh:'auto', dir:'column', gap:2});
  S.text(col, title, {size:13, weight:600});
  S.text(col, meta, {size:11, color:C.t2});
  if (o.current) { const tag = S.box(r, {name:'tag-current', h:20, p:[0,8], r:10, align:'center', fill:G.gloss()}); S.text(tag, 'Current', {size:11, weight:600, color:C.black}); }
  if (o.hover) S.iconButton(r, 'trash', {size:32});
};
group('Today');
item('Fix the login button', 'Codex · storefront · 10:42', {ws:true, current:true});
item('Latest tokio version', 'Claude Code · Browser · 09:15', {hover:true});
group('Yesterday');
item('Summarize GitHub trending', 'Claude Code · Browser · 18:30');
item('Refactor checkout form', 'Claude Code · storefront · 11:04', {ws:true});
group('Earlier');
item('Wikipedia featured article', 'Codex · Browser · Nov 27');
S.spacer(body).layoutChild.verticalSizing = 'fill';
S.footNote(body, 'Opening a chat restores its agent, model and workspace.');
return {id:P.id};

// ===== call 27 =====
const S = storage, C = S.C, G = S.G;
storage.skillsSheet = (x, y, name, tab, path, list) => {
  const {P, body} = S.sheet(x, y, name, {title:'Skills', sub:'For Claude Code · read from this computer', action:'refresh'});
  S.segmented(body, [['Workspace',3],['Global',5]], tab);
  S.source(body, path);
  S.search(body, 'Search skills');
  list.forEach(([n, d], i) => {
    const r = S.box(body, {name:'skill-item', sw:'fill', sh:'auto', p:[10,10,10,12], gap:10, r:12, align:'center', fill:i===0?G.card():S.solid('#FFFFFF',0.03), stroke:S.line(i===0?0.4:0.1)});
    const col = S.box(r, {name:'skill-text', sw:'fill', sh:'auto', dir:'column', gap:2});
    S.text(col, '/'+n, {size:12, mono:true, weight:600});
    S.text(col, d, {size:12, color:C.t2, w:270, lh:1.45});
    S.iconButton(r, 'insert', {size:32, fill:i===0?G.gloss():undefined, color:i===0?C.black:C.t1});
  });
  S.spacer(body).layoutChild.verticalSizing = 'fill';
  S.footNote(body, 'Insert adds the command to your message. Edit skills in their folders, then rescan.');
  return P.id;
};
const a = storage.skillsSheet(420, 1360, '06 Skills · Workspace', 0, 'storefront\\.claude\\skills', [
  ['run-checks','Run lint and unit tests, then report the failures.'],
  ['deploy-preview','Build the current branch and publish a preview.'],
  ['fix-a11y','Find and fix accessibility issues on a page.']]);
const b = storage.skillsSheet(840, 1360, '07 Skills · Global', 1, '~\\.claude\\skills', [
  ['code-review','Review the current diff for correctness bugs.'],
  ['brainstorming','Explore intent and design before building.'],
  ['systematic-debugging','Find the root cause before proposing a fix.'],
  ['release-notes','Draft release notes from recent commits.'],
  ['write-docs','Write or update project documentation.']]);
return {a,b};

// ===== call 28 =====
const S = storage, C = S.C, G = S.G;
storage.mcpSheet = (x, y, name, tab, path, servers) => {
  const {P, body} = S.sheet(x, y, name, {title:'MCP servers', sub:'For Claude Code · read from this computer', action:'refresh'});
  S.segmented(body, [['Workspace',2],['Global',3]], tab);
  S.source(body, path);
  servers.forEach(s => {
    const on = s.state==='on', err = s.state==='error';
    const card = S.box(body, {name:'server-'+s.name, sw:'fill', sh:'auto', dir:'column', gap:10, p:12, r:12, fill:on?G.card():S.solid('#FFFFFF',0.03), stroke:S.line(err?0.7:on?0.32:0.1)});
    const row = S.box(card, {name:'server-row', sw:'fill', sh:'auto', gap:10, align:'center'});
    const ic = S.box(row, {name:'server-icon', w:32, h:32, r:9, align:'center', justify:'center', fill:err?S.solid('#FFFFFF'):G.raised(), stroke:S.line(0.16)});
    S.icon(ic, err?'alert':'plug', 16, err?C.black:C.t1);
    const col = S.box(row, {name:'server-text', sw:'fill', sh:'auto', dir:'column'});
    S.text(col, s.name, {size:13, weight:600});
    S.text(col, s.cmd, {size:11, mono:true, color:C.t3});
    S.toggle(row, on || err);
    const st = S.box(card, {name:'server-status', sw:'fill', sh:'auto', gap:8, align:'center'});
    const d = S.light(st, on?'on':'off'); d.resize(6,6); d.borderRadius = 3;
    S.text(st, s.status, {size:11, weight:err?600:500, color:s.state==='off'?C.t3:C.t2});
    if (on || err) { S.spacer(st); S.text(st, err?'Retry':'View tools', {size:11, weight:600}); }
    if (s.tools) { const tl = S.box(card, {name:'tool-list', sw:'fill', sh:'auto', p:[8,10], r:10, fill:S.solid('#000000'), stroke:S.line(0.12)}); S.text(tl, s.tools, {size:11, mono:true, color:C.t2, w:290, lh:1.6}); }
    if (s.error) { const er = S.box(card, {name:'server-error', sw:'fill', sh:'auto', p:[8,10], r:10, fill:S.solid('#000000'), stroke:S.line(0.4)}); S.text(er, s.error, {size:11, mono:true, color:C.t1, w:290, lh:1.6}); }
  });
  S.spacer(body).layoutChild.verticalSizing = 'fill';
  S.footNote(body, 'Ewer Browser tools are always on. Switches apply to your next message. Edit servers in their config file, then rescan.');
  return P.id;
};
const a = storage.mcpSheet(1260, 1360, '08 MCP · Workspace', 0, 'storefront\\.mcp.json', [
  {name:'postgres', cmd:'stdio · npx server-postgres', state:'on', status:'Connected · 4 tools', tools:'query\nlist_tables\ndescribe_table\nexplain'},
  {name:'storybook', cmd:'http · localhost:6006/mcp', state:'off', status:'Off'}]);
const b = storage.mcpSheet(1680, 1360, '09 MCP · Global', 1, '~\\.claude.json', [
  {name:'github', cmd:'http · api.githubcopilot.com', state:'on', status:'Connected · 26 tools'},
  {name:'figma', cmd:'stdio · figma-mcp', state:'error', status:'Failed to start', error:'spawn figma-mcp ENOENT'},
  {name:'sentry', cmd:'http · mcp.sentry.dev', state:'off', status:'Off'}]);
return {a,b};

// ===== call 29 =====
return {hasStorage: !!storage.mcpSheet, boards: penpot.root.children.map(b=>({n:b.name, id:b.id}))};

// ===== call 30 =====
const pg = penpotUtils.getPages().find(p=>p.name==='Ewer · Mono Gloss v2');
await penpot.openPage(penpotUtils.getPageById(pg.id));
return {hasStorage: !!storage.mcpSheet, boards: penpot.root.children.map(b=>({n:b.name, id:b.id, x:b.x, y:b.y, kids:b.children.length}))};

// ===== call 31 =====
const setup = function (S, penpot, penpotUtils) {
S.C = {black:'#08080A', s3:'#222226', t1:'#F6F6F7', t2:'#ABABB2', t3:'#7E7E86'};
const C = S.C;
S.solid = (c, o=1) => [{fillColor:c, fillOpacity:o}];
S.grad = (dir, stops) => { const d = {v:[0.5,0,0.5,1], h:[0,0.5,1,0.5], d:[0,0,1,1]}[dir];
  return [{fillColorGradient:{type:'linear', startX:d[0], startY:d[1], endX:d[2], endY:d[3], width:1, stops: stops.map(([color,offset,opacity=1])=>({color,offset,opacity}))}}]; };
S.line = (o=0.1, w=1, c='#FFFFFF') => [{strokeColor:c, strokeOpacity:o, strokeWidth:w, strokeStyle:'solid', strokeAlignment:'inner'}];
const G = S.G = {
  gloss: () => S.grad('v', [['#FFFFFF',0],['#E9E9ED',0.48],['#D3D3D9',0.52],['#C4C4CB',1]]),
  card: () => S.grad('d', [['#232327',0],['#131315',0.45],['#0C0C0E',1]]),
  raised: () => S.grad('v', [['#212125',0],['#141416',1]]),
  app: () => S.grad('v', [['#101012',0],['#060607',0.35],['#050506',1]]),
  sheet: () => S.grad('v', [['#1B1B1F',0],['#0D0D0F',0.4],['#09090A',1]]),
  edge: (peak=0.55, at=0.5) => S.grad('h', [['#FFFFFF',0,0],['#FFFFFF',at,peak],['#FFFFFF',1,0]]),
  sweep: peak => S.grad('h', [['#FFFFFF',0,0],['#FFFFFF',0.5,peak],['#FFFFFF',1,0]]),
  sheenText: () => S.grad('h', [['#77777F',0],['#FFFFFF',0.55],['#77777F',1]])
};
S.shadow = (y, blur, o, c='#000000') => ({style:'drop-shadow', offsetX:0, offsetY:y, blur, spread:0, color:{color:c, opacity:o}, hidden:false});
S.box = (parent, o={}) => {
  const b = penpot.createBoard(); b.name = o.name || 'group'; b.resize(o.w ?? 40, o.h ?? 40); b.fills = o.fill || [];
  if (o.r != null) b.borderRadius = o.r; if (o.stroke) b.strokes = o.stroke; if (o.shadows) b.shadows = o.shadows;
  if (parent) parent.appendChild(b); else { b.x = o.x ?? 0; b.y = o.y ?? 0; }
  const f = b.addFlexLayout(); f.dir = o.dir || 'row'; f.rowGap = o.gap ?? 0; f.columnGap = o.gap ?? 0;
  const p = o.p ?? 0; const [t,r,bt,l] = Array.isArray(p) ? (p.length===2 ? [p[0],p[1],p[0],p[1]] : p) : [p,p,p,p];
  f.topPadding=t; f.rightPadding=r; f.bottomPadding=bt; f.leftPadding=l; f.alignItems = o.align || 'start'; f.justifyContent = o.justify || 'start';
  const sw = o.sw || (o.w != null ? 'fix' : 'auto'), sh = o.sh || (o.h != null ? 'fix' : 'auto');
  f.horizontalSizing = sw; f.verticalSizing = sh;
  if (parent && b.layoutChild) { b.layoutChild.horizontalSizing = sw; b.layoutChild.verticalSizing = sh; }
  return b;
};
S.text = (parent, chars, o={}) => {
  const t = penpot.createText(chars); const font = penpot.fonts.findByName(o.mono?'Geist Mono':'Geist'); const w = String(o.weight || 400);
  font.applyToText(t, font.variants.find(v=>v.fontWeight===w && v.fontStyle!=='italic'));
  t.fontSize = String(o.size || 13); t.lineHeight = String(o.lh || 1.4); if (o.ls != null) t.letterSpacing = String(o.ls);
  t.fills = o.fill || S.solid(o.color || C.t1, o.op ?? 1); t.name = o.name || chars.slice(0,32);
  if (o.w) { t.resize(o.w, Math.ceil((o.size||13)*(o.lh||1.4))*(o.lines||1)); t.growType = 'auto-height'; } else t.growType = 'auto-width';
  if (o.align) t.align = o.align; parent.appendChild(t); return t;
};
S.ICONS = {
  prompt:'M4 6l4 4-4 4M10.5 14H16', plus:'M10 4v12M4 10h12', compose:'M9 4H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-4M14.5 3.5l2 2L10 12l-2.5.5.5-2.5z',
  folder:'M2.5 5.5h5l1.5 2h8.5v8h-15z', folderOpen:'M2.5 15.5v-10h5l1.5 2h7v2.5M2.5 15.5l2.5-5.5h13l-2.5 5.5z', down:'M5 8l5 5 5-5', right:'M8 5l5 5-5 5', up:'M10 16V4M5 9l5-5 5 5', stop:'M6.5 6.5h7v7h-7z',
  globe:'M10 3a7 7 0 1 0 0 14a7 7 0 1 0 0-14M3 10h14M10 3c-4.5 4-4.5 10 0 14M10 3c4.5 4 4.5 10 0 14', check:'M4.5 10.5l3.5 3.5 7.5-8', x:'M5.5 5.5l9 9M14.5 5.5l-9 9',
  alert:'M10 3.5l7.5 13h-15zM10 8v4M10 14.3v.2', plug:'M7 3v4M13 3v4M5 7h10v2a5 5 0 0 1-10 0zM10 14v3', refresh:'M15.5 8A6 6 0 1 0 16 11M16 4v4h-4', spark:'M10 3l1.7 5.3L17 10l-5.3 1.7L10 17l-1.7-5.3L3 10l5.3-1.7z',
  history:'M10 6.5V10l2.5 1.8M4 10a6 6 0 1 0 1.8-4.3M4 3.5v3h3', search:'M9 4a5 5 0 1 0 0 10a5 5 0 1 0 0-10M12.8 12.8L16.5 16.5', trash:'M4 6h12M8 6V4h4v2M6 6l.8 10h6.4L14 6', insert:'M5 14L14 5M7 5h7v7', minus:'M5 10h10'
};
S.icon = (parent, name, size=16, color=C.t1, sw=1.5, solid=false) => {
  const g = penpot.createShapeFromSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="${S.ICONS[name]}" fill="${solid?color:'none'}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/></svg>`);
  g.name = 'icon-' + name; g.resize(size,size); parent.appendChild(g); return g;
};
S.rect = (parent, w, h, o={}) => { const r = penpot.createRectangle(); r.resize(w,h); r.name = o.name || 'shape'; r.fills = o.fill || [];
  if (o.r != null) r.borderRadius = o.r; if (o.stroke) r.strokes = o.stroke; if (o.shadows) r.shadows = o.shadows; parent.appendChild(r); if (o.fillW && r.layoutChild) r.layoutChild.horizontalSizing='fill'; return r; };
S.abs = (s, x, y) => { s.layoutChild.absolute = true; s.x = s.parent.x + x; s.y = s.parent.y + y; return s; };
S.dot = (parent, d, o={}) => S.rect(parent, d, d, {...o, r:d/2, name:o.name||'dot'});
S.spacer = parent => S.box(parent, {name:'spacer', w:1, h:1, sw:'fill'});
S.edge = (parent, peak, at) => S.rect(parent, parent.width, 1, {name:'light-line', fill:G.edge(peak, at), fillW:true});
S.light = (parent, kind) => {
  if (kind === 'on') return S.dot(parent, 10, {name:'light-on', fill:S.solid('#FFFFFF'), shadows:[S.shadow(0,10,0.9,'#FFFFFF')]});
  if (kind === 'busy') return S.dot(parent, 10, {name:'light-busy', fill:S.grad('h',[['#FFFFFF',0,0.2],['#FFFFFF',1,1]])});
  return S.dot(parent, 10, {name:'light-off', stroke:S.line(0.55, 1.5)});
};
S.button = (parent, label, o={}) => {
  const kind = o.kind || 'primary';
  const st = {primary:{fill:G.gloss(), fg:C.black, stroke:S.line(0.9), shadows:[S.shadow(6,18,0.16,'#FFFFFF')]}, secondary:{fill:G.raised(), fg:C.t1, stroke:S.line(0.16)}, ghost:{fill:[], fg:C.t2, stroke:S.line(0.14)}}[kind];
  const b = S.box(parent, {name:'button-'+kind, h:o.h||44, w:o.w, sw:o.sw, gap:8, p:[0,o.px??14], r:o.r ?? 12, align:'center', justify:'center', fill:st.fill, stroke:st.stroke, shadows:st.shadows});
  if (o.icon) S.icon(b, o.icon, 16, st.fg); if (label) S.text(b, label, {size:o.size||13, weight:600, color:st.fg}); return b;
};
S.iconButton = (parent, icon, o={}) => { const s = o.size || 36; const b = S.box(parent, {name:'icon-button-'+icon, w:s, h:s, r:o.r??10, align:'center', justify:'center', fill:o.fill||G.raised(), stroke:o.stroke||S.line(0.14)}); S.icon(b, icon, o.is||16, o.color||C.t1, o.sw||1.5); return b; };
S.toggle = (parent, on) => { const t = S.box(parent, {name:'switch-'+(on?'on':'off'), w:36, h:20, r:10, p:3, align:'center', justify:on?'end':'start', fill:on?G.gloss():S.solid(C.s3), stroke:S.line(on?0.9:0.16)}); S.dot(t, 14, {name:'knob', fill:S.solid(on?C.black:'#8A8A92')}); return t; };
S.segmented = (parent, items, active, segW=162) => { const s = S.box(parent, {name:'segmented', sw:'fill', h:40, r:12, p:4, gap:4, fill:S.solid('#000000'), stroke:S.line(0.14)});
  items.forEach(([label,count], i) => { const on = i===active; const it = S.box(s, {name:'segment-'+label, w:segW, h:32, r:9, gap:8, align:'center', justify:'center', fill:on?G.gloss():[]}); S.text(it, label, {size:12, weight:600, color:on?C.black:C.t2}); S.text(it, String(count), {size:11, mono:true, color:on?C.black:C.t3}); }); return s; };
S.search = (parent, ph) => { const f = S.box(parent, {name:'search', sw:'fill', h:40, r:12, p:[0,12], gap:8, align:'center', fill:S.solid('#FFFFFF',0.04), stroke:S.line(0.14)}); S.icon(f, 'search', 16, C.t2); S.text(f, ph, {size:13, color:C.t3}); return f; };
S.source = (parent, path) => { const r = S.box(parent, {name:'source-path', sw:'fill', h:20, gap:6, align:'center'}); S.icon(r, 'folderOpen', 14, C.t3); S.text(r, path, {size:11, mono:true, color:C.t2}); return r; };
S.board = n => penpot.root.children.find(c=>c.name.startsWith(n));
S.clonePanel = (base, x, y, name) => { const P = S.board(base).clone(); P.name = 'Panel · '+name; penpot.root.appendChild(P); P.x = x; P.y = y; return P; };
S.sheet = (x, y, name, o) => {
  const P = S.clonePanel('Panel · 01', x, y, name);
  const scrim = S.rect(P, 376, 720, {name:'scrim', fill:S.solid('#000000',0.74)}); S.abs(scrim, 0, 0);
  const h = o.h || 648;
  const sh = S.box(P, {name:'sheet', w:376, h, dir:'column', fill:G.sheet(), stroke:S.line(0.2), shadows:[S.shadow(-12,40,0.7)]});
  sh.borderRadiusTopLeft = 20; sh.borderRadiusTopRight = 20; sh.borderRadiusBottomRight = 0; sh.borderRadiusBottomLeft = 0;
  S.abs(sh, 0, 720-h);
  const grab = S.box(sh, {name:'grabber-row', sw:'fill', h:16, align:'center', justify:'center'}); S.rect(grab, 36, 4, {name:'grabber', r:2, fill:S.solid('#FFFFFF',0.28)});
  const head = S.box(sh, {name:'sheet-header', sw:'fill', h:52, p:[0,16], gap:8, align:'center'});
  const t = S.box(head, {name:'sheet-title', sw:'fill', sh:'auto', dir:'column'});
  S.text(t, o.title, {size:17, weight:600, ls:-0.3, lh:1.3}); S.text(t, o.sub, {size:12, color:C.t3});
  if (o.action) S.iconButton(head, o.action, {size:32});
  S.iconButton(head, 'x', {size:32});
  S.edge(sh, 0.5, 0.35);
  const body = S.box(sh, {name:'sheet-body', sw:'fill', sh:'fill', dir:'column', gap:o.gap??10, p:[12,16,16,16]});
  return {P, sh, body};
};
S.foot = (body, s) => { S.spacer(body).layoutChild.verticalSizing = 'fill'; S.text(body, s, {size:11, color:C.t3, w:344, lh:1.5}); };
S.mcpSheet = (x, y, name, tab, path, servers) => {
  const {P, body} = S.sheet(x, y, name, {title:'MCP servers', sub:'For Claude Code · read from this computer', action:'refresh'});
  S.segmented(body, [['Workspace',2],['Global',3]], tab); S.source(body, path);
  servers.forEach(s => {
    const on = s.state==='on', err = s.state==='error';
    const card = S.box(body, {name:'server-'+s.name, sw:'fill', sh:'auto', dir:'column', gap:10, p:12, r:12, fill:on?G.card():S.solid('#FFFFFF',0.03), stroke:S.line(err?0.7:on?0.32:0.1)});
    const row = S.box(card, {name:'server-row', sw:'fill', sh:'auto', gap:10, align:'center'});
    const ic = S.box(row, {name:'server-icon', w:32, h:32, r:9, align:'center', justify:'center', fill:err?S.solid('#FFFFFF'):G.raised(), stroke:S.line(0.16)});
    S.icon(ic, err?'alert':'plug', 16, err?C.black:C.t1);
    const col = S.box(row, {name:'server-text', sw:'fill', sh:'auto', dir:'column'});
    S.text(col, s.name, {size:13, weight:600}); S.text(col, s.cmd, {size:11, mono:true, color:C.t3});
    S.toggle(row, on || err);
    const st = S.box(card, {name:'server-status', sw:'fill', sh:'auto', gap:8, align:'center'});
    const d = S.light(st, on?'on':'off'); d.resize(6,6); d.borderRadius = 3;
    S.text(st, s.status, {size:11, weight:err?600:500, color:s.state==='off'?C.t3:C.t2});
    if (on || err) { S.spacer(st); S.text(st, err?'Retry':'View tools', {size:11, weight:600}); }
    if (s.detail) { const d2 = S.box(card, {name:'server-detail', sw:'fill', sh:'auto', p:[8,10], r:10, fill:S.solid('#000000'), stroke:S.line(err?0.4:0.12)}); S.text(d2, s.detail, {size:11, mono:true, color:err?C.t1:C.t2, w:290, lh:1.6}); }
  });
  S.foot(body, 'Ewer Browser tools are always on. Switches apply to your next message. Edit servers in their config file, then rescan.');
  return P.id;
};
};
penpot.currentPage.setPluginData('helpers', setup.toString());
setup(storage, penpot, penpotUtils);
return 'ready';

// ===== call 32 =====
const a = storage.mcpSheet(1260, 1360, '08 MCP · Workspace', 0, 'storefront\\.mcp.json', [
  {name:'postgres', cmd:'stdio · npx server-postgres', state:'on', status:'Connected · 4 tools', detail:'query\nlist_tables\ndescribe_table\nexplain'},
  {name:'storybook', cmd:'http · localhost:6006/mcp', state:'off', status:'Off'}]);
return {a};

// ===== call 33 =====
const b = storage.mcpSheet(1680, 1360, '09 MCP · Global', 1, '~\\.claude.json', [
  {name:'github', cmd:'http · api.githubcopilot.com', state:'on', status:'Connected · 26 tools'},
  {name:'figma', cmd:'stdio · figma-mcp', state:'error', status:'Failed to start', detail:'spawn figma-mcp ENOENT'},
  {name:'sentry', cmd:'http · mcp.sentry.dev', state:'off', status:'Off'}]);
return {b};

// ===== call 34 =====
const S = storage, C = S.C, G = S.G;
const {P, body} = S.sheet(2100, 1360, '10 Skills · No workspace', {title:'Skills', sub:'For Claude Code · read from this computer', action:'refresh'});
S.segmented(body, [['Workspace',0],['Global',5]], 0);
const mid = S.box(body, {name:'empty-state', sw:'fill', sh:'auto', dir:'column', gap:12, p:[64,16,0,16], align:'center'});
const ic = S.box(mid, {name:'empty-icon', w:56, h:56, r:16, align:'center', justify:'center', fill:G.raised(), stroke:S.line(0.2)});
S.icon(ic, 'folder', 28, C.t1);
S.text(mid, 'No workspace selected', {size:17, weight:600, ls:-0.3});
S.text(mid, 'Choose a folder to see its skills and MCP servers. Global ones are still available.', {size:13, color:C.t2, w:280, align:'center', lh:1.55});
S.button(mid, 'Choose folder', {icon:'plus', w:200, h:40});
return {id:P.id};

// ===== call 35 =====
const S = storage, C = S.C, G = S.G;
// 11 workspace menu
const P = S.clonePanel('Panel · 01', 0, 2140, '11 Workspace menu');
const bar = P.children.find(c=>c.name==='workspace-bar'); const tog = bar.children.find(c=>c.name==='workspace-toggle'); tog.strokes = S.line(0.6);
const scrim = S.rect(P, 376, 603, {name:'scrim', fill:S.solid('#000000',0.55)}); S.abs(scrim, 0, 117);
const m = S.box(P, {name:'workspace-menu', w:352, sh:'auto', dir:'column', gap:6, p:8, r:16, fill:G.sheet(), stroke:S.line(0.28), shadows:[S.shadow(18,48,0.75)]});
S.abs(m, 12, 112);
const head = S.box(m, {name:'menu-header', sw:'fill', h:36, p:[0,2,0,8], align:'center', gap:8});
S.text(head, 'Saved folders', {size:13, weight:600}); S.spacer(head); S.iconButton(head, 'x', {size:28, r:8, is:14});
const item = (name, path, current) => {
  const r = S.box(m, {name:'workspace-item', sw:'fill', sh:'auto', p:[10,8,10,12], gap:10, r:12, align:'center', fill:current?G.card():S.solid('#FFFFFF',0.03), stroke:S.line(current?0.45:0.1)});
  S.icon(r, current?'check':'folder', 16, current?C.t1:C.t2, current?2:1.5);
  const col = S.box(r, {name:'workspace-item-text', sw:'fill', sh:'auto', dir:'column', gap:2});
  S.text(col, name, {size:13, weight:600}); S.text(col, path, {size:11, mono:true, color:C.t3});
  if (current) S.text(col, 'In use', {size:11, weight:600, color:C.t2});
  S.iconButton(r, 'minus', {size:28, r:8, is:14});
};
item('storefront', 'D:\\workspace\\storefront', true);
item('api-server', 'D:\\workspace\\api-server', false);
item('design-system', 'D:\\workspace\\design-system', false);
const act = S.box(m, {name:'menu-actions', sw:'fill', sh:'auto', gap:8, p:[4,0,0,0]});
S.button(act, 'Choose folder again', {kind:'secondary', h:36, w:164, size:12});
S.button(act, 'Browser chat', {kind:'ghost', h:36, w:164, size:12});
const meta = penpotUtils.findShapes(s=>s.type==='text', bar);
meta.find(t=>t.characters==='No workspace selected').characters = 'storefront';
meta.find(t=>t.characters==='Browser-only chat').characters = 'Full CLI access · No approval prompts';
return {id:P.id};

// ===== call 36 =====
const S = storage, C = S.C, G = S.G;
// 12 switch confirm
const P = S.clonePanel('Panel · 01', 420, 2140, '12 Switch workspace confirm');
const scrim = S.rect(P, 376, 720, {name:'scrim', fill:S.solid('#000000',0.78)}); S.abs(scrim, 0, 0);
const d = S.box(P, {name:'dialog', w:336, sh:'auto', dir:'column', gap:12, p:20, r:20, fill:G.sheet(), stroke:S.line(0.3), shadows:[S.shadow(24,64,0.8)]});
S.abs(d, 20, 232);
const ic = S.box(d, {name:'dialog-icon', w:40, h:40, r:12, align:'center', justify:'center', fill:G.gloss()}); S.icon(ic, 'folder', 20, C.black, 1.8);
S.text(d, 'Start a new chat', {size:18, weight:600, ls:-0.4});
S.text(d, 'A new chat will open in api-server. The agent gets full CLI access in this folder.', {size:13, color:C.t2, w:296, lh:1.55});
const path = S.box(d, {name:'dialog-path', sw:'fill', sh:'auto', p:[8,10], r:10, fill:S.solid('#000000'), stroke:S.line(0.14)});
S.text(path, 'D:\\workspace\\api-server', {size:11, mono:true, color:C.t1});
const act = S.box(d, {name:'dialog-actions', sw:'fill', sh:'auto', gap:8, p:[4,0,0,0]});
S.button(act, 'Cancel', {kind:'ghost', h:40, w:120});
S.button(act, 'Start new chat', {h:40, w:168});
return {id:P.id};

// ===== call 37 =====
const S = storage, C = S.C, G = S.G;
const {P, body} = S.sheet(2100, 1360, '10 Skills · No workspace', {title:'Skills', sub:'For Claude Code · read from this computer', action:'refresh'});
S.segmented(body, [['Workspace',0],['Global',5]], 0);
const mid = S.box(body, {name:'empty-state', sw:'fill', sh:'auto', dir:'column', gap:12, p:[64,16,0,16], align:'center'});
const ic = S.box(mid, {name:'empty-icon', w:56, h:56, r:16, align:'center', justify:'center', fill:G.raised(), stroke:S.line(0.2)});
S.icon(ic, 'folder', 28, C.t1);
S.text(mid, 'No workspace selected', {size:17, weight:600, ls:-0.3});
S.text(mid, 'Choose a folder to see its skills and MCP servers. Global ones are still available.', {size:13, color:C.t2, w:280, align:'center', lh:1.55});
S.button(mid, 'Choose folder', {icon:'plus', w:200, h:40});
return {id:P.id};

// ===== call 38 =====
const S = storage, C = S.C, G = S.G;
// 11 workspace menu
const P = S.clonePanel('Panel · 01', 0, 2140, '11 Workspace menu');
const bar = P.children.find(c=>c.name==='workspace-bar'); const tog = bar.children.find(c=>c.name==='workspace-toggle'); tog.strokes = S.line(0.6);
const scrim = S.rect(P, 376, 603, {name:'scrim', fill:S.solid('#000000',0.55)}); S.abs(scrim, 0, 117);
const m = S.box(P, {name:'workspace-menu', w:352, sh:'auto', dir:'column', gap:6, p:8, r:16, fill:G.sheet(), stroke:S.line(0.28), shadows:[S.shadow(18,48,0.75)]});
S.abs(m, 12, 112);
const head = S.box(m, {name:'menu-header', sw:'fill', h:36, p:[0,2,0,8], align:'center', gap:8});
S.text(head, 'Saved folders', {size:13, weight:600}); S.spacer(head); S.iconButton(head, 'x', {size:28, r:8, is:14});
const item = (name, path, current) => {
  const r = S.box(m, {name:'workspace-item', sw:'fill', sh:'auto', p:[10,8,10,12], gap:10, r:12, align:'center', fill:current?G.card():S.solid('#FFFFFF',0.03), stroke:S.line(current?0.45:0.1)});
  S.icon(r, current?'check':'folder', 16, current?C.t1:C.t2, current?2:1.5);
  const col = S.box(r, {name:'workspace-item-text', sw:'fill', sh:'auto', dir:'column', gap:2});
  S.text(col, name, {size:13, weight:600}); S.text(col, path, {size:11, mono:true, color:C.t3});
  if (current) S.text(col, 'In use', {size:11, weight:600, color:C.t2});
  S.iconButton(r, 'minus', {size:28, r:8, is:14});
};
item('storefront', 'D:\\workspace\\storefront', true);
item('api-server', 'D:\\workspace\\api-server', false);
item('design-system', 'D:\\workspace\\design-system', false);
const act = S.box(m, {name:'menu-actions', sw:'fill', sh:'auto', gap:8, p:[4,0,0,0]});
S.button(act, 'Choose folder again', {kind:'secondary', h:36, w:164, size:12});
S.button(act, 'Browser chat', {kind:'ghost', h:36, w:164, size:12});
const meta = penpotUtils.findShapes(s=>s.type==='text', bar);
meta.find(t=>t.characters==='No workspace selected').characters = 'storefront';
meta.find(t=>t.characters==='Browser-only chat').characters = 'Full CLI access · No approval prompts';
return {id:P.id};

// ===== call 39 =====
const S = storage, C = S.C, G = S.G;
// 12 switch confirm
const P = S.clonePanel('Panel · 01', 420, 2140, '12 Switch workspace confirm');
const scrim = S.rect(P, 376, 720, {name:'scrim', fill:S.solid('#000000',0.78)}); S.abs(scrim, 0, 0);
const d = S.box(P, {name:'dialog', w:336, sh:'auto', dir:'column', gap:12, p:20, r:20, fill:G.sheet(), stroke:S.line(0.3), shadows:[S.shadow(24,64,0.8)]});
S.abs(d, 20, 232);
const ic = S.box(d, {name:'dialog-icon', w:40, h:40, r:12, align:'center', justify:'center', fill:G.gloss()}); S.icon(ic, 'folder', 20, C.black, 1.8);
S.text(d, 'Start a new chat', {size:18, weight:600, ls:-0.4});
S.text(d, 'A new chat will open in api-server. The agent gets full CLI access in this folder.', {size:13, color:C.t2, w:296, lh:1.55});
const path = S.box(d, {name:'dialog-path', sw:'fill', sh:'auto', p:[8,10], r:10, fill:S.solid('#000000'), stroke:S.line(0.14)});
S.text(path, 'D:\\workspace\\api-server', {size:11, mono:true, color:C.t1});
const act = S.box(d, {name:'dialog-actions', sw:'fill', sh:'auto', gap:8, p:[4,0,0,0]});
S.button(act, 'Cancel', {kind:'ghost', h:40, w:120});
S.button(act, 'Start new chat', {h:40, w:168});
return {id:P.id};

// ===== call 40 =====
return {hasStorage: !!storage.sheet, boards: penpot.root.children.slice(8).map(b=>({n:b.name, kids:b.children.length}))};

// ===== call 41 =====
const pg = penpotUtils.getPages().find(p=>p.name==='Ewer · Mono Gloss v2');
await penpot.openPage(penpotUtils.getPageById(pg.id));
let loaded = !!storage.sheet;
if (!loaded) { const src = penpot.currentPage.getPluginData('helpers'); (new Function('return ('+src+')'))()(storage, penpot, penpotUtils); loaded = 'restored'; }
return {loaded, boards: penpot.root.children.slice(8).map(b=>({n:b.name, kids:b.children.length}))};

// ===== call 42 =====
const S = storage, C = S.C, G = S.G;
{ const {body} = S.sheet(2100, 1360, '10 Skills · No workspace', {title:'Skills', sub:'For Claude Code · read from this computer', action:'refresh'});
  S.segmented(body, [['Workspace',0],['Global',5]], 0);
  const mid = S.box(body, {name:'empty-state', sw:'fill', sh:'auto', dir:'column', gap:12, p:[64,16,0,16], align:'center'});
  const ic = S.box(mid, {name:'empty-icon', w:56, h:56, r:16, align:'center', justify:'center', fill:G.raised(), stroke:S.line(0.2)});
  S.icon(ic, 'folder', 28, C.t1);
  S.text(mid, 'No workspace selected', {size:17, weight:600, ls:-0.3});
  S.text(mid, 'Choose a folder to see its skills and MCP servers. Global ones are still available.', {size:13, color:C.t2, w:280, align:'center', lh:1.55});
  S.button(mid, 'Choose folder', {icon:'plus', w:200, h:40}); }
{ const P = S.clonePanel('Panel · 01', 0, 2140, '11 Workspace menu');
  const bar = P.children.find(c=>c.name==='workspace-bar');
  const texts = penpotUtils.findShapes(s=>s.type==='text', bar);
  texts.find(t=>t.characters==='No workspace selected').characters = 'storefront';
  texts.find(t=>t.characters==='Browser-only chat').characters = 'Full CLI access · No approval prompts';
  bar.children.find(c=>c.name==='workspace-toggle').strokes = S.line(0.6);
  const scrim = S.rect(P, 376, 603, {name:'scrim', fill:S.solid('#000000',0.6)}); S.abs(scrim, 0, 117);
  const m = S.box(P, {name:'workspace-menu', w:352, sh:'auto', dir:'column', gap:6, p:8, r:16, fill:G.sheet(), stroke:S.line(0.28), shadows:[S.shadow(18,48,0.75)]});
  S.abs(m, 12, 112);
  const head = S.box(m, {name:'menu-header', sw:'fill', h:36, p:[0,2,0,8], align:'center', gap:8});
  S.text(head, 'Saved folders', {size:13, weight:600}); S.spacer(head); S.iconButton(head, 'x', {size:28, r:8, is:14});
  const item = (name, path, current) => {
    const r = S.box(m, {name:'workspace-item', sw:'fill', sh:'auto', p:[10,8,10,12], gap:10, r:12, align:'center', fill:current?G.card():S.solid('#FFFFFF',0.03), stroke:S.line(current?0.45:0.1)});
    S.icon(r, current?'check':'folder', 16, current?C.t1:C.t2, current?2:1.5);
    const col = S.box(r, {name:'workspace-item-text', sw:'fill', sh:'auto', dir:'column', gap:2});
    S.text(col, name, {size:13, weight:600}); S.text(col, path, {size:11, mono:true, color:C.t3});
    if (current) S.text(col, 'In use', {size:11, weight:600, color:C.t2});
    S.iconButton(r, 'minus', {size:28, r:8, is:14});
  };
  item('storefront', 'D:\\workspace\\storefront', true);
  item('api-server', 'D:\\workspace\\api-server', false);
  item('design-system', 'D:\\workspace\\design-system', false);
  const act = S.box(m, {name:'menu-actions', sw:'fill', sh:'auto', gap:8, p:[4,0,0,0]});
  S.button(act, 'Choose folder again', {kind:'secondary', h:36, w:164, size:12});
  S.button(act, 'Browser chat', {kind:'ghost', h:36, w:164, size:12}); }
return 'ok';

// ===== call 43 =====
const S = storage, C = S.C, G = S.G;
{ const P = S.clonePanel('Panel · 01', 420, 2140, '12 Switch workspace confirm');
  const scrim = S.rect(P, 376, 720, {name:'scrim', fill:S.solid('#000000',0.78)}); S.abs(scrim, 0, 0);
  const d = S.box(P, {name:'dialog', w:336, sh:'auto', dir:'column', gap:12, p:20, r:20, fill:G.sheet(), stroke:S.line(0.3), shadows:[S.shadow(24,64,0.8)]});
  S.abs(d, 20, 220);
  const ic = S.box(d, {name:'dialog-icon', w:40, h:40, r:12, align:'center', justify:'center', fill:G.gloss()}); S.icon(ic, 'folder', 20, C.black, 1.8);
  S.text(d, 'Start a new chat', {size:18, weight:600, ls:-0.4});
  S.text(d, 'A new chat will open in api-server. The agent gets full CLI access in this folder.', {size:13, color:C.t2, w:296, lh:1.55});
  const path = S.box(d, {name:'dialog-path', sw:'fill', sh:'auto', p:[8,10], r:10, fill:S.solid('#000000'), stroke:S.line(0.14)});
  S.text(path, 'D:\\workspace\\api-server', {size:11, mono:true});
  const act = S.box(d, {name:'dialog-actions', sw:'fill', sh:'auto', gap:8, p:[4,0,0,0]});
  S.button(act, 'Cancel', {kind:'ghost', h:40, w:120});
  S.button(act, 'Start new chat', {h:40, w:168}); }
{ const P = S.clonePanel('Panel · 01', 840, 2140, '13 Folder access lost');
  const bar = P.children.find(c=>c.name==='workspace-bar');
  const texts = penpotUtils.findShapes(s=>s.type==='text', bar);
  texts.find(t=>t.characters==='No workspace selected').characters = 'storefront';
  texts.find(t=>t.characters==='Browser-only chat').characters = 'Lost access to this folder';
  const tog = bar.children.find(c=>c.name==='workspace-toggle'); tog.strokes = S.line(0.75);
  const oldIcon = tog.children.find(c=>c.name.includes('folder')); if (oldIcon) { oldIcon.remove(); const g = S.icon(tog, 'alert', 18); tog.insertChild(0, g); }
  const log = P.children.find(c=>c.name==='log'); for (const c of [...log.children]) c.remove();
  const card = S.box(log, {name:'lost-card', sw:'fill', sh:'auto', dir:'column', gap:12, p:20, r:16, align:'center', fill:G.card(), stroke:S.line(0.5)});
  const ic = S.box(card, {name:'lost-icon', w:48, h:48, r:14, align:'center', justify:'center', fill:S.solid('#FFFFFF')}); S.icon(ic, 'alert', 24, C.black, 1.8);
  S.text(card, 'Folder unavailable', {size:18, weight:600, ls:-0.4});
  S.text(card, 'The folder was moved, deleted or its access changed. Choose it again to keep working.', {size:13, color:C.t2, w:290, align:'center', lh:1.55});
  S.text(card, 'D:\\workspace\\storefront', {size:11, mono:true, color:C.t3});
  S.button(card, 'Choose folder again', {icon:'folder', sw:'fill', h:40});
  S.button(card, 'Switch to browser chat', {kind:'ghost', sw:'fill', h:40});
  const ph = penpotUtils.findShape(s=>s.type==='text' && s.characters.startsWith('Ask the agent…'), P); ph.characters = 'Choose a folder to continue'; }
return 'ok';

// ===== call 44 =====
const S = storage, C = S.C, G = S.G;
{ const P = S.clonePanel('Panel · 01', 1260, 2140, '14 Slash commands');
  const comp = penpotUtils.findShape(s=>s.name==='composer', P); comp.strokes = S.line(0.6);
  const ph = penpotUtils.findShape(s=>s.type==='text' && s.characters.startsWith('Ask the agent…'), P); ph.characters = '/'; ph.fills = S.solid(C.t1); ph.fontSize = '14';
  const m = S.box(P, {name:'slash-menu', w:352, sh:'auto', dir:'column', gap:2, p:6, r:16, fill:G.sheet(), stroke:S.line(0.28), shadows:[S.shadow(-12,40,0.75)]});
  [['/model','Change model'],['/effort','Change reasoning effort'],['/compact','Compact the Claude session context'],['/clear','Start a new Claude chat']].forEach(([cmd,desc],i) => {
    const on = i===0;
    const r = S.box(m, {name:on?'slash-option-selected':'slash-option', sw:'fill', h:40, p:[0,12], gap:12, r:10, align:'center', fill:on?G.gloss():[]});
    const c = S.box(r, {name:'command', w:76, h:20, align:'center'}); S.text(c, cmd, {size:12, mono:true, weight:600, color:on?C.black:C.t1});
    S.text(r, desc, {size:12, color:on?C.black:C.t2});
  });
  const hint = S.box(m, {name:'slash-hint', sw:'fill', h:26, p:[0,12], align:'center'}); S.text(hint, '↑↓ to move · Enter to run · Esc to close', {size:11, color:C.t3});
  S.abs(m, 12, 366); }
return 'ok';

// ===== call 45 =====
const S = storage, C = S.C, G = S.G;
{ const {body} = S.sheet(2100, 1360, '10 Skills · No workspace', {title:'Skills', sub:'For Claude Code · read from this computer', action:'refresh'});
  S.segmented(body, [['Workspace',0],['Global',5]], 0);
  const mid = S.box(body, {name:'empty-state', sw:'fill', sh:'auto', dir:'column', gap:12, p:[64,16,0,16], align:'center'});
  const ic = S.box(mid, {name:'empty-icon', w:56, h:56, r:16, align:'center', justify:'center', fill:G.raised(), stroke:S.line(0.2)});
  S.icon(ic, 'folder', 28, C.t1);
  S.text(mid, 'No workspace selected', {size:17, weight:600, ls:-0.3});
  S.text(mid, 'Choose a folder to see its skills and MCP servers. Global ones are still available.', {size:13, color:C.t2, w:280, align:'center', lh:1.55});
  S.button(mid, 'Choose folder', {icon:'plus', w:200, h:40}); }
{ const P = S.clonePanel('Panel · 01', 0, 2140, '11 Workspace menu');
  const bar = P.children.find(c=>c.name==='workspace-bar');
  const texts = penpotUtils.findShapes(s=>s.type==='text', bar);
  texts.find(t=>t.characters==='No workspace selected').characters = 'storefront';
  texts.find(t=>t.characters==='Browser-only chat').characters = 'Full CLI access · No approval prompts';
  bar.children.find(c=>c.name==='workspace-toggle').strokes = S.line(0.6);
  const scrim = S.rect(P, 376, 603, {name:'scrim', fill:S.solid('#000000',0.6)}); S.abs(scrim, 0, 117);
  const m = S.box(P, {name:'workspace-menu', w:352, sh:'auto', dir:'column', gap:6, p:8, r:16, fill:G.sheet(), stroke:S.line(0.28), shadows:[S.shadow(18,48,0.75)]});
  S.abs(m, 12, 112);
  const head = S.box(m, {name:'menu-header', sw:'fill', h:36, p:[0,2,0,8], align:'center', gap:8});
  S.text(head, 'Saved folders', {size:13, weight:600}); S.spacer(head); S.iconButton(head, 'x', {size:28, r:8, is:14});
  const item = (name, path, current) => {
    const r = S.box(m, {name:'workspace-item', sw:'fill', sh:'auto', p:[10,8,10,12], gap:10, r:12, align:'center', fill:current?G.card():S.solid('#FFFFFF',0.03), stroke:S.line(current?0.45:0.1)});
    S.icon(r, current?'check':'folder', 16, current?C.t1:C.t2, current?2:1.5);
    const col = S.box(r, {name:'workspace-item-text', sw:'fill', sh:'auto', dir:'column', gap:2});
    S.text(col, name, {size:13, weight:600}); S.text(col, path, {size:11, mono:true, color:C.t3});
    if (current) S.text(col, 'In use', {size:11, weight:600, color:C.t2});
    S.iconButton(r, 'minus', {size:28, r:8, is:14});
  };
  item('storefront', 'D:\\workspace\\storefront', true);
  item('api-server', 'D:\\workspace\\api-server', false);
  item('design-system', 'D:\\workspace\\design-system', false);
  const act = S.box(m, {name:'menu-actions', sw:'fill', sh:'auto', gap:8, p:[4,0,0,0]});
  S.button(act, 'Choose folder again', {kind:'secondary', h:36, w:164, size:12});
  S.button(act, 'Browser chat', {kind:'ghost', h:36, w:164, size:12}); }
return 'ok';

// ===== call 46 =====
const S = storage, C = S.C, G = S.G;
{ const P = S.clonePanel('Panel · 01', 420, 2140, '12 Switch workspace confirm');
  const scrim = S.rect(P, 376, 720, {name:'scrim', fill:S.solid('#000000',0.78)}); S.abs(scrim, 0, 0);
  const d = S.box(P, {name:'dialog', w:336, sh:'auto', dir:'column', gap:12, p:20, r:20, fill:G.sheet(), stroke:S.line(0.3), shadows:[S.shadow(24,64,0.8)]});
  S.abs(d, 20, 220);
  const ic = S.box(d, {name:'dialog-icon', w:40, h:40, r:12, align:'center', justify:'center', fill:G.gloss()}); S.icon(ic, 'folder', 20, C.black, 1.8);
  S.text(d, 'Start a new chat', {size:18, weight:600, ls:-0.4});
  S.text(d, 'A new chat will open in api-server. The agent gets full CLI access in this folder.', {size:13, color:C.t2, w:296, lh:1.55});
  const path = S.box(d, {name:'dialog-path', sw:'fill', sh:'auto', p:[8,10], r:10, fill:S.solid('#000000'), stroke:S.line(0.14)});
  S.text(path, 'D:\\workspace\\api-server', {size:11, mono:true});
  const act = S.box(d, {name:'dialog-actions', sw:'fill', sh:'auto', gap:8, p:[4,0,0,0]});
  S.button(act, 'Cancel', {kind:'ghost', h:40, w:120});
  S.button(act, 'Start new chat', {h:40, w:168}); }
{ const P = S.clonePanel('Panel · 01', 840, 2140, '13 Folder access lost');
  const bar = P.children.find(c=>c.name==='workspace-bar');
  const texts = penpotUtils.findShapes(s=>s.type==='text', bar);
  texts.find(t=>t.characters==='No workspace selected').characters = 'storefront';
  texts.find(t=>t.characters==='Browser-only chat').characters = 'Lost access to this folder';
  const tog = bar.children.find(c=>c.name==='workspace-toggle'); tog.strokes = S.line(0.75);
  const oldIcon = tog.children.find(c=>c.name.includes('folder')); if (oldIcon) { oldIcon.remove(); const g = S.icon(tog, 'alert', 18); tog.insertChild(0, g); }
  const log = P.children.find(c=>c.name==='log'); for (const c of [...log.children]) c.remove();
  const card = S.box(log, {name:'lost-card', sw:'fill', sh:'auto', dir:'column', gap:12, p:20, r:16, align:'center', fill:G.card(), stroke:S.line(0.5)});
  const ic = S.box(card, {name:'lost-icon', w:48, h:48, r:14, align:'center', justify:'center', fill:S.solid('#FFFFFF')}); S.icon(ic, 'alert', 24, C.black, 1.8);
  S.text(card, 'Folder unavailable', {size:18, weight:600, ls:-0.4});
  S.text(card, 'The folder was moved, deleted or its access changed. Choose it again to keep working.', {size:13, color:C.t2, w:290, align:'center', lh:1.55});
  S.text(card, 'D:\\workspace\\storefront', {size:11, mono:true, color:C.t3});
  S.button(card, 'Choose folder again', {icon:'folder', sw:'fill', h:40});
  S.button(card, 'Switch to browser chat', {kind:'ghost', sw:'fill', h:40});
  const ph = penpotUtils.findShape(s=>s.type==='text' && s.characters.startsWith('Ask the agent…'), P); ph.characters = 'Choose a folder to continue'; }
return 'ok';

// ===== call 47 =====
const S = storage, C = S.C, G = S.G;
{ const P = S.clonePanel('Panel · 01', 1260, 2140, '14 Slash commands');
  const comp = penpotUtils.findShape(s=>s.name==='composer', P); comp.strokes = S.line(0.6);
  const ph = penpotUtils.findShape(s=>s.type==='text' && s.characters.startsWith('Ask the agent…'), P); ph.characters = '/'; ph.fills = S.solid(C.t1); ph.fontSize = '14';
  const m = S.box(P, {name:'slash-menu', w:352, sh:'auto', dir:'column', gap:2, p:6, r:16, fill:G.sheet(), stroke:S.line(0.28), shadows:[S.shadow(-12,40,0.75)]});
  [['/model','Change model'],['/effort','Change reasoning effort'],['/compact','Compact the Claude session context'],['/clear','Start a new Claude chat']].forEach(([cmd,desc],i) => {
    const on = i===0;
    const r = S.box(m, {name:on?'slash-option-selected':'slash-option', sw:'fill', h:40, p:[0,12], gap:12, r:10, align:'center', fill:on?G.gloss():[]});
    const c = S.box(r, {name:'command', w:76, h:20, align:'center'}); S.text(c, cmd, {size:12, mono:true, weight:600, color:on?C.black:C.t1});
    S.text(r, desc, {size:12, color:on?C.black:C.t2});
  });
  const hint = S.box(m, {name:'slash-hint', sw:'fill', h:26, p:[0,12], align:'center'}); S.text(hint, '↑↓ to move · Enter to run · Esc to close', {size:11, color:C.t3});
  S.abs(m, 12, 366); }
return 'ok';

// ===== call 48 =====
const S = storage, C = S.C, G = S.G;
const P = S.clonePanel('Panel · 01', 1680, 2140, '15 Narrow 320');
P.resize(320, 720); P.flex.horizontalSizing = 'fix';
const fit = (needle, w) => { const t = penpotUtils.findShape(s=>s.type==='text' && s.characters.startsWith(needle), P); t.resize(w, t.height); t.growType = 'auto-height'; };
fit('Ask the agent to work', 288);
for (const n of ['Open github.com','Find the','Open en.wikipedia']) fit(n, 224);
const sw = penpotUtils.findShape(s=>s.name==='light-sweep', P); if (sw) sw.x = P.x + 150;
const cc = penpotUtils.findShape(s=>s.type==='text' && s.characters==='Claude Code', P); cc.characters = 'Claude';
const ph = penpotUtils.findShape(s=>s.type==='text' && s.characters.startsWith('Ask the agent…'), P); ph.characters = 'Ask the agent… / for commands';
return {id:P.id};

// ===== call 49 =====
// geometry audit: children leaving their parent, and flow siblings overlapping
const issues = [];
const visit = (s, board) => {
  if (!s.children || s.name.startsWith('icon') || s.type==='group') return;
  const flow = s.children.filter(c=>!(c.layoutChild && c.layoutChild.absolute));
  for (const c of flow) {
    const o = Math.max(s.x-c.x, c.x+c.width-(s.x+s.width), s.y-c.y, c.y+c.height-(s.y+s.height));
    if (o > 1.5) issues.push({board:board.name.slice(8,24), parent:s.name, child:c.name.slice(0,24), over:Math.round(o)});
  }
  const sorted = [...flow];
  for (let i=0;i<sorted.length;i++) for (let j=i+1;j<sorted.length;j++) {
    const a=sorted[i], b=sorted[j];
    const ox = Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x), oy = Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y);
    if (ox>1.5 && oy>1.5) issues.push({board:board.name.slice(8,24), overlapIn:s.name, a:a.name.slice(0,20), b:b.name.slice(0,20), by:[Math.round(ox),Math.round(oy)]});
  }
  for (const c of s.children) visit(c, board);
};
for (const b of penpot.root.children) visit(b,b);
const abs = ['workspace-menu','dialog','slash-menu','sheet'].flatMap(n=>penpotUtils.findShapes(s=>s.name===n, penpot.root).map(s=>({n, board:s.parent.name, y:Math.round(s.y-s.parent.y), h:Math.round(s.height), w:Math.round(s.width)})));
const comp = penpot.root.children.find(c=>c.name.includes('14 Slash')).children.find(c=>c.name==='composer-area');
return {count:issues.length, issues:issues.slice(0,40), abs, composerY: Math.round(comp.y-comp.parent.y)};

// ===== call 50 =====
const S = storage, C = S.C, G = S.G;
const P = S.clonePanel('Panel · 01', 1680, 2140, '15 Narrow 320');
P.resize(320, 720); P.flex.horizontalSizing = 'fix';
const fit = (needle, w) => { const t = penpotUtils.findShape(s=>s.type==='text' && s.characters.startsWith(needle), P); t.resize(w, t.height); t.growType = 'auto-height'; };
fit('Ask the agent to work', 288);
for (const n of ['Open github.com','Find the','Open en.wikipedia']) fit(n, 224);
const sw = penpotUtils.findShape(s=>s.name==='light-sweep', P); if (sw) sw.x = P.x + 150;
const cc = penpotUtils.findShape(s=>s.type==='text' && s.characters==='Claude Code', P); cc.characters = 'Claude';
const ph = penpotUtils.findShape(s=>s.type==='text' && s.characters.startsWith('Ask the agent…'), P); ph.characters = 'Ask the agent… / for commands';
return {id:P.id};

// ===== call 51 =====
// geometry audit: children leaving their parent, and flow siblings overlapping
const issues = [];
const visit = (s, board) => {
  if (!s.children || s.name.startsWith('icon') || s.type==='group') return;
  const flow = s.children.filter(c=>!(c.layoutChild && c.layoutChild.absolute));
  for (const c of flow) {
    const o = Math.max(s.x-c.x, c.x+c.width-(s.x+s.width), s.y-c.y, c.y+c.height-(s.y+s.height));
    if (o > 1.5) issues.push({board:board.name.slice(8,24), parent:s.name, child:c.name.slice(0,24), over:Math.round(o)});
  }
  const sorted = [...flow];
  for (let i=0;i<sorted.length;i++) for (let j=i+1;j<sorted.length;j++) {
    const a=sorted[i], b=sorted[j];
    const ox = Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x), oy = Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y);
    if (ox>1.5 && oy>1.5) issues.push({board:board.name.slice(8,24), overlapIn:s.name, a:a.name.slice(0,20), b:b.name.slice(0,20), by:[Math.round(ox),Math.round(oy)]});
  }
  for (const c of s.children) visit(c, board);
};
for (const b of penpot.root.children) visit(b,b);
const abs = ['workspace-menu','dialog','slash-menu','sheet'].flatMap(n=>penpotUtils.findShapes(s=>s.name===n, penpot.root).map(s=>({n, board:s.parent.name, y:Math.round(s.y-s.parent.y), h:Math.round(s.height), w:Math.round(s.width)})));
const comp = penpot.root.children.find(c=>c.name.includes('14 Slash')).children.find(c=>c.name==='composer-area');
return {count:issues.length, issues:issues.slice(0,40), abs, composerY: Math.round(comp.y-comp.parent.y)};

// ===== call 52 =====
const m = penpotUtils.findShape(s=>s.name==='slash-menu', penpot.root); m.y = m.parent.y + 375;
return penpot.root.children.slice(4).map(b=>({n:b.name.slice(8), id:b.id}));

// ===== call 53 =====
let n=0;
for (const b of penpot.root.children.filter(c=>/ (05|06|07|08|09) /.test(c.name))) {
  const bar = b.children.find(c=>c.name==='workspace-bar');
  for (const t of penpotUtils.findShapes(s=>s.type==='text', bar)) {
    if (t.characters==='No workspace selected') { t.characters='storefront'; n++; }
    if (t.characters==='Browser-only chat') t.characters='Full CLI access · No approval prompts';
  }
}
return n;

// ===== call 54 =====
const e = penpotUtils.findShape(s=>s.name==='empty-state', penpot.root); e.flex.bottomPadding = 28; return 'ok';

// ===== call 55 =====
const S = storage, C = S.C, G = S.G;
const B = S.box(null, {name:'Foundation · Tokens', x:-720, y:0, w:640, sh:'auto', dir:'column', gap:24, p:32, r:20, fill:G.app(), stroke:S.line(0.14)});
S.text(B, 'Ewer Mono Gloss', {size:28, weight:600, ls:-0.8, lh:1.2});
const section = t => { const s = S.box(B, {name:'section-'+t, sw:'fill', sh:'auto', dir:'column', gap:12}); S.text(s, t, {size:13, weight:600, color:C.t2}); S.edge(s, 0.4, 0.15); return s; };
const row = (p, gap=12) => S.box(p, {name:'row', sw:'fill', sh:'auto', gap, align:'end'});
const swatch = (p, name, value, fill) => { const c = S.box(p, {name:'swatch-'+name, w:84, sh:'auto', dir:'column', gap:4});
  S.rect(c, 84, 52, {fill, r:10, stroke:S.line(0.22)}); S.text(c, name, {size:11, weight:600}); S.text(c, value, {size:10, mono:true, color:C.t3}); };
const col = section('Colors');
const r1 = row(col);
[['bg','#060607'],['surface','#0E0E10'],['raised','#222226'],['text','#F6F6F7'],['text-2','#ABABB2'],['text-3','#7E7E86']].forEach(([n,v]) => swatch(r1, n, v, S.solid(v)));
const gr = section('Gradients');
const g1 = row(gr);
swatch(g1, 'gloss', '#FFF → #C4C4CB', G.gloss()); swatch(g1, 'card', '#232327 → #0C', G.card()); swatch(g1, 'raised', '#212125 → #14', G.raised());
swatch(g1, 'sheet', '#1B1B1F → #09', G.sheet()); swatch(g1, 'sheen', '#777 → #FFF', G.sheenText()); swatch(g1, 'light', 'white 0-95-0', G.edge(0.95,0.5));
S.text(gr, 'Gloss has a hard step at 48% / 52% to create the glossy reflection. It marks the one primary action on a screen.', {size:12, color:C.t2, w:576, lh:1.5});
const ty = section('Type · Geist / Geist Mono');
[[28,600,'Display 28'],[22,600,'Hero 22'],[17,600,'Sheet title 17'],[15,600,'App title 15'],[13,400,'Body 13'],[12,400,'Secondary 12'],[11,400,'Caption 11']].forEach(([s,w,t]) => S.text(ty, t+' · The quick brown fox', {size:s, weight:w}));
S.text(ty, 'Mono 11 · D:\\workspace\\storefront', {size:11, mono:true, color:C.t2});
const sz = section('Control heights');
const r2 = row(sz, 16);
[[28,'chip'],[32,'icon'],[36,'compact'],[40,'button'],[44,'primary'],[48,'workspace']].forEach(([h,n]) => { const c = S.box(r2, {name:'height-'+h, w:80, sh:'auto', dir:'column', gap:6, align:'center'}); S.rect(c, 80, h, {r:10, fill:G.raised(), stroke:S.line(0.28)}); S.text(c, h+' · '+n, {size:11, color:C.t2}); });
const ra = section('Corner radius');
const r3 = row(ra, 16);
[[8,'inner'],[10,'control'],[12,'card'],[16,'composer'],[20,'sheet']].forEach(([r,n]) => { const c = S.box(r3, {name:'radius-'+r, w:80, sh:'auto', dir:'column', gap:6, align:'center'}); S.rect(c, 80, 56, {r, fill:G.raised(), stroke:S.line(0.28)}); S.text(c, r+' · '+n, {size:11, color:C.t2}); });
const sp = section('Spacing');
const r4 = row(sp, 20);
[4,8,12,16,20,24].forEach(v => { const c = S.box(r4, {name:'space-'+v, w:40, sh:'auto', dir:'column', gap:6, align:'center'}); S.rect(c, v, 24, {r:2, fill:G.gloss()}); S.text(c, String(v), {size:11, color:C.t2}); });
return {id:B.id};

// ===== call 56 =====
const S = storage, C = S.C, G = S.G;
const f = penpot.root.children.find(c=>c.name==='Foundation · Tokens');
const M = S.box(null, {name:'Motion · Light sweep', x:-720, y:Math.round(f.y+f.height+80), w:640, sh:'auto', dir:'column', gap:24, p:32, r:20, fill:G.app(), stroke:S.line(0.14)});
S.text(M, 'Light sweep · left to right', {size:28, weight:600, ls:-0.8, lh:1.2});
const section = (t, spec) => { const s = S.box(M, {name:'section-'+t, sw:'fill', sh:'auto', dir:'column', gap:10}); S.text(s, t, {size:13, weight:600}); S.text(s, spec, {size:11, mono:true, color:C.t2, w:576, lh:1.5}); return S.box(s, {name:'keyframes', sw:'fill', sh:'auto', gap:12}); };
const frame = (row, pct) => { const c = S.box(row, {name:'frame-'+pct, w:135, sh:'auto', dir:'column', gap:6, align:'center'}); return c; };
const label = (c, pct) => S.text(c, pct, {size:10, mono:true, color:C.t3});
const pos = [['0%',-50],['33%',10],['66%',72],['100%',135]];
const r1 = section('1 · Primary button', 'translateX -100% → 300% · 900ms · cubic-bezier(.4,0,.2,1) · on hover, and every 6s on the main action');
pos.forEach(([p,x]) => { const c = frame(r1,p); const b = S.box(c, {name:'button', w:135, h:44, r:12, align:'center', justify:'center', fill:S.grad('v',[['#E4E4E8',0],['#D2D2D8',0.48],['#BDBDC5',0.52],['#AEAEB6',1]]), stroke:S.line(0.9)});
  S.text(b, 'Open chat', {size:13, weight:600, color:C.black}); const band = S.rect(b, 50, 44, {name:'light-sweep', fill:G.sweep(0.95)}); S.abs(band, x, 0); label(c,p); });
const r2 = section('2 · Status and suggestion cards', 'translateX -100% → 300% · 2400ms · ease-in-out · repeats every 4s while connected');
pos.forEach(([p,x]) => { const c = frame(r2,p); const b = S.box(c, {name:'card', w:135, h:72, r:12, p:12, align:'center', fill:G.card(), stroke:S.line(0.3)});
  S.text(b, 'Connected', {size:14, weight:600}); const band = S.rect(b, 56, 72, {name:'light-sweep', fill:G.sweep(0.16)}); S.abs(band, x, 0); label(c,p); });
const r3 = section('3 · Light line while the agent runs', '1px line, bright spot moves 0% → 100% · 1600ms · linear · loops until the turn ends');
[['0%',0.04],['33%',0.35],['66%',0.67],['100%',0.96]].forEach(([p,at]) => { const c = frame(r3,p); const t = S.box(c, {name:'track', w:135, h:12, align:'center', justify:'center', fill:S.solid('#000000'), r:6}); S.rect(t, 127, 2, {name:'light-line', r:1, fill:G.edge(1,at)}); label(c,p); });
const r4 = section('4 · Text shimmer', 'gradient position -100% → 100% · 1600ms · linear · running status and current step');
[['0%',0.04],['33%',0.35],['66%',0.67],['100%',0.96]].forEach(([p,at]) => { const c = frame(r4,p); S.text(c, 'Thinking…', {size:16, weight:600, fill:S.grad('h',[['#5C5C64',0],['#FFFFFF',at],['#5C5C64',1]])}); label(c,p); });
const rules = S.box(M, {name:'rules', sw:'fill', sh:'auto', dir:'column', gap:8, p:16, r:12, fill:S.solid('#000000'), stroke:S.line(0.14)});
S.text(rules, 'Sheet open: translateY 100% → 0 · 240ms · cubic-bezier(.2,.8,.2,1)\nOnly transform and opacity are animated\nprefers-reduced-motion: no sweep, no loop, static highlight', {size:11, mono:true, color:C.t2, w:544, lh:1.8});
return {id:M.id};

// ===== call 57 =====
const fix = {'#FFF → #C4C4CB':'white→grey','#232327 → #0C':'diagonal','#212125 → #14':'vertical','#1B1B1F → #09':'vertical','#777 → #FFF':'horizontal','white 0-95-0':'1px line'};
let n=0; for (const t of penpotUtils.findShapes(s=>s.type==='text', penpot.root)) if (fix[t.characters]) { t.characters = fix[t.characters]; n++; }
const issues = [];
const visit = (s, b) => { if (!s.children || s.type==='group') return;
  const flow = s.children.filter(c=>!(c.layoutChild && c.layoutChild.absolute));
  for (const c of flow) { const o = Math.max(s.x-c.x, c.x+c.width-(s.x+s.width), s.y-c.y, c.y+c.height-(s.y+s.height)); if (o>1.5) issues.push([b.name, s.name, c.name.slice(0,20), Math.round(o)]); }
  for (let i=0;i<flow.length;i++) for (let j=i+1;j<flow.length;j++) { const a=flow[i], c=flow[j]; if (Math.min(a.x+a.width,c.x+c.width)-Math.max(a.x,c.x)>1.5 && Math.min(a.y+a.height,c.y+c.height)-Math.max(a.y,c.y)>1.5) issues.push([b.name, s.name, a.name.slice(0,20), c.name.slice(0,20)]); }
  for (const c of s.children) visit(c,b); };
for (const b of penpot.root.children) visit(b,b);
const p3 = penpot.root.children.find(c=>c.name==='Popup · 03 Connecting');
const vi = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
return {n, issues: issues.slice(0,20), popup3: penpotUtils.findShapes(s=>s.type==='text', p3).map(t=>t.characters), p3size:[p3.width,p3.height],
  vietnamese: penpotUtils.findShapes(s=>s.type==='text' && vi.test(s.characters), penpot.root).map(t=>t.characters), total: penpot.root.children.length, boards: penpot.root.children.map(b=>b.name)};

// ===== call 58 =====
const pg = penpotUtils.getPages().find(p=>p.name==='Ewer · Mono Gloss v2');
await penpot.openPage(penpotUtils.getPageById(pg.id));
const out = [];
for (const b of penpot.currentPage.root.children.filter(s=>s.type==='board')) {
  const texts = [];
  const walk = s => { if (s.type==='text' && s.visible!==false) texts.push([Math.round(s.y-b.y), Math.round(s.x-b.x), s.characters.replace(/\n/g,' / ')]); (s.children||[]).forEach(walk); };
  walk(b);
  texts.sort((a,c)=>a[0]-c[0]||a[1]-c[1]);
  out.push(`## ${b.name} (${Math.round(b.width)}x${Math.round(b.height)}) ${b.id}\n` + texts.map(t=>t[2]).join(' | '));
}
return out.join('\n');