import assert from 'node:assert/strict';
import {sources as previous,baseCommit,digest} from './records-next-variants.mjs';
export {baseCommit,digest};
export const variants=['B4','B5'];

export function sources(variant,options={}) {
  const source=previous('B4',options);
  if(variant==='B4')return source;
  assert.equal(variant,'B5');
  let collect=source.collect;
  const once=(before,after)=>{assert.equal(collect.split(before).length,2,before);collect=collect.replace(before,after);};
  once("  const actionWords =", `  const statusNodes=[...region.querySelectorAll('[role=status]')].filter(e=>visible(e)&&inside(e)&&root&&!root.contains(e));
  const loadingStatus=e=>/\\b(loading|fetching|updating|please wait)\\b/i.test(e.innerText);
  const actionWords =`);
  once("  if (region.matches('[aria-busy=true]')) busyNodes.push(region);", "  busyNodes.push(...statusNodes.filter(loadingStatus));\n  if (region.matches('[aria-busy=true]')) busyNodes.push(region);");
  once('  const explicitScroll =', `  const continuationMarker=statusNodes.some(e=>(root.compareDocumentPosition(e)&Node.DOCUMENT_POSITION_FOLLOWING)&&
    /\\b(more|remaining)\\b.{0,50}\\b(items?|products?|records?|inventory|results?|stock|rows?|entries)\\b.{0,50}\\b(below|ahead|scroll)\\b|\\bscroll\\b.{0,50}\\b(more|load|items?|rows?|stock|records?|inventory)\\b/i.test(e.innerText));
  const explicitScroll =`);
  once('logicalGap || rangeEvidence || explicitScroll || internalScroll','logicalGap || rangeEvidence || explicitScroll || continuationMarker || internalScroll');
  once("  const before = signature(), started = performance.now();", `  const originalBusy=busy;
  const isBusy=()=>originalBusy()||[...region.querySelectorAll('[role=status]')].some(e=>e.getClientRects().length&&
    !root.contains(e)&&!e.closest('aside,header,footer,form')&&(e.closest('section,[role=region],main')??document.body)===region&&
    /\\b(loading|fetching|updating|please wait)\\b/i.test(e.innerText));
  const before = signature(), started = performance.now();`);
  collect=collect.replaceAll('if (!busy() &&','if (!isBusy() &&').replaceAll('&&!busy())','&&!isBusy())').replaceAll('if(!busy())','if(!isBusy())');
  return {...source,collect,hashes:{collect:digest(collect),actions:digest(source.actions)}};
}
