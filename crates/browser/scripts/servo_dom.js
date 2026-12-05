// Servo has no accessibility or DOM protocol, so for it the page describes itself: this installs
// globalThis.__ewer once per document and returns nothing.
//
// __ewer.id(el)        the element's id, assigned on first sight and kept for the document
// __ewer.node(id)      the element with that id, or null once it is gone
// __ewer.call(id, f, args)  f applied to the element as `this`, as Chrome's callFunctionOn does
// __ewer.tree()        JSON of {nodes, top, pointers, gestures}: nodes in the shape of Chrome's
//                      Accessibility.getFullAXTree, with ids as backendDOMNodeId, and the layout
//                      facts the outline needs, keyed by the same ids
(() => {
  if (globalThis.__ewer && globalThis.__ewer.document === document) return;
  const ids = new WeakMap();
  const refs = new Map();
  let next = 1;
  const id = el => {
    let n = ids.get(el);
    if (n === undefined) {
      n = next++;
      ids.set(el, n);
      refs.set(n, typeof WeakRef === 'function' ? new WeakRef(el) : {deref: () => el});
    }
    return n;
  };
  const node = n => {
    const ref = refs.get(n);
    const el = ref && ref.deref();
    if (!el || !el.isConnected) { refs.delete(n); return null; }
    return el;
  };
  const call = (n, source, args) => {
    const el = node(n);
    if (!el) throw new Error('The element is no longer on the page.');
    return (0, eval)('(' + source + ')').apply(el, args || []);
  };

  const squash = s => (s || '').replace(/\s+/g, ' ').trim();
  // Most elements have no attributes, and each DOM call costs in Servo, so one check per element
  // and per tree answers every attribute lookup on them.
  const bare = new Map();
  const attr = (el, name) => {
    let none = bare.get(el);
    if (none === undefined) { none = !el.hasAttributes(); bare.set(el, none); }
    return none ? null : el.getAttribute(name);
  };
  let active = null;
  const tags = new Map();
  const lower = el => {
    let tag = tags.get(el);
    if (tag === undefined) { tag = el.localName; tags.set(el, tag); }
    return tag;
  };
  const INPUT_ROLES = {
    button: 'button', submit: 'button', reset: 'button', image: 'button', checkbox: 'checkbox', radio: 'radio',
    range: 'slider', number: 'spinbutton', search: 'searchbox', color: 'ColorWell', date: 'Date',
    'datetime-local': 'DateTime', time: 'InputTime', file: 'button',
  };
  const TAG_ROLES = {
    button: 'button', select: 'combobox', option: 'option', textarea: 'textbox', nav: 'navigation', main: 'main',
    aside: 'complementary', article: 'article', ul: 'list', ol: 'list', menu: 'list', li: 'listitem',
    table: 'table', tr: 'row', td: 'cell', th: 'columnheader', figure: 'figure', dialog: 'dialog', p: 'paragraph',
    blockquote: 'blockquote', strong: 'strong', b: 'strong', em: 'emphasis', i: 'emphasis', code: 'code',
    mark: 'mark', sup: 'superscript', sub: 'subscript', time: 'time', abbr: 'Abbr', details: 'group',
    summary: 'DisclosureTriangle', label: 'LabelText', iframe: 'Iframe', fieldset: 'group', progress: 'progressbar',
    hr: 'separator', caption: 'caption', dd: 'definition', dt: 'term', search: 'search', meter: 'meter',
    optgroup: 'group', output: 'status', legend: 'legend', figcaption: 'Figcaption',
  };
  const LANDMARK_SCOPES = 'article,aside,main,nav,section';
  const FROM_CONTENT = new Set([
    'button', 'link', 'heading', 'option', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'cell',
    'columnheader', 'rowheader', 'checkbox', 'radio', 'switch', 'treeitem', 'DisclosureTriangle', 'tooltip',
    'caption', 'legend', 'Figcaption', 'LabelText', 'term',
  ]);

  function role(el) {
    const explicit = (attr(el, 'role') || '').trim().split(/\s+/)[0];
    if (explicit && explicit !== 'presentation' && explicit !== 'none') return explicit;
    if (explicit) return 'none';
    const tag = lower(el);
    if (/^h[1-6]$/.test(tag)) return 'heading';
    if (tag === 'a' || tag === 'area') return (attr(el, 'href') !== null) ? 'link' : 'generic';
    if (tag === 'input') {
      const type = (attr(el, 'type') || 'text').toLowerCase();
      if (type === 'hidden') return 'none';
      if (INPUT_ROLES[type]) return INPUT_ROLES[type];
      return (attr(el, 'list') !== null) ? 'combobox' : 'textbox';
    }
    if (tag === 'select' && (el.multiple || el.size > 1)) return 'listbox';
    if (tag === 'img') return attr(el, 'alt') === '' ? 'none' : 'image';
    if (tag === 'svg') return el.querySelector('title') || (attr(el, 'aria-label') !== null) ? 'image' : 'none';
    if (tag === 'header' && !el.closest(LANDMARK_SCOPES)) return 'banner';
    if (tag === 'footer' && !el.closest(LANDMARK_SCOPES)) return 'contentinfo';
    if (tag === 'section') return labelled(el) ? 'region' : 'generic';
    if (tag === 'form') return labelled(el) ? 'form' : 'generic';
    if (tag === 'th' && el.closest('tbody') && !el.closest('thead')) return 'rowheader';
    if (el.isContentEditable && !(el.parentElement && el.parentElement.isContentEditable)) return 'textbox';
    return TAG_ROLES[tag] || 'generic';
  }

  const labelled = el => (attr(el, 'aria-label') !== null) || (attr(el, 'aria-labelledby') !== null) || (attr(el, 'title') !== null);

  /// Text an element shows, without hidden parts, as names from content are computed.
  function textOf(el, depth) {
    if (depth > 12) return '';
    let out = '';
    for (const child of childrenOf(el)) {
      if (child.nodeType === 3) out += child.data;
      else if (child.nodeType === 1 && !hidden(child)) {
        const tag = lower(child);
        if (tag === 'img') out += ' ' + (attr(child, 'alt') || '') + ' ';
        // A label names the control inside it; the control's own value is not part of the name.
        else if (tag === 'select' || tag === 'input' || tag === 'textarea') out += ' ';
        else if ((attr(child, 'aria-label') !== null)) out += ' ' + attr(child, 'aria-label') + ' ';
        else if (tag !== 'script' && tag !== 'style') {
          const block = /^(div|p|li|br|tr|td|th|h[1-6])$/.test(tag);
          out += (block ? ' ' : '') + textOf(child, depth + 1) + (block ? ' ' : '');
        }
      }
    }
    return out;
  }

  function byIds(list) {
    return squash(list.split(/\s+/).map(i => document.getElementById(i)).filter(Boolean)
      .map(e => attr(e, 'aria-label') || textOf(e, 0)).join(' '));
  }

  function name(el, r) {
    const by = attr(el, 'aria-labelledby');
    if (by) { const n = byIds(by); if (n) return n; }
    const aria = squash(attr(el, 'aria-label'));
    if (aria) return aria;
    const tag = lower(el);
    if (tag === 'input' || tag === 'select' || tag === 'textarea' || tag === 'meter' || tag === 'progress') {
      const type = (attr(el, 'type') || '').toLowerCase();
      if (tag === 'input' && ['button', 'submit', 'reset'].includes(type)) {
        return el.value || (type === 'submit' ? 'Submit' : type === 'reset' ? 'Reset' : '');
      }
      if (tag === 'input' && type === 'image') return squash(attr(el, 'alt') || attr(el, 'value') || 'Submit');
      const labels = el.labels ? [...el.labels] : [];
      const text = squash(labels.map(l => textOf(l, 0)).join(' '));
      if (text) return text;
    }
    if (tag === 'img' || tag === 'area') { const alt = squash(attr(el, 'alt')); if (alt) return alt; }
    if (tag === 'svg') { const t = el.querySelector('title'); if (t) return squash(t.textContent); }
    if (tag === 'fieldset') { const l = el.querySelector(':scope > legend'); if (l) return squash(textOf(l, 0)); }
    if (tag === 'figure') { const c = el.querySelector(':scope > figcaption'); if (c) return squash(textOf(c, 0)); }
    if (tag === 'table') { const c = el.querySelector(':scope > caption'); if (c) return squash(textOf(c, 0)); }
    if (FROM_CONTENT.has(r)) { const t = squash(textOf(el, 0)); if (t) return t; }
    const title = squash(attr(el, 'title'));
    if (title) return title;
    if (r === 'textbox' || r === 'searchbox' || r === 'combobox') return squash(attr(el, 'placeholder'));
    return '';
  }

  // In Servo each read of a computed style property is a round trip to layout, so every value
  // is read once per element and per tree.
  const styles = new Map();
  const style = el => {
    let s = styles.get(el);
    if (!s) {
      const live = getComputedStyle(el);
      s = {display: live.display, visibility: live.visibility, cursor: live.cursor, live};
      styles.set(el, s);
    }
    return s;
  };
  function hidden(el) {
    // The hidden attribute needs no check of its own: it hides through display, unless the page
    // overrides that, and then the element shows in Chrome too.
    if (attr(el, 'aria-hidden') === 'true' || attr(el, 'inert') !== null) return true;
    const tag = lower(el);
    if (tag === 'script' || tag === 'style' || tag === 'template' || tag === 'noscript' || tag === 'head') return true;
    const s = style(el);
    return s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse';
  }

  function childrenOf(el) {
    if (el.shadowRoot) return el.shadowRoot.childNodes;
    if (lower(el) === 'slot') {
      const assigned = el.assignedNodes({flatten: true});
      return assigned.length ? assigned : el.childNodes;
    }
    if (lower(el) === 'iframe') return [];
    return el.childNodes;
  }

  const prop = (props, key, value) => props.push({name: key, value: {type: typeof value === 'number' ? 'integer' : 'boolean', value}});
  const tristate = v => v === 'true' ? true : v === 'mixed' ? 'mixed' : v === 'false' ? false : undefined;

  function properties(el, r) {
    const props = [];
    const focusable = el.tabIndex >= 0 && !el.disabled;
    if (focusable) prop(props, 'focusable', true);
    if (active === el || (el.shadowRoot && el.shadowRoot.activeElement)) prop(props, 'focused', true);
    const checked = tristate(attr(el, 'aria-checked')) ??
      ((r === 'checkbox' || r === 'radio' || r === 'switch') && 'checked' in el ? el.checked : undefined);
    if (checked !== undefined) prop(props, 'checked', checked);
    const expanded = tristate(attr(el, 'aria-expanded')) ?? (lower(el) === 'details' ? el.open : undefined);
    if (expanded !== undefined) prop(props, 'expanded', expanded);
    const selected = tristate(attr(el, 'aria-selected')) ?? (lower(el) === 'option' ? el.selected : undefined);
    if (selected) prop(props, 'selected', true);
    const pressed = tristate(attr(el, 'aria-pressed'));
    if (pressed !== undefined) prop(props, 'pressed', pressed);
    if (el.disabled || attr(el, 'aria-disabled') === 'true') prop(props, 'disabled', true);
    if (el.required || attr(el, 'aria-required') === 'true') prop(props, 'required', true);
    const invalid = attr(el, 'aria-invalid');
    if (invalid && invalid !== 'false') prop(props, 'invalid', true);
    if (r === 'heading') {
      const level = Number(attr(el, 'aria-level')) || Number((/^h([1-6])$/.exec(lower(el)) || [])[1]) || 2;
      prop(props, 'level', level);
    }
    return props;
  }

  function value(el, r) {
    const tag = lower(el);
    if (tag === 'select') {
      const o = el.selectedOptions && el.selectedOptions[0];
      return o ? squash(o.label || o.textContent) : '';
    }
    if (tag === 'textarea') return el.value;
    if (tag === 'input') {
      const type = (attr(el, 'type') || 'text').toLowerCase();
      if (['button', 'submit', 'reset', 'image', 'checkbox', 'radio', 'file'].includes(type)) return '';
      return type === 'password' ? '•'.repeat(el.value.length) : el.value;
    }
    if (r === 'textbox' && el.isContentEditable) return squash(el.innerText);
    const now = attr(el, 'aria-valuetext') || attr(el, 'aria-valuenow');
    return now || '';
  }

  const hex = colour => {
    const m = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(colour || '');
    if (!m || (m[4] !== undefined && Number(m[4]) <= 0)) return '';
    return '#' + [m[1], m[2], m[3]].map(c => Number(c).toString(16).padStart(2, '0')).join('');
  };
  function pointerLabel(el) {
    for (const a of ['aria-label', 'title', 'data-tooltip', 'alt']) {
      const v = squash(attr(el, a)).slice(0, 160);
      if (v) return v;
    }
    const own = squash(textOf(el, 0)).slice(0, 160);
    if (own) return own;
    let up = el.parentElement;
    for (let i = 0; i < 3 && up; i++, up = up.parentElement) {
      const near = squash(textOf(up, 0)).slice(0, 60);
      if (near) return near;
    }
    return hex(style(el).live.backgroundColor);
  }
  const gesturesOf = el => {
    const kinds = [];
    if (el.onclick || (attr(el, 'onclick') !== null)) kinds.push('click');
    if (el.ondblclick || (attr(el, 'ondblclick') !== null)) kinds.push('dblclick');
    if (el.oncontextmenu || (attr(el, 'oncontextmenu') !== null)) kinds.push('context');
    const added = __ewer.listened && __ewer.listened.get(el);
    if (added) for (const k of added) if (!kinds.includes(k)) kinds.push(k);
    return kinds.join(',');
  };

  function tree() {
    styles.clear();
    bare.clear();
    tags.clear();
    active = document.activeElement;
    const nodes = [];
    const top = {};
    const pointers = {};
    const gestures = {};
    const root = {nodeId: '0', role: {value: 'RootWebArea'}, name: {value: document.title}, childIds: []};
    nodes.push(root);
    const sy = scrollY;
    let textIds = 0;

    function visitChildren(el, parent, parentPointer) {
      for (const child of childrenOf(el)) visit(child, parent, parentPointer);
    }
    function visit(n, parent, parentPointer) {
      if (n.nodeType === 3) {
        const text = squash(n.data);
        if (!text) return;
        const nodeId = 't' + (++textIds);
        parent.childIds.push(nodeId);
        nodes.push({nodeId, parentId: parent.nodeId, role: {value: 'StaticText'}, name: {value: text}, childIds: []});
        return;
      }
      if (n.nodeType !== 1 || hidden(n)) return;
      const s = style(n);
      const r = role(n);
      const backend = id(n);
      const box = n.getBoundingClientRect();
      if (box.width > 0 || box.height > 0) top[backend] = box.top + sy;
      const isPointer = s.cursor === 'pointer';
      const kinds = gesturesOf(n);
      if (kinds) gestures[backend] = kinds;
      if ((isPointer && !parentPointer) || kinds) pointers[backend] = pointerLabel(n);
      if (s.display === 'contents' || r === 'none') {
        visitChildren(n, parent, isPointer);
        return;
      }
      const nodeId = String(backend);
      const entry = {
        nodeId, parentId: parent.nodeId, backendDOMNodeId: backend, role: {value: r}, name: {value: name(n, r)},
        properties: properties(n, r), childIds: [],
      };
      if (r === 'generic') entry.ignored = true;
      const v = value(n, r);
      if (v) entry.value = {type: 'string', value: v};
      parent.childIds.push(nodeId);
      nodes.push(entry);
      visitChildren(n, entry, isPointer);
    }
    if (document.body) visitChildren(document.body, root, false);
    return JSON.stringify({nodes, top, pointers, gestures});
  }

  globalThis.__ewer = {document, id, node, call, tree, listened: globalThis.__ewer && globalThis.__ewer.listened};
})();
