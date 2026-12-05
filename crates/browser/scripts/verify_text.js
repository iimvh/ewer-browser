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
      await new Promise(resolve=>(globalThis.__ewerWork?.later||setTimeout)(resolve,0));
      if (!this.isConnected || this.innerHTML!==markup) throw Error('The editable field changed during verification. Take another snapshot.');
      if (submit && this.getRootNode().activeElement!==this) throw Error('The field lost focus. The form was not submitted.');
    } finally {
      document.removeEventListener('selectionchange',changed);
    }
  }
  if (actual!==value) throw Error('The field did not retain the requested value. Take another snapshot.');
}
