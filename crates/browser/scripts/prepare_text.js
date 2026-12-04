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
