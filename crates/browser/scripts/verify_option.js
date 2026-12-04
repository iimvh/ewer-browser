function verifyOption(expected) {
  const select=this instanceof HTMLSelectElement?this:this.closest?.('select');
  if (!this.isConnected || !select?.isConnected || ![...select.selectedOptions].some(option=>option.value===expected.value && (expected.byValue || option.label.trim()===expected.label))) {
    throw Error('The select did not retain the requested option. Take another snapshot.');
  }
}
