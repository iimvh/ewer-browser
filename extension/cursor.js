// Runs in the tab's isolated world (one cached world per document, so the overlay
// persists and the cursor glides from its previous position). Coordinates are viewport
// CSS pixels, the same system used by Input.dispatchMouseEvent.
// Each function is serialized with toString(), so it must be self-contained.
export function drawPointer(x, y, options) {
  const {pulse = false, caption = ''} = options || {};
  let state = globalThis.__ewerCursor;
  if (!state?.host.isConnected) {
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.setAttribute('data-ewer-browser-cursor', '');
    const rules = {
      all: 'initial', position: 'fixed', inset: '0', display: 'block', visibility: 'visible', opacity: '1',
      overflow: 'visible', 'pointer-events': 'none', 'z-index': '2147483647', contain: 'strict',
    };
    for (const [key, value] of Object.entries(rules)) host.style.setProperty(key, value, 'important');
    const shadow = host.attachShadow({mode: 'closed'});
    const style = document.createElement('style');
    style.textContent = `
      /* Black beside white, so each mark stays visible on any page. */
      :host { --ink: #0b0b0d; }
      * { box-sizing: border-box; }
      .cursor { position: absolute; left: 0; top: 0; will-change: transform; }
      .pointer { display: block; transform-origin: 3.3px 2.2px; transition: transform .12s ease;
        filter: drop-shadow(0 1.5px 1.5px rgba(0,0,0,.28)) drop-shadow(0 4px 10px rgba(0,0,0,.16)); }
      .pointer.down { transform: scale(.86); }
      .tag { position: absolute; left: 16px; top: 22px; display: flex; align-items: center; gap: 6px;
        max-width: 300px; padding: 4px 10px 4px 8px; border-radius: 999px;
        background: var(--ink); color: #fff; font: 500 12px/16px system-ui, -apple-system, "Segoe UI", sans-serif;
        letter-spacing: .1px; white-space: nowrap; box-shadow: 0 0 0 1.5px rgba(255,255,255,.9), 0 6px 16px rgba(0,0,0,.2);
        transform-origin: 0 0; transition: opacity .2s ease, transform .2s ease; }
      .tag.hidden { opacity: 0; transform: scale(.9); }
      .tag span { overflow: hidden; text-overflow: ellipsis; }
      .dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: #fff; animation: blink 1.2s ease-in-out infinite; }
      @keyframes blink { 50% { opacity: .35; } }
      .ripple { position: absolute; left: -14px; top: -14px; width: 28px; height: 28px; border-radius: 50%;
        background: rgba(128,128,128,.35); box-shadow: 0 0 0 2px #fff, 0 0 0 4px #000; opacity: 0; }
      @media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }`;
    const make = (tag, className) => { const e = document.createElement(tag); e.className = className; return e; };
    const cursor = make('div', 'cursor');
    const ripple = make('span', 'ripple');
    // The classic arrow, drawn on a 20x24 grid with its hot spot at (3,2).
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [key, value] of Object.entries({width: '22', height: '26.4', viewBox: '0 0 20 24', class: 'pointer'})) svg.setAttribute(key, value);
    svg.style.cssText = 'margin:-2.2px 0 0 -3.3px';
    const arrow = document.createElementNS(svg.namespaceURI, 'path');
    for (const [key, value] of Object.entries({
      d: 'M3 2 L3 19.2 L7.4 15.1 L10.3 21.6 L13.2 20.3 L10.4 13.9 L16.4 13.9 Z',
      fill: '#0b0b0d', stroke: '#fff', 'stroke-width': '1.6', 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
    })) arrow.setAttribute(key, value);
    svg.append(arrow);
    const tag = make('div', 'tag hidden'), dot = make('i', 'dot'), text = document.createElement('span');
    tag.append(dot, text);
    cursor.append(ripple, svg, tag);
    shadow.append(style, cursor);
    document.documentElement.append(host);
    state = globalThis.__ewerCursor = {host, cursor, svg, ripple, tag, text,
      x: Math.max(0, x - 80), y: Math.max(0, y - 30)};
  }
  clearTimeout(state.timeout);
  state.host.style.setProperty('visibility', 'visible', 'important');
  state.text.textContent = caption || 'Agent';
  state.tag.classList.remove('hidden');
  const move = (a, b) => 'translate3d(' + a + 'px,' + b + 'px,0)';
  const distance = Math.hypot(x - state.x, y - state.y);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const duration = reduced || distance < 2 ? 0 : Math.round(Math.min(320, 140 + distance / 5));
  state.cursor.style.transform = move(x, y);
  state.cursor.animate([{transform: move(state.x, state.y)}, {transform: move(x, y)}],
    {duration, easing: 'cubic-bezier(.3,.7,.2,1)'});
  if (pulse && !reduced) {
    setTimeout(() => {
      state.svg.classList.add('down');
      setTimeout(() => state.svg.classList.remove('down'), 130);
    }, duration);
    state.ripple.animate([{opacity: .9, transform: 'scale(.3)'}, {opacity: 0, transform: 'scale(1.6)'}],
      {delay: duration, duration: 480, easing: 'ease-out'});
  }
  state.x = x; state.y = y;
  state.timeout = setTimeout(() => {
    state.tag.classList.add('hidden');
    state.timeout = setTimeout(() => state.host.style.setProperty('visibility', 'hidden', 'important'), 4000);
  }, 1800);
  return duration;
}

