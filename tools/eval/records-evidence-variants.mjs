import assert from 'node:assert/strict';
import {sources as previous,digest} from './records-ablation-variants.mjs';
import {scrollInstruction,loadingDeclaration,decideContinuation,activationBudget} from './records-continuation.mjs';
import {advanceTemplate} from './records-evidence-advance.mjs';
export {digest};
export const variants=['S','E0','E1500'];
export function sources(variant){
  assert(variants.includes(variant));
  if(variant==='S')return previous('S');
  let {collect,actions}=previous('S');
  const edit=(source,before,after)=>{
    assert.equal(source.split(before).length,2,'Evidence transformation: '+before);
    return source.replace(before,after);
  };
  collect=edit(collect,'export function observeCollection(lock) {','export function observeCollection(lock) {\n  const declaredLoading='+loadingDeclaration.toString()+';');
  collect=edit(collect,'  const loadingStatus=e=>/\\b(loading|fetching|updating|please wait)\\b/i.test(e.innerText);','  const loadingStatus=e=>declaredLoading(e.innerText);');
  collect=edit(collect,'  busyNodes.push(...statusNodes.filter(loadingStatus));','');
  const begin=collect.indexOf('  const continuationMarker='),end=collect.indexOf('  const declaredMatch =',begin);
  assert(begin>=0&&end>begin);
  collect=collect.slice(0,begin)+`
  const classify=${scrollInstruction.toString()};
  const cues=[...region.querySelectorAll('p,[role=status]')].filter(e=>visible(e)&&inside(e)&&!members.some(m=>m.contains(e)));
  busyNodes.push(...cues.filter(e=>e.matches('[role=status]')&&loadingStatus(e)));
  const instructions=cues.map(e=>classify(e.innerText)).filter(Boolean);
  let scrollNode=root;
  while(scrollNode&&scrollNode!==document.body&&!(scrollNode.scrollHeight>scrollNode.clientHeight+2&&/auto|scroll/.test(getComputedStyle(scrollNode).overflowY)))scrollNode=scrollNode.parentElement;
  const internalScroll=scrollNode&&scrollNode!==document.body;
  const logicalGap=statedSize!==null&&positions.length>0&&Math.max(...positions)<statedSize;
  const scroll=!!root&&(logicalGap||rangeEvidence||internalScroll||instructions.length)?handle(internalScroll?scrollNode:document.scrollingElement):null;
  const pending=busyNodes.map(e=>({target:handle(e),evidence:e.matches('[role=status]')?'declared-loading-text':e.matches('[role=progressbar]')?'declared-progressbar':'declared-aria-busy'}));
  const offers=[...(more?[{kind:'more',target:handle(more),evidence:'enabled-owned-control'}]:[]),
    ...(scroll?[{kind:'scroll',target:scroll,evidence:instructions[0]??{kind:logicalGap?'coverage-gap':rangeEvidence?'position-range':'internal-scroll'}}]:[]),
    ...(next?[{kind:'next',target:next,evidence:'owned-navigation'}]:[])];
  const uncertainty=cues.filter(e=>!classify(e.innerText)&&!loadingStatus(e)).map(e=>({kind:'unclassified-cue',text:clean(e.innerText)}));
`+collect.slice(end);
  collect=edit(collect,'    next, more: handle(more), busy:','    offers,pending,uncertainty,\n    next, more: handle(more), busy:');
  collect=edit(collect,'      next:null,more:null,busy:true,','      offers:[],pending:[{evidence:"declared-loader"}],uncertainty:[],\n      next:null,more:null,busy:true,');
  const a=collect.indexOf('export async function advanceCollection'),b=collect.indexOf('\nconst number =',a);
  assert(a>=0&&b>a);
  const advance=advanceTemplate.toString().replace('advanceTemplate','advanceCollection').replace('  const memory=', '  const declaredLoading='+loadingDeclaration.toString()+';\n  const memory=');
  collect=collect.slice(0,a)+'export '+advance+'\n'+collect.slice(b);
  collect+='\nexport '+decideContinuation.toString()+'\nexport '+activationBudget.toString()+'\n';
  actions=edit(actions,'observeCollection, advanceCollection, summarize','observeCollection, advanceCollection, summarize, decideContinuation, activationBudget');
  actions=edit(actions,'  const phases={harvest:0,advance:0,navigation:0,restoration:0};',
    `  let explorationRemaining=${variant==='E0'?0:1500};\n  const steps=[],uncertainty=[];\n  const phases={harvest:0,advance:0,navigation:0,restoration:0};`);
  actions=edit(actions,'      merge(found);','      merge(found);\n      uncertainty.push(...found.uncertainty);');
  actions=edit(actions,"      if (found.busy) kind='wait';\n      else if (found.more) kind='more';\n      else if (found.scroll && !covered) kind='scroll';\n      if (kind) {",
    "      const decision=decideContinuation(found,covered);\n      kind=decision?.kind;\n      if (kind&&kind!=='next') {");
  actions=edit(actions,'Math.max(1,Math.min(2500,deadline-Date.now()))','activationBudget(decision,explorationRemaining,deadline-Date.now())');
  actions=edit(actions,'        phases.advance+=performance.now()-before;',
    '        phases.advance+=performance.now()-before;\n        explorationRemaining=Math.max(0,explorationRemaining-(progress.unconfirmedMilliseconds??0));\n        steps.push({kind,evidence:decision.evidence,...progress,explorationRemaining});');
  actions=edit(actions,"progress.status!=='changed'&&progress.status!=='moved'","progress.status!=='changed'&&progress.status!=='moved'&&progress.status!=='settled'&&progress.status!=='pending'");
  actions=edit(actions,'reads,observations,unresolved:[...unresolved],','reads,observations,steps,uncertainty,explorationRemaining,unresolved:[...unresolved],');
  return {collect,actions,hashes:{collect:digest(collect),actions:digest(actions)}};
}
