function harvest(lock, press) {
  const skip = 'nav,header,footer,aside,script,style,noscript,select,svg';
  const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();
  const visible = e => e.getClientRects().length > 0;
  const shape = e => e.tagName === 'TR' ? 'tr' : e.tagName.toLowerCase() + [...e.classList]
    .filter(c => !/^(active|selected|odd|even|first|last|hover)$/i.test(c)).sort().map(c => '.' + c).join('');
  const isRecord = e => visible(e) && !(e.tagName === 'TR' && !e.querySelector(':scope > td'));
  const fits = (e, child) => {
    const [tag, ...classes] = child.split('.');
    return e.tagName.toLowerCase() === tag && classes.every(c => e.classList.contains(c));
  };
  let members = [];
  if (!lock) {
    let best = 0;
    for (const parent of [document.body, ...document.body.querySelectorAll('*')]) {
      if (parent.children.length < 3 || parent.closest(skip)) continue;
      const groups = new Map();
      for (const child of parent.children) {
        if (child.matches(skip) || !isRecord(child)) continue;
        const key = shape(child);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(child);
      }
      for (const [child, group] of groups) {
        if (group.length < 3) continue;
        const mean = group.reduce((sum, e) => sum + clean(e.innerText).length, 0) / group.length;
        const score = group.length * Math.min(200, mean);
        if (score > best) { best = score; lock = {child, parent: shape(parent)}; }
      }
    }
  }
  let skipped = 0;
  if (lock) {
    const tag = lock.child.split('.')[0];
    const siblings = [...document.querySelectorAll(tag)]
      .filter(e => e.parentElement && shape(e.parentElement) === lock.parent && isRecord(e));
    members = siblings.filter(e => fits(e, lock.child));
    // A table is one record set. Other tables on the page share its shape.
    if (tag === 'tr' && members.length) {
      const bodies = new Map();
      for (const row of members) bodies.set(row.parentElement, (bodies.get(row.parentElement) ?? 0) + 1);
      const largest = [...bodies].sort((a, b) => b[1] - a[1])[0][0];
      members = members.filter(row => row.parentElement === largest);
    }
    // Only containers that hold records count, so look-alikes elsewhere do not raise a warning.
    const holders = new Set(members.map(e => e.parentElement));
    skipped = siblings.filter(e => holders.has(e.parentElement) && !fits(e, lock.child)).length;
  }
  const records = members.map(e => {
    // A shortened label often keeps its full text in the title attribute.
    const titles = [...e.querySelectorAll('[title]')].map(t => [clean(t.getAttribute('title')), clean(t.innerText)])
      .filter(([title, text]) => title && text && title.length > text.length).map(([title]) => title);
    return {text: clean(e.innerText) + (titles.length ? ' [full: ' + titles.join('; ') + ']' : ''),
      cells: e.tagName === 'TR' ? [...e.cells].map(c => clean(c.innerText)) : null};
  }).filter(r => r.text);
  const table = members[0]?.closest('table');
  const headRow = table && [...table.rows].filter(r => r.querySelector(':scope > th') && !r.querySelector(':scope > td')).at(0);
  const header = headRow ? [...headRow.cells].map(c => clean(c.innerText)) : null;

  const risky = /(log-?out|sign-?out|delete|remove|checkout|cart|buy|pay|order|unsubscribe)/i;
  const links = [...document.querySelectorAll('a[href]')].filter(a => visible(a) && !a.closest('form') &&
    a.origin === location.origin && !risky.test(a.pathname + a.search) && a.href.split('#')[0] !== location.href.split('#')[0]);
  const next = links.find(a => a.relList.contains('next'))
    || links.find(a => /^(next( page)?|older( posts)?)\s*(›|»|→|>)?$/i.test(clean(a.innerText)) || /^next( page)?$/i.test(a.getAttribute('aria-label') || ''))
    || links.find(a => /^(›|»|→)$/.test(clean(a.innerText)))
    || links.find(a => /^more$/i.test(clean(a.innerText)) && a.pathname === location.pathname);
  const more = [...document.querySelectorAll('button, a, [role=button]')].find(b => visible(b) && !b.disabled &&
    !b.closest('form, nav, header') && /^((load|show|view|see) )?more( (results|items|products|posts))?$/i.test(clean(b.innerText)) &&
    (!b.getAttribute('href') || b.getAttribute('href') === '#'));
  if (press === 'more') more?.click();
  if (press === 'scroll') window.scrollTo(0, document.documentElement.scrollHeight);
  const declared = clean(document.body.innerText).match(/\b(\d[\d,]*) results?\b/i);
  return {records, skipped, header, lock, next: next?.href ?? null, more: !!more,
    declared: declared ? Number(declared[1].replace(/,/g, '')) : null};
}
