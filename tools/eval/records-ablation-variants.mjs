import assert from 'node:assert/strict';
import {sources as previous,digest} from './records-ownership-variants.mjs';
export {digest};
export const variants=['B5','S','W','B6'];
export function sources(variant){
  assert(variants.includes(variant));
  if(variant==='B5'||variant==='B6')return previous(variant);
  const b5=previous('B5'),b6=previous('B6');
  const begin=b6.collect.indexOf('  // Unknown status wording warrants');
  const end=b6.collect.indexOf('  const explicitScroll =',begin);
  assert(begin>=0&&end>begin);
  const waiting=b6.collect.slice(begin,end);
  let collect=(variant==='S'?b6:b5).collect.replaceAll('\r\n','\n');
  const actions=(variant==='S'?b6:b5).actions;
  const edit=(before,after)=>{
    assert.equal(collect.split(before).length,2,'Factor transformation must match once: '+before);
    collect=collect.replace(before,after);
  };
  if(variant==='S'){
    edit(waiting,'');
    edit(' || statusContinuation','');
    edit('    statusContinuation,\n','');
    assert.equal(collect.split('&&!observation.statusContinuation').length,3);
    collect=collect.replaceAll('&&!observation.statusContinuation','');
  }else{
    edit('  const explicitScroll =',waiting+'  const explicitScroll =');
    edit('continuationMarker || internalScroll','continuationMarker || statusContinuation || internalScroll');
    edit('    next, more: handle(more), busy:','    statusContinuation,\n    next, more: handle(more), busy:');
    edit("target.scrollTop === beforeTop&&!isBusy()) finish('boundary')", "target.scrollTop === beforeTop&&!isBusy()&&!observation.statusContinuation) finish('boundary')");
    edit("if(!isBusy())finish('moved')", "if(!isBusy()&&!observation.statusContinuation)finish('moved')");
  }
  return {collect,actions,hashes:{collect:digest(collect),actions:digest(actions)}};
}
