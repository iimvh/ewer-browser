// Run in the page itself, with the command line API on: finds the elements that react to a click, a
// double click or a right click through listeners the accessibility tree never shows. The result is an
// array of those elements with the gestures in its `kinds` property.
(() => {
  const gestures = {click: 'click', mousedown: 'click', mouseup: 'click', pointerdown: 'click', pointerup: 'click', touchstart: 'click', dblclick: 'dblclick', contextmenu: 'context'};
  const framework = {onClick: 'click', onMouseDown: 'click', onPointerDown: 'click', onDoubleClick: 'dblclick', onContextMenu: 'context'};
  const skip = new Set(['HTML', 'HEAD', 'BODY', 'SCRIPT', 'STYLE', 'META', 'LINK', 'NOSCRIPT', 'TITLE']);
  const found = [], kinds = [];
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT);
  for (let el = walker.currentNode; el && found.length < 400; el = walker.nextNode()) {
    if (skip.has(el.tagName)) continue;
    const seen = new Set();
    try {
      const listeners = getEventListeners(el);
      for (const type in listeners) if (listeners[type].length && gestures[type]) seen.add(gestures[type]);
    } catch (e) {}
    for (const key of Object.keys(el)) {
      const props = key.startsWith('__reactProps$') ? el[key] : key === '_vei' ? el[key] : null;
      if (props) for (const name in framework) if (props[name]) seen.add(framework[name]);
    }
    if (el.getAttribute('onclick')) seen.add('click');
    if (el.getAttribute('ondblclick')) seen.add('dblclick');
    if (seen.size && el.getClientRects().length) { found.push(el); kinds.push([...seen].join(',')); }
  }
  found.kinds = kinds;
  return found;
})()
