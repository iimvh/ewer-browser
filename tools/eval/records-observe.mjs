export function observeCollection(lock) {
  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const ignored = 'nav,header,footer,aside,script,style,noscript,select,svg';
  const visible = node => node.getClientRects().length > 0;
  const memory = globalThis.__ewerCollection ??= {document: crypto.randomUUID(), ids: new WeakMap(), active: new Map(), next: 0};
  memory.active.clear();
  const handle = node => {
    if (!node) return null;
    let id = memory.ids.get(node);
    if (!id) { id = ++memory.next; memory.ids.set(node, id); }
    memory.active.set(id, node);
    return id;
  };
  const path = node => {
    const parts = [];
    for (let e = node; e && e !== document.body; e = e.parentElement) {
      const peers = [...e.parentElement.children].filter(s => s.tagName === e.tagName);
      parts.unshift(e.tagName.toLowerCase() + ':nth-of-type(' + (peers.indexOf(e) + 1) + ')');
    }
    return 'body' + (parts.length ? ' > ' + parts.join(' > ') : '');
  };
  const shapeCache = new WeakMap(), textCache = new WeakMap();
  const text = e => {if (!textCache.has(e)) textCache.set(e, clean(e.innerText)); return textCache.get(e);};
  const shape = e => {
    if (!shapeCache.has(e)) shapeCache.set(e, e.tagName === 'TR' ? 'tr' : e.tagName.toLowerCase() + [...e.classList]
      .filter(c => !/^(active|selected|odd|even|first|last|hover)$/i.test(c)).sort().map(c => '.' + c).join(''));
    return shapeCache.get(e);
  };
  const owner = e => e.closest('section,[role=region],main') ?? document.body;
  const heading = e => clean(e.querySelector('h1,h2,h3,h4')?.textContent);
  const recordLike = e => visible(e) && !e.closest(ignored) &&
    (e.tagName === 'TR' ? !!e.querySelector(':scope > td') : !e.closest('table') &&
      (e.matches('li,article,div,section,[role=listitem],[role=row]') || e.parentElement.matches('ul,ol,dl,[role=list],[role=grid]')));
  let parents = [], root = null, region = document.querySelector('main') ?? document.body;
  let members = [], scopeLost = false, ambiguous = false;
  if (!lock) {
    const loading=[...region.querySelectorAll('[aria-busy=true],[role=progressbar]')].filter(e=>visible(e)&&!e.closest(ignored));
    if (loading.length===1) return {records:[],header:null,lock:null,root:handle(loading[0]),region:handle(owner(loading[0])),
      next:null,more:null,busy:true,scroll:null,logicalGap:false,statedSize:null,declared:null,
      scopeLost:false,ambiguous:false,rejected:0,skipped:0};
  }
  if (!lock) {
    const groups = [];
    for (const parent of [document.body, ...document.body.querySelectorAll('*')]) {
      if (!parent.children.length || parent.closest(ignored)) continue;
      const buckets = new Map();
      for (const child of parent.children) {
        if (!recordLike(child) || !text(child)) continue;
        const key = shape(child);
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(child);
      }
      for (const [child, nodes] of buckets) groups.push({child, parents: [parent], nodes,
        owner: owner(parent), parentShape: shape(parent), table: nodes[0].closest('table')});
    }
    const atomic = groups.filter(group => !group.nodes.some(node => groups.some(other =>
      other !== group && (other.nodes.length >= 2 || other.nodes[0].matches('li,article,tr,[role=listitem],[role=row]')) &&
      other.parents.some(parent => node.contains(parent)))));
    const merged = [];
    for (const group of atomic) {
      const found = merged.find(other => group.table ? other.table === group.table : !other.table &&
        other.owner === group.owner && other.child === group.child && other.parentShape === group.parentShape);
      if (found) { found.parents.push(...group.parents); found.nodes.push(...group.nodes); }
      else merged.push({...group, parents: [...group.parents], nodes: [...group.nodes]});
    }
    for (const group of merged) group.score = group.nodes.length * Math.min(200, group.nodes.reduce((n, e) => n + text(e).length, 0) / group.nodes.length);
    merged.sort((a, b) => b.score - a.score);
    const selected = merged[0];
    if (selected) {
      parents = selected.table ? [...selected.table.tBodies] : selected.parents;
      root = selected.table ?? (parents.length === 1 ? parents[0] : selected.owner);
      region = selected.owner;
      members = selected.nodes;
      ambiguous = merged.some(group => group !== selected && group.nodes.length >= 2 &&
        !root.contains(group.parents[0]) && !group.parents[0].contains(root));
      lock = {document: memory.document, paths: parents.map(path), handles: parents.map(handle),
        child: selected.child, parent: selected.parentShape, ownerPath: path(region), heading: heading(region),
        rootPath: path(root), rootHandle: handle(root), table: !!selected.table, ambiguous};
    }
  } else {
    try {
      parents = lock.paths.map(p => document.querySelector(p));
      root = document.querySelector(lock.rootPath);
      region = document.querySelector(lock.ownerPath);
      scopeLost = !root || !region || parents.some(p => !p) || heading(region) !== lock.heading;
      if (!scopeLost && lock.document === memory.document) {
        scopeLost = handle(root) !== lock.rootHandle || parents.some((p, i) => handle(p) !== lock.handles[i]);
      }
      if (!scopeLost) {
        const [tag, ...classes] = lock.child.split('.');
        const holders = lock.table ? [...root.tBodies] : parents;
        members = holders.flatMap(p => [...p.children]).filter(e => e.tagName.toLowerCase() === tag && classes.every(c => e.classList.contains(c)) && recordLike(e));
        lock = {...lock, document: memory.document, handles: parents.map(handle), rootHandle: handle(root)};
      }
      ambiguous = lock.ambiguous;
    } catch { scopeLost = true; }
  }
  region ??= document.querySelector('main') ?? document.body;
  const inside = e => !e.closest('aside,header,footer,form') && owner(e) === region;
  const actionWords = /^(logout|signout|delete|remove|checkout|cart|buy|pay|order|unsubscribe)$/i;
  const dangerous = a => {
    try {
      const url = new URL(a.href);
      const tokens = decodeURIComponent(url.pathname).replace(/log-out|sign-out/gi, s => s.replace('-', '')).split(/[^a-z0-9]+/i);
      if (tokens.some(t => actionWords.test(t))) return true;
      return [...url.searchParams].some(([key, value]) => actionWords.test(key) ||
        /^(action|do|cmd|operation)$/i.test(key) && actionWords.test(value.replace(/[^a-z0-9]/gi, '')));
    } catch { return true; }
  };
  const nextLike = a => a.relList.contains('next') || /^(next( page)?|older( posts)?)\s*(›|»|→|>)?$/i.test(text(a)) ||
    /^next( page)?$/i.test(a.getAttribute('aria-label') ?? '') || /^(›|»|→)$/.test(text(a));
  const offered = [...region.querySelectorAll('a[href]')].filter(a => visible(a) && inside(a) && a.origin === location.origin &&
    a.href.split('#')[0] !== location.href.split('#')[0] && nextLike(a));
  const allowed = offered.filter(a => !dangerous(a));
  allowed.sort((a, b) => Number(b.relList.contains('next')) - Number(a.relList.contains('next')));
  const next = allowed[0]?.href ?? null;
  const more = [...region.querySelectorAll('button,a,[role=button]')].find(e => visible(e) && inside(e) &&
    !e.disabled && e.getAttribute('aria-disabled') !== 'true' && /^((load|show|view|see) )?more( (results|items|products|posts))?$/i.test(text(e)) &&
    (!e.getAttribute('href') || e.getAttribute('href') === '#'));
  const busyNodes = [...region.querySelectorAll('[aria-busy=true],[role=progressbar]')].filter(e => visible(e) && inside(e) &&
    (!root || e.matches('[role=progressbar]') || root.contains(e) || e.contains(root)));
  if (region.matches('[aria-busy=true]')) busyNodes.push(region);
  const records = members.map(e => {
    const titles = [...e.querySelectorAll('[title]')].map(t => [clean(t.getAttribute('title')), text(t)])
      .filter(([title, value]) => title && value && title.length > value.length).map(([title]) => title);
    const position = Number(e.getAttribute('aria-posinset') ?? e.getAttribute('aria-rowindex')) || null;
    const size = Number(e.getAttribute('aria-setsize')) || null;
    return {text: text(e) + (titles.length ? ' [full: ' + titles.join('; ') + ']' : ''),
      cells: e.tagName === 'TR' ? [...e.cells].map(c => clean(c.innerText)) : null, position, size};
  }).filter(r => r.text);
  const table = lock?.table ? root : members[0]?.closest('table');
  const head = table && [...table.rows].find(r => r.querySelector(':scope > th') && !r.querySelector(':scope > td'));
  const header = head ? [...head.cells].map(c => clean(c.innerText)) : null;
  const ranges = [...clean(region.innerText).matchAll(/\b(?:showing\s+)?positions?\s+([\d,]+)\s*(?:to|through|[-–])\s*([\d,]+)(?:\s+of\s+([\d,]+))?/gi)];
  let rangeEvidence = false;
  if (ranges.length === 1 && records.length && records.every(r => r.position === null)) {
    const first=Number(ranges[0][1].replaceAll(',','')), last=Number(ranges[0][2].replaceAll(',',''));
    if (first>0 && last-first+1===records.length) {
      rangeEvidence=true;
      records.forEach((r,i)=>{r.position=first+i;r.size=ranges[0][3]?Number(ranges[0][3].replaceAll(',','')):null;});
    }
  }
  const sizes = new Set(records.map(r => r.size).filter(n => n > 0));
  const positions = records.map(r => r.position).filter(n => n > 0);
  const statedSize = sizes.size === 1 ? [...sizes][0] : null;
  const explicitScroll = !!root && /scroll.{0,30}(load|more|view)|infinite scroll/i.test(clean(region.innerText));
  let scrollNode = root;
  while (scrollNode && scrollNode !== document.body && !(scrollNode.scrollHeight > scrollNode.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(scrollNode).overflowY))) scrollNode = scrollNode.parentElement;
  const internalScroll = scrollNode && scrollNode !== document.body;
  const logicalGap = statedSize !== null && positions.length > 0 && Math.max(...positions) < statedSize;
  const scroll = !!root && (logicalGap || rangeEvidence || explicitScroll || internalScroll) ? handle(internalScroll ? scrollNode : document.scrollingElement) : null;
  const declaredMatch = clean(region.innerText).match(/\b(\d[\d,]*) (?:results?|items?)\b/i);
  return {records, header, lock, root: handle(root ?? busyNodes[0] ?? region), region: handle(region),
    next, more: handle(more), busy: busyNodes.length > 0, scroll, logicalGap, statedSize,
    declared: declaredMatch ? Number(declaredMatch[1].replaceAll(',', '')) : null,
    scopeLost, ambiguous, rejected: offered.length - allowed.length, skipped: 0};
}

