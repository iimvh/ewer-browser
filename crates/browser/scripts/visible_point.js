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
