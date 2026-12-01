// SPIKE, throwaway. Gathers the items of a page's main list or table, across Next links,
// "Load more" buttons and infinite scrolling, then filters and counts them without the model.

// Runs in the page. Self-contained because it is serialized with toString().
// lock names the record set found on the first look, so a short last page still matches.
export function harvest(lock, press) {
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

const number = text => {
  const found = text.match(/[$£€]\s?(\d[\d,]*(?:\.\d+)?)/) || text.match(/(-?\d[\d,]*(?:\.\d+)?)/);
  return found ? Number(found[1].replace(/,/g, '')) : null;
};

// Filtering, counting and extremes. Pure, so it needs no page.
export function summarize({records, header, pages, stop, natural, declared, set, skipped}, args) {
  let column = -1;
  if (args.column !== undefined) {
    column = (header ?? []).findIndex(h => h.toLowerCase().includes(args.column.toLowerCase()));
    if (column < 0) throw Error('No column matches ' + JSON.stringify(args.column) + '. Columns: ' + (header?.join(' | ') ?? 'none, this is not a table'));
  }
  const value = r => number(column >= 0 ? r.cells?.[column] ?? '' : r.text);
  const needle = args.contains?.toLowerCase();
  const filtering = needle !== undefined || args.min !== undefined || args.max !== undefined;
  const matched = records.filter(r => {
    if (needle !== undefined && !r.text.toLowerCase().includes(needle)) return false;
    if (args.min === undefined && args.max === undefined) return true;
    const v = value(r);
    return v !== null && (args.min === undefined || v >= args.min) && (args.max === undefined || v <= args.max);
  });
  const completeness = declared !== null && declared === records.length ? 'proven: the count equals the total the page states (' + declared + ')'
    : declared !== null ? 'partial: the page states ' + declared + ' results'
    : natural ? 'likely: nothing on the page offers more items' : 'partial: stopped before the end';
  const lines = ['Collected ' + records.length + ' records from ' + pages + ' page(s).',
    'Stopped: ' + stop + '.', 'Completeness: ' + completeness + '.',
    'Record set: ' + set + '. First record: ' + JSON.stringify((records[0]?.text ?? '').slice(0, 200))];
  if (skipped) lines.push('Warning: ' + skipped + ' other elements beside these records have a different shape and were not counted.');
  if (header) lines.push('Columns: ' + header.join(' | '));
  if (filtering) {
    const perPage = new Map();
    for (const r of matched) perPage.set(r.page, (perPage.get(r.page) ?? 0) + 1);
    lines.push('Matched: ' + matched.length + ' of ' + records.length + '. Matched per page: ' +
      ([...perPage].map(([p, n]) => 'page ' + p + ': ' + n).join(', ') || 'none'));
  }
  const numbered = matched.map(r => [value(r), r]).filter(([v]) => v !== null).sort((a, b) => a[0] - b[0]);
  const shown = r => (r.cells ? r.cells.join(' | ') : r.text).slice(0, 220);
  if (numbered.length > 1) lines.push('Lowest number: ' + shown(numbered[0][1]), 'Highest number: ' + shown(numbered.at(-1)[1]));
  lines.push((filtering ? 'Matched records' : 'Records') + (matched.length > 60 ? ' (first 60; narrow with contains, column, min or max)' : '') + ':');
  matched.slice(0, 60).forEach((r, i) => lines.push((i + 1) + '. ' + shown(r)));
  return lines.join('\n');
}
