function showControlIndicator(lifetime) {
  // The unwrapped timer where page_work.js counts the page's timers, so this one is not counted.
  const later = globalThis.__ewerWork?.later || setTimeout;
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
  state.timeout = later(() => state.host.remove(), lifetime);
}
