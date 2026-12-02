import assert from 'node:assert/strict';
import {sources as previous, digest, baseCommit} from './records-status-variants.mjs';
export {digest, baseCommit};
export const variants = ['B5', 'B6'];

export function sources(variant) {
  const original = previous('B5');
  if (variant === 'B5') return original;
  assert.equal(variant, 'B6');
  let {collect, actions} = original;
  collect = collect.replaceAll('\r\n', '\n');
  actions = actions.replaceAll('\r\n', '\n');
  const edit = (before, after) => {
    assert.equal(collect.split(before).length, 2, 'Unique B6 observer transformation: ' + before);
    collect = collect.replace(before, after);
  };
  edit("  const owner = e => e.closest('section,[role=region],main') ?? document.body;", `
  // Collection nodes may own several presentation sections. An enclosing semantic
  // list provides an explicit grouping relation; shared CSS alone does not.
  const owner = e => {
    const local = e.closest('section,[role=region],main') ?? document.body;
    let enclosing = local.parentElement?.closest('ul,ol,[role=list],[role=grid],[role=table]');
    return enclosing && !enclosing.closest(ignored) ? enclosing : local;
  };`);
  edit("  const inside = e => !e.closest('aside,header,footer,form') && owner(e) === region;", `
  const ids = new Set([root, region, ...parents].filter(Boolean).map(e=>e.id).filter(Boolean));
  const explicit = e => {
    for (let n=e; n && n!==document.body; n=n.parentElement) {
      if ((n.getAttribute('aria-controls')??'').split(/\\s+/).some(id=>ids.has(id))) return true;
    }
    return false;
  };
  const outer = region.parentElement;
  const independent = outer && [...outer.querySelectorAll('article,li,tr,[role=row],[role=listitem]')]
    .some(e=>visible(e)&&!e.closest('aside,header,footer,form,nav')&&!region.contains(e));
  const relation = e => {
    if (e.closest('aside,header,footer,form')) return null;
    if (explicit(e)) return 'accessible-reference';
    if (owner(e)===region) return 'collection-region';
    if (outer && !independent && owner(e)===outer && !root?.contains(e)) return 'unique-shared-parent';
    return null;
  };
  const inside = e => !!relation(e);`);
  edit("const offered = [...region.querySelectorAll('a[href]')]", "const offered = [...document.querySelectorAll('a[href]')]");
  edit("  const next = allowed[0]?.href ?? null;", `
  const destinations=new Set(allowed.map(a=>a.href));
  if(destinations.size>1) ambiguous=true;
  const next = destinations.size===1 ? allowed[0].href : null;`);
  edit("const more = [...region.querySelectorAll('button,a,[role=button]')]", "const more = [...document.querySelectorAll('button,a,[role=button]')]");
  edit('cells: e.tagName ===', "positionScope: path(e.parentElement.closest('ul,ol,table,[role=list],[role=grid],[role=table]') ?? e.parentElement),\n      cells: e.tagName ===");
  edit('  const explicitScroll =', `
  // Unknown status wording warrants a bounded probe, not a completeness claim.
  // This deliberately pays observation cost on some static status messages.
  const terminalStatus=e=>/\\bno more\\b|\\bend of\\b|\\ball\\b.{0,70}\\b(shown|loaded|displayed)\\b|\\bcomplete\\b/i.test(e.innerText);
  const statusContinuation=statusNodes.some(e=>text(e)&&!loadingStatus(e)&&!terminalStatus(e)&&
    (root.compareDocumentPosition(e)&Node.DOCUMENT_POSITION_FOLLOWING));
  const explicitScroll =`);
  edit('logicalGap || rangeEvidence || explicitScroll || continuationMarker || internalScroll',
    'logicalGap || rangeEvidence || explicitScroll || continuationMarker || statusContinuation || internalScroll');
  edit('    next, more: handle(more), busy:', `
    ownership:{collection:path(root??region),groups:parents.map(path),
      controls:[...allowed,...(more?[more]:[])].map(e=>({path:path(e),evidence:relation(e)}))},
    statusContinuation,
    next, more: handle(more), busy:`);
  edit("      if (target.scrollTop === beforeTop&&!isBusy()) finish('boundary');", `
      if (target.scrollTop === beforeTop&&!isBusy()&&!observation.statusContinuation) finish('boundary');`);
  edit("if(!isBusy())finish('moved');", "if(!isBusy()&&!observation.statusContinuation)finish('moved');");

  const actionEdit = (before, after) => {
    assert.equal(actions.split(before).length, 2, 'Unique B6 controller transformation: ' + before);
    actions = actions.replace(before, after);
  };
  actionEdit('  const merge=found=>{', `
  const positionKey=r=>JSON.stringify([r.positionScope??'',r.position]);
  const merge=found=>{`);
  actionEdit('new Set(positions).size!==positions.length', 'new Set(found.records.map(positionKey)).size!==positions.length');
  actionEdit('positionRows.get(r.position)', 'positionRows.get(positionKey(r))');
  actionEdit('positionRows.set(r.position,r)', 'positionRows.set(positionKey(r),r)');
  actionEdit(`const covered=positioned && found.statedSize!==null && positionRows.size===found.statedSize &&
        [...positionRows.keys()].every(p=>p>=1&&p<=found.statedSize);`, `
      const scopes=new Map();
      for(const r of positionRows.values()){
        const scope=r.positionScope??'';
        if(!scopes.has(scope))scopes.set(scope,[]);
        scopes.get(scope).push(r);
      }
      const covered=positioned&&scopes.size>0&&[...scopes.values()].every(rows=>{
        const sizes=new Set(rows.map(r=>r.size));const size=rows[0].size;
        return sizes.size===1&&size>0&&rows.length===size&&rows.every(r=>r.position>=1&&r.position<=size);
      });`);
  actionEdit('[...positionRows].sort((a,b)=>a[0]-b[0])',
    "[...positionRows].sort((a,b)=>(a[1].positionScope??'').localeCompare(b[1].positionScope??'')||a[1].position-b[1].position)");
  return {collect, actions, hashes: {collect: digest(collect), actions: digest(actions)}};
}