export async function advanceCollection(observation, kind, milliseconds) {
  const memory = globalThis.__ewerCollection;
  const root = memory?.active.get(observation.root), region = memory?.active.get(observation.region);
  const target = memory?.active.get(kind === 'more' ? observation.more : observation.scroll);
  if (!root || !region || kind !== 'wait' && !target) return {status: 'lost', milliseconds: 0};
  const signature = () => root.innerText + '\n' + [...root.querySelectorAll('[aria-posinset],[aria-rowindex]')]
    .map(e => e.getAttribute('aria-posinset') ?? e.getAttribute('aria-rowindex')).join(',');
  const busy = () => region.matches('[aria-busy=true]') || [...region.querySelectorAll('[aria-busy=true],[role=progressbar]')]
    .some(e => e.getClientRects().length && !e.closest('aside,header,footer,form') &&
      (e.closest('section,[role=region],main')??document.body)===region &&
      (e.matches('[role=progressbar]') || root.contains(e) || e.contains(root)));
  const before = signature(), started = performance.now();
  return new Promise(resolve => {
    let finished = false;
    const finish = status => {
      if (finished) return;
      finished = true; observer.disconnect(); clearTimeout(timer);
      resolve({status, milliseconds: performance.now() - started});
    };
    const check = () => {
      if (!root.isConnected) return finish('lost');
      if (!busy() && (signature() !== before || kind === 'wait')) finish('changed');
    };
    const observer = new MutationObserver(check);
    observer.observe(region, {subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['aria-busy','aria-posinset','aria-rowindex','aria-setsize','disabled','aria-disabled','style']});
    const timer = setTimeout(() => finish('timeout'), milliseconds);
    if (kind === 'more') target.click();
    if (kind === 'scroll') {
      const documentScroll = target === document.scrollingElement;
      const height = documentScroll ? innerHeight : target.clientHeight;
      const beforeTop = target.scrollTop;
      target.scrollTop = Math.min(target.scrollHeight - height, beforeTop + Math.max(1, height * .75));
      if (target.scrollTop === beforeTop&&!busy()) finish('boundary');
      else requestAnimationFrame(()=>requestAnimationFrame(()=>{check();if(!busy())finish('moved');}));
    }
    check();
  });
}
