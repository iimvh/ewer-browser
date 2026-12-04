function chooseOption(wanted) {
  const select=this instanceof HTMLSelectElement?this:this.closest?.('select');
  if (!select) throw Error('Element is not a native <select>. Click it, then click the option.');
  if (select.disabled) throw Error('The select is disabled.');
  const norm=s=>s.replace(/\s+/g,' ').trim().toLowerCase(), want=norm(wanted), options=[...select.options];
  const byValue=options.find(o=>o.value===wanted);
  const option=byValue || options.find(o=>norm(o.label)===want) || options.find(o=>norm(o.label).includes(want));
  if (!option) throw Error('No option matches. Options: '+options.slice(0,40).map(o=>o.label.trim()).join(' | '));
  if (option.disabled) throw Error('That option is disabled.');
  const expected={label:option.label.trim(),value:option.value,byValue:!!byValue};
  option.selected=true;
  select.dispatchEvent(new Event('input',{bubbles:true}));
  select.dispatchEvent(new Event('change',{bubbles:true}));
  return expected;
}