// The page expires the indicator if Chrome cancels the debugger or the worker goes away.
export function showControlIndicator(lifetime) {
  let state = globalThis.__ewerControlIndicator;
  if (!state?.host.isConnected) {
    if (!document.documentElement) return;
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.setAttribute('data-ewer-browser-control', '');
    const rules = {
      all: 'initial', position: 'fixed', inset: '0', display: 'block', visibility: 'visible', opacity: '1',
      'pointer-events': 'none', 'z-index': '2147483647', contain: 'strict',
      'box-shadow': 'inset 0 0 0 2px #000, inset 0 0 0 4px #fff, inset 0 0 0 5px #000, '
        + 'inset 0 0 24px rgba(0,0,0,.34), inset 0 0 40px rgba(255,255,255,.4)',
    };
    for (const [key, value] of Object.entries(rules)) host.style.setProperty(key, value, 'important');
    const badge = document.createElement('div');
    badge.textContent = 'Ewer Browser is in control';
    badge.style.cssText = `position:absolute; top:0; left:50%; transform:translateX(-50%);
      box-sizing:border-box; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
      padding:8px 16px; border:1px solid #fff; border-top:0; border-radius:0 0 12px 12px;
      background:#0b0b0d; color:#fff; font:600 13px/18px system-ui,sans-serif; pointer-events:none;`;
    host.attachShadow({mode: 'closed'}).append(badge);
    document.documentElement.append(host);
    state = globalThis.__ewerControlIndicator = {host};
  }
  clearTimeout(state.timeout);
  state.timeout = setTimeout(() => state.host.remove(), lifetime);
}

export function removeOverlays() {
  for (const state of [globalThis.__ewerControlIndicator, globalThis.__ewerCursor]) {
    clearTimeout(state?.timeout);
    state?.host.remove();
  }
}

// Where a caption should appear when the action has no target of its own (keys, scrolling).
export function cursorPosition() {
  const state = globalThis.__ewerCursor;
  if (state?.host.isConnected) return {x: state.x, y: state.y};
  return {x: Math.floor(innerWidth * .52), y: Math.floor(innerHeight * .54)};
}

// Milliseconds since the DOM last changed; installs the observer on first call.
export function mutationAge() {
  let watch = globalThis.__ewerMutations;
  if (!watch) {
    watch = globalThis.__ewerMutations = {last: performance.now()};
    new MutationObserver(records => {
      const ours = n => n.matches?.('[data-ewer-browser-cursor], [data-ewer-browser-control]');
      if (records.some(r => !(ours(r.target) || r.type === 'childList' && [...r.addedNodes, ...r.removedNodes].every(ours)))) watch.last = performance.now();
    })
      .observe(document, {subtree: true, childList: true, attributes: true, characterData: true});
    return 0;
  }
  return performance.now() - watch.last;
}
