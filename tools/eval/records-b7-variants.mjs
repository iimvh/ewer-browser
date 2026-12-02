import assert from 'node:assert/strict';
import {sources as previous,digest} from './records-ablation-variants.mjs';
export {digest};
export const variants=['S','B7'];
export function sources(variant){
  assert(variants.includes(variant));
  if(variant==='S')return previous('S');
  let {collect,actions}=previous('B6');
  const edit=(target,before,after)=>{
    assert.equal(target.split(before).length,2,'B7 transformation must match once: '+before);
    return target.replace(before,after);
  };
  collect=edit(collect,"if(!isBusy()&&!observation.statusContinuation)finish('moved');","if(!isBusy()&&moved)finish('moved');");
  collect=edit(collect,'  return new Promise(resolve => {','  let moved=false;\n  return new Promise(resolve => {');
  collect=edit(collect,'resolve({status, milliseconds: performance.now() - started});',
    'resolve({status,moved,dataChanged:signature()!==before,busy:isBusy(),milliseconds:performance.now()-started});');
  collect=edit(collect,"    const timer = setTimeout(() => finish('timeout'), milliseconds);", `
    const timer=setTimeout(()=>finish(!root.isConnected?'lost':
      kind==='scroll'&&observation.statusContinuation&&!isBusy()?'boundary':'timeout'),milliseconds);`);
  collect=edit(collect,'      if (target.scrollTop === beforeTop&&!isBusy()&&!observation.statusContinuation)',
    '      moved=target.scrollTop!==beforeTop;\n      if (target.scrollTop === beforeTop&&!isBusy()&&!observation.statusContinuation)');
  actions=edit(actions,'  const phases={harvest:0,advance:0,navigation:0,restoration:0};',
    '  const steps=[];\n  const phases={harvest:0,advance:0,navigation:0,restoration:0};');
  actions=edit(actions,'        phases.advance+=performance.now()-before;',
    '        phases.advance+=performance.now()-before;\n        steps.push({kind,...progress});\n        const uncertainBoundary=kind===\'scroll\'&&found.statusContinuation&&progress.status===\'boundary\'&&!progress.busy;');
  actions=edit(actions,"if (progress.status!=='changed'&&progress.status!=='moved')", "if (progress.status!=='changed'&&progress.status!=='moved'&&!uncertainBoundary)");
  actions=edit(actions,"        continue;\n      }\n      if (!lock)","        if(!uncertainBoundary)continue;\n        unresolved.add('unconfirmed continuation at scroll boundary');\n      }\n      if (!lock)");
  actions=edit(actions,'reads,observations,unresolved:[...unresolved],','reads,observations,steps,unresolved:[...unresolved],');
  return {collect,actions,hashes:{collect:digest(collect),actions:digest(actions)}};
}
