import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';

export const baseCommit = 'f7e3644';
export const variants = ['B0', 'B1', 'B2', 'B3'];
export const digest = data => createHash('sha256').update(data).digest('hex');

function replace(source, before, after) {
  assert.equal(source.split(before).length, 2, 'Source transformation must match exactly once: ' + before.slice(0, 100));
  return source.replace(before, after);
}

const expansion = `function expandCollection(lock, press) {
  if (press === 'scroll') { window.scrollTo(0, document.documentElement.scrollHeight); return; }
  const clean = s => String(s ?? '').replace(/\\s+/g, ' ').trim();
  const root = lock?.path ? document.querySelector(lock.path) : document.body;
  const region = root?.closest('section,[role=region],main') ?? document.body;
  const more = [...region.querySelectorAll('button, a, [role=button]')].find(b => b.getClientRects().length > 0 && !b.disabled &&
    !b.closest('form, nav, header') && /^((load|show|view|see) )?more( (results|items|products|posts))?$/i.test(clean(b.innerText)) &&
    (!b.getAttribute('href') || b.getAttribute('href') === '#'));
  more?.click();
}
`;

export function sources(variant, {profile = false} = {}) {
  assert(variants.includes(variant));
  const original = name => execFileSync('git', ['show', baseCommit + ':apps/extension/src/background/' + name], {encoding: 'utf8'});
  let collect = original('collect.js'), actions = original('actions.js');
  if (variant !== 'B0') {
    actions = replace(actions, 'async function collect(tabId,state,args) {', expansion + '\nasync function collect(tabId,state,args) {');
    actions = replace(actions, "await evaluate(tabId,state,harvest,lock,found.more?'more':'scroll');", "await evaluate(tabId,state,expandCollection,lock,found.more?'more':'scroll');");
    actions = replace(actions, "const start=(await pageInfo(tabId,state)).url;", "const start=(await pageInfo(tabId,state)).url;\n  let observed=null;");
    actions = replace(actions, 'const found=await evaluate(tabId,state,harvest,lock);', 'const found=observed??await evaluate(tabId,state,harvest,lock);\n    observed=null;');
    actions = replace(actions, 'const added=merge(await evaluate(tabId,state,harvest,lock));', 'observed=await evaluate(tabId,state,harvest,lock);\n    const added=merge(observed);');
    collect = replace(collect,
      'const numbered = matched.map(r => [value(r), r]).filter(([v]) => v !== null).sort((a, b) => a[0] - b[0]);',
      `let numberedCount = 0, lowest = null, highest = null;
  for (const r of matched) {
    const v = value(r);
    if (v === null) continue;
    numberedCount++;
    if (lowest === null || v < lowest[0]) lowest = [v, r];
    if (highest === null || v >= highest[0]) highest = [v, r];
  }`);
    collect = replace(collect,
      "if (numbered.length > 1) lines.push('Lowest number: ' + shown(numbered[0][1]), 'Highest number: ' + shown(numbered.at(-1)[1]));",
      "if (numberedCount > 1) lines.push('Lowest number: ' + shown(lowest[1]), 'Highest number: ' + shown(highest[1]));");
  }
  if (variant === 'B2' || variant === 'B3') {
    collect = replace(collect, '  let members = [];', `  const path = element => {
    const parts = [];
    for (let e = element; e && e !== document.body; e = e.parentElement) {
      const tag = e.tagName.toLowerCase();
      const peers = [...e.parentElement.children].filter(s => s.tagName === e.tagName);
      parts.unshift(tag + ':nth-of-type(' + (peers.indexOf(e) + 1) + ')');
    }
    return 'body' + (parts.length ? ' > ' + parts.join(' > ') : '');
  };
  const regionOf = root => root?.closest('section,[role=region],main') ?? document.body;
  const headingOf = region => clean(region.querySelector('h1,h2,h3,h4')?.textContent);
  let selectedParent = null;
  let members = [];`);
    collect = replace(collect,
      'if (score > best) { best = score; lock = {child, parent: shape(parent)}; }',
      'if (score > best) { best = score; selectedParent = parent; lock = {child, parent: shape(parent)}; }');
    collect = replace(collect, '  let skipped = 0;', `  if (selectedParent) { lock.path = path(selectedParent); lock.heading = headingOf(regionOf(selectedParent)); }
  const root = lock ? document.querySelector(lock.path) : null;
  const region = regionOf(root);
  const scopeLost = !!lock && (!root || shape(root) !== lock.parent || headingOf(region) !== lock.heading);
  let skipped = 0;`);
    collect = replace(collect,
      "const siblings = [...document.querySelectorAll(tag)]\n      .filter(e => e.parentElement && shape(e.parentElement) === lock.parent && isRecord(e));",
      "const siblings = scopeLost ? [] : [...root.children].filter(e => e.tagName.toLowerCase() === tag && isRecord(e));");
    collect = replace(collect,
      'const risky = /(log-?out|sign-?out|delete|remove|checkout|cart|buy|pay|order|unsubscribe)/i;',
      `const actionToken = /^(logout|signout|delete|remove|checkout|cart|buy|pay|order|unsubscribe)$/i;
  const risky = a => {
    const tokens = decodeURIComponent(a.pathname).replace(/log-out|sign-out/gi, s => s.replace('-', '')).split(/[^a-z0-9]+/i);
    const query = [...new URL(a.href).searchParams].filter(([key]) => /^(action|do|cmd|operation)$/i.test(key));
    return tokens.some(t => actionToken.test(t)) || query.some(([, value]) => value.split(/[^a-z0-9]+/i).some(t => actionToken.test(t)));
  };`);
    collect = replace(collect,
      "const links = [...document.querySelectorAll('a[href]')].filter(a => visible(a) && !a.closest('form') &&\n    a.origin === location.origin && !risky.test(a.pathname + a.search) && a.href.split('#')[0] !== location.href.split('#')[0]);",
      "const offered = [...region.querySelectorAll('a[href]')].filter(a => visible(a) && !a.closest('form') &&\n    a.origin === location.origin && a.href.split('#')[0] !== location.href.split('#')[0]);\n  const links = offered.filter(a => !risky(a));\n  const rejected = offered.filter(a => risky(a) && (a.relList.contains('next') || /^next/i.test(clean(a.innerText)))).length;");
    collect = replace(collect, "const more = [...document.querySelectorAll('button, a, [role=button]')]", "const more = [...region.querySelectorAll('button, a, [role=button]')]");
    collect = replace(collect,
      'return {records, skipped, header, lock, next:',
      'return {records, skipped, header, lock, scopeLost, rejected, next:');
    actions = replace(actions, "merge(found);\n    if (!lock)", "merge(found);\n    if (found.scopeLost) { stop='the selected container changed'; break; }\n    if (!lock)");
    actions = replace(actions, "let skippedHere=0, skipped=0;", "let skippedHere=0, skipped=0, rejected=0;");
    actions = replace(actions, 'lock??=found.lock; header??=found.header; declared??=found.declared;', 'lock??=found.lock; header??=found.header; declared??=found.declared; rejected=Math.max(rejected,found.rejected??0);');
    actions = replace(actions, 'natural=true;\n      break;', "natural=rejected===0;\n      if (rejected) stop+='; a navigation option was rejected';\n      break;");
  }
  if (variant === 'B3') {
    actions = replace(actions, 'if (found.next) {', 'if (found.next && !found.more && quiet>=2) {');
    actions = replace(actions, 'pages++;\n      continue;', 'pages++; quiet=0;\n      continue;');
    actions = replace(actions, "if (++quiet>=(found.more?1:2)) {", "if (++quiet>=(found.more?1:2)) {\n      if (!found.more && observed.next) continue;");
  }
  actions = replace(actions, 'async function collect(tabId,state,args) {', `async function collect(tabId,state,args) {
  globalThis.__recordsTrace=null;
  let reads=0, harvestMilliseconds=0;
  const readHarvest=async (...input) => {
    reads++;
    ${profile ? 'const before=performance.now();' : ''}
    const result=await evaluate(tabId,state,harvest,...input);
    ${profile ? 'harvestMilliseconds+=performance.now()-before;' : ''}
    return result;
  };`);
  actions = actions.replaceAll('evaluate(tabId,state,harvest,lock', 'readHarvest(lock');
  actions = replace(actions, "return message('The tab is on the page where the list starts: '+start+'\\n'+summarize({records:all,header,pages,stop,natural,declared,set,skipped},args));",
    "const output=summarize({records:all,header,pages,stop,natural,declared,set,skipped},args);\n  globalThis.__recordsTrace={records:all,header,pages,stop,natural,declared,set,skipped,reads,harvestMilliseconds,output};\n  return message('The tab is on the page where the list starts: '+start+'\\n'+output);");
  if (profile) {
    const start = actions.indexOf('async function collect(tabId,state,args) {');
    const end = actions.indexOf('\nasync function runAction', start);
    assert(start >= 0 && end > start);
    let body = actions.slice(start, end);
    body = replace(body, 'globalThis.__recordsTrace=null;', `globalThis.__recordsTrace=null;
  const phases={};
  const timed=async (name, operation) => {
    const before=performance.now();
    try { return await operation(); }
    finally { phases[name]=(phases[name]??0)+performance.now()-before; }
  };`);
    body = body.replaceAll('await wait(500)', "await timed('fixedWait',()=>wait(500))")
      .replaceAll('await settle(tabId,state,since)', "await timed('settle',()=>settle(tabId,state,since))")
      .replaceAll('await navigateTo(tabId,found.next)', "await timed('navigation',()=>navigateTo(tabId,found.next))")
      .replaceAll('await navigateTo(tabId,start)', "await timed('restorationNavigation',()=>navigateTo(tabId,start))")
      .replace('reads,harvestMilliseconds,output}', 'reads,harvestMilliseconds,output,phases}');
    actions = actions.slice(0, start) + body + actions.slice(end);
  }
  return {collect, actions, hashes: {collect: digest(collect), actions: digest(actions)}};
}
