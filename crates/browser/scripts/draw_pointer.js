function drawPointer(x, y, options) {
  const {pulse = false, caption = ''} = options || {};
  // The unwrapped timer where page_work.js counts the page's timers, so these are not counted.
  const later = globalThis.__ewerWork?.later || setTimeout;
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
      .dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: #fff; }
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
    state = globalThis.__ewerCursor = {host, cursor, svg, ripple, tag, text};
  }
  clearTimeout(state.timeout);
  state.host.style.setProperty('visibility', 'visible', 'important');
  state.text.textContent = caption || 'Agent';
  state.tag.classList.remove('hidden');
  // The pointer jumps to the target: the action does not wait for it to travel there.
  state.cursor.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
  state.x = x; state.y = y;
  // Engines without Web Animations, such as Servo, show no press.
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches || typeof state.cursor.animate !== 'function';
  if (pulse && !reduced) {
    state.svg.classList.add('down');
    later(() => state.svg.classList.remove('down'), 130);
    state.ripple.animate([{opacity: .9, transform: 'scale(.3)'}, {opacity: 0, transform: 'scale(1.6)'}],
      {duration: 480, easing: 'ease-out'});
  }
  state.timeout = later(() => {
    state.tag.classList.add('hidden');
    state.timeout = later(() => state.host.style.setProperty('visibility', 'hidden', 'important'), 4000);
  }, 1800);
}
