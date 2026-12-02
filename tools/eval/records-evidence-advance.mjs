export async function advanceTemplate(observation,kind,milliseconds){
  const memory=globalThis.__ewerCollection;
  const root=memory?.active.get(observation.root),region=memory?.active.get(observation.region);
  const target=memory?.active.get(kind==='more'?observation.more:observation.scroll);
  if(!root||!region||kind!=='wait'&&!target)return {status:'lost',milliseconds:0,unconfirmedMilliseconds:0};
  const members=()=>{
    if(!observation.lock)return [root];
    const [tag,...classes]=observation.lock.child.split('.');
    return observation.lock.handles.flatMap(id=>[...(memory.active.get(id)?.children??[])]).filter(e=>e.tagName.toLowerCase()===tag&&classes.every(c=>e.classList.contains(c)));
  };
  const signature=()=>members().map(e=>e.innerText+'\n'+(e.getAttribute('aria-posinset')??e.getAttribute('aria-rowindex')??'')).join('\n');
  const pending=()=>{
    const visible=e=>e.getClientRects().length&&!e.closest('aside,header,footer,form');
    const owned=e=>(e.closest('section,[role=region],main')??document.body)===region;
    return region.matches('[aria-busy=true]')||[...region.querySelectorAll('[aria-busy=true],[role=progressbar],[role=status]')].some(e=>visible(e)&&owned(e)&&
      (e.matches('[role=status]')?!members().some(m=>m.contains(e))&&declaredLoading(e.innerText):e.matches('[role=progressbar]')||root.contains(e)||e.contains(root)));
  };
  const before=signature(),started=performance.now();
  let moved=false,unconfirmedStarted=null,unconfirmedMilliseconds=0;
  const account=()=>{
    const now=performance.now();
    if(unconfirmedStarted!==null)unconfirmedMilliseconds+=now-unconfirmedStarted;
    unconfirmedStarted=kind==='scroll'&&milliseconds>0&&!pending()?now:null;
  };
  return new Promise(resolve=>{
    let finished=false,timer;
    const finish=status=>{
      if(finished)return;
      finished=true;account();observer.disconnect();clearTimeout(timer);
      resolve({status,moved,dataChanged:signature()!==before,busy:pending(),milliseconds:performance.now()-started,
        unconfirmedMilliseconds});
    };
    const check=()=>{
      if(!root.isConnected)return finish('lost');
      account();
      if(pending())return;
      if(signature()!==before)return finish('changed');
      if(kind==='wait')return finish('settled');
    };
    const observer=new MutationObserver(check);
    observer.observe(region,{subtree:true,childList:true,characterData:true,attributes:true,
      attributeFilter:['aria-busy','aria-posinset','aria-rowindex','aria-setsize','disabled','aria-disabled','style','hidden']});
    if(milliseconds>0||kind!=='scroll')timer=setTimeout(()=>finish(!root.isConnected?'lost':kind==='scroll'&&!pending()?(moved?'moved':'boundary'):'timeout'),Math.max(1,milliseconds));
    if(kind==='more')target.click();
    if(kind==='scroll'){
      const height=target===document.scrollingElement?innerHeight:target.clientHeight,beforeTop=target.scrollTop;
      target.scrollTop=Math.min(target.scrollHeight-height,beforeTop+Math.max(1,height*.75));
      moved=target.scrollTop!==beforeTop;
      account();
      if(!moved&&!pending()&&milliseconds===0)return finish('boundary');
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        check();
        if(!finished&&moved&&!pending())finish('moved');
        if(!finished&&milliseconds===0)finish(pending()?'pending':'boundary');
      }));
    }
    check();
  });
}
