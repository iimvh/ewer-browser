()=>{
    if (!globalThis.__zicMutations) {
      const watch=globalThis.__zicMutations={last:performance.now()};
      new MutationObserver(records=>{
        const ours=n=>n.matches?.('[data-zic-cursor], [data-zic-control]');
        if (records.some(r=>!(ours(r.target) || r.type==='childList' && [...r.addedNodes,...r.removedNodes].every(ours)))) watch.last=performance.now();
      }).observe(document,{subtree:true,childList:true,attributes:true,characterData:true});
      // What the outline shows can also change without a DOM mutation: typed values, focus, hover
      // styles, and styles that a transition or animation applies over time.
      for (const type of ['input','change','focusin','focusout','mouseover','mouseout','transitionrun','transitionend',
        'transitioncancel','animationstart','animationiteration','animationend','animationcancel','resize','load'])
        addEventListener(type,()=>{ watch.last=performance.now(); },{capture:true,passive:true});
    }
    // The document observer does not see inside shadow roots, so watch the open ones too,
    // including any attached since the last look.
    const shadows=globalThis.__zicShadows||={seen:new WeakSet(),
      observer:new MutationObserver(()=>{ globalThis.__zicMutations.last=performance.now(); })};
    const visit=root=>{
      for (const element of root.querySelectorAll('*')) {
        const shadow=element.shadowRoot;
        if (!shadow) continue;
        if (!shadows.seen.has(shadow)) {
          shadows.seen.add(shadow);
          shadows.observer.observe(shadow,{subtree:true,childList:true,attributes:true,characterData:true});
          globalThis.__zicMutations.last=performance.now();
        }
        visit(shadow);
      }
    };
    visit(document);
    return {url:location.href,title:document.title,y:Math.round(scrollY),vh:innerHeight,
      height:Math.round(document.documentElement.scrollHeight),stamp:globalThis.__zicMutations.last};
  }
