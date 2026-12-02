import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sources as previous, baseCommit, digest} from './records-variants.mjs';
export {baseCommit, digest};
export const variants=['B2','B3','B4'];

export function sources(variant, options={}) {
  if (variant!=='B4') return previous(variant,options);
  const original=previous('B1');
  const observer=readFileSync(new URL('./records-observe.mjs',import.meta.url),'utf8');
  const controller=readFileSync(new URL('./records-controller.mjs',import.meta.url),'utf8');
  const start=original.actions.indexOf('async function collect(tabId,state,args) {');
  const end=original.actions.indexOf('\nasync function runAction',start);
  assert(start>=0&&end>start);
  const helper=original.actions.indexOf('function expandCollection(');
  assert(helper>=0&&helper<start);
  let actions=original.actions.slice(0,helper)+controller.replace('export async function collect','async function collect')+original.actions.slice(end);
  actions=actions.replace("import {harvest, summarize} from './collect.js';", "import {observeCollection, advanceCollection, summarize} from './collect.js';");
  assert(actions.includes('import {observeCollection'));
  const summary=original.collect.slice(original.collect.indexOf('const number ='));
  const collect=observer+'\n'+summary;
  return {collect,actions,hashes:{collect:digest(collect),actions:digest(actions)}};
}
