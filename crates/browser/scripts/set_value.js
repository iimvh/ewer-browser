function setValue(value) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(this,value);
  if (this.value!==value) throw Error('The field rejected the requested value.');
  this.dispatchEvent(new Event('input',{bubbles:true}));
  this.dispatchEvent(new Event('change',{bubbles:true}));
}
