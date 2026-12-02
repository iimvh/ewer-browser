export async function collect(tabId,state,args) {
  globalThis.__recordsTrace=null;
  const started=Date.now(), deadline=started+36000, maxPages=args.max_pages||30;
  const all=[], visited=new Set(), unresolved=new Set();
  let lock=null, header=null, declared=null, pages=1, reads=0, stop='', here=new Map();
  let positioned=false, positionRows=new Map(), observations=0, positionUsable=true;
  const phases={harvest:0,advance:0,navigation:0,restoration:0};
  const read=async () => {
    const before=performance.now(); reads++;
    const found=await evaluate(tabId,state,observeCollection,lock);
    phases.harvest+=performance.now()-before;
    return found;
  };
  const useTextIdentity=()=>{
    const counts=new Map();
    for (const record of positionRows.values()) {
      const entry=counts.get(record.text)??{n:0,record}; entry.n++; counts.set(record.text,entry);
    }
    for (const [text,entry] of counts) if (entry.n>(here.get(text)?.n??0)) here.set(text,entry);
    positioned=false; positionRows.clear(); positionUsable=false;
  };
  const merge=found=>{
    if (!found.scopeLost&&found.lock) lock=found.lock;
    header??=found.header; declared??=found.declared;
    if (found.ambiguous) unresolved.add('multiple record sets');
    if (found.rejected) unresolved.add('rejected navigation');
    if (found.scopeLost) { unresolved.add('collection changed'); return; }
    const positions=found.records.map(r=>r.position);
    if (positions.some(p=>p>0)&&new Set(positions).size!==positions.length) {
      unresolved.add('nonunique logical positions'); useTextIdentity();
    }
    if (found.records.length && (positioned && positions.some(p=>!p) || here.size && positions.every(p=>p>0))) {
      unresolved.add('identity basis changed'); useTextIdentity();
    }
    if (positionUsable && found.records.length && found.records.every(r=>r.position>0)) {
      positioned=true;
      for (const r of found.records) {
        const previous=positionRows.get(r.position);
        if (previous && previous.text!==r.text) unresolved.add('logical position changed');
        else positionRows.set(r.position,r);
      }
    } else {
      const counts=new Map();
      for (const r of found.records) {
        const entry=counts.get(r.text)??{n:0,record:r};
        entry.n++; counts.set(r.text,entry);
      }
      for (const [text,entry] of counts) if (entry.n>(here.get(text)?.n??0)) here.set(text,entry);
    }
    observations++;
  };
  const flush=()=>{
    if (positioned) for (const [,r] of [...positionRows].sort((a,b)=>a[0]-b[0])) all.push({...r,page:pages});
    else for (const {n,record} of here.values()) for (let i=0;i<n;i++) all.push({...record,page:pages});
    here=new Map(); positionRows=new Map(); positioned=false; positionUsable=true;
  };
  await caption(tabId,state,'Collect items');
  await ready(tabId,state);
  const start=(await pageInfo(tabId,state)).url;
  visited.add(start);
  try {
    while (Date.now()<deadline) {
      if (state.signal?.aborted) throw Error('Browser control stopped.');
      const found=await read();
      merge(found);
      if (found.scopeLost) {stop='the selected collection changed'; break;}
      let kind=null;
      const covered=positioned && found.statedSize!==null && positionRows.size===found.statedSize &&
        [...positionRows.keys()].every(p=>p>=1&&p<=found.statedSize);
      if (found.busy) kind='wait';
      else if (found.more) kind='more';
      else if (found.scroll && !covered) kind='scroll';
      if (kind) {
        if (kind==='scroll'&&!positioned) unresolved.add('scroll occurrence identity');
        const before=performance.now();
        const progress=await evaluate(tabId,state,advanceCollection,found,kind,Math.max(1,Math.min(2500,deadline-Date.now())));
        phases.advance+=performance.now()-before;
        if (kind==='wait'&&!lock&&progress.status==='lost') continue;
        if (progress.status!=='changed'&&progress.status!=='moved') {
          unresolved.add(progress.status==='timeout'?'loading timeout':'unresolved scroll boundary');
          stop='local expansion '+progress.status;
          break;
        }
        continue;
      }
      if (!lock) {unresolved.add('no confirmed collection'); stop='no collection or supported loader'; break;}
      if (found.next) {
        if (pages>=maxPages) {stop='max_pages reached'; unresolved.add('page limit'); break;}
        if (visited.has(found.next)) {stop='pagination cycle'; unresolved.add('pagination cycle'); break;}
        visited.add(found.next); flush();
        const before=performance.now(), since=Date.now();
        const result=await navigateTo(tabId,found.next);
        await currentFrame(tabId,result.loaderId);
        await ready(tabId,state);
        phases.navigation+=performance.now()-before;
        pages++;
        continue;
      }
      stop='no supported continuation';
      unresolved.add('unobserved continuation is unknown');
      break;
    }
    if (!stop) {stop='time limit reached'; unresolved.add('time limit');}
    flush();
  } finally {
    if (visited.size>1) {
      const before=performance.now(), result=await navigateTo(tabId,start);
      await currentFrame(tabId,result.loaderId);
      await ready(tabId,state);
      phases.restoration+=performance.now()-before;
    }
    state.outline=null; state.last=null;
  }
  const set=lock ? lock.child+' inside '+lock.parent : 'unconfirmed';
  const output=summarize({records:all,header,pages,stop,natural:false,declared:null,set,skipped:0},args);
  globalThis.__recordsTrace={records:all,header,pages,stop,natural:false,declared,set,skipped:0,
    reads,observations,unresolved:[...unresolved],harvestMilliseconds:phases.harvest,phases,output};
  return message('The tab is on the page where the list starts: '+start+'\n'+output);
}
