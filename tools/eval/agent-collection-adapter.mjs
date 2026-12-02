import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export async function loadAgentAdapter(nativeExecutable){
  let source=await readFile(new URL('./codex-adapter.mjs',import.meta.url),'utf8');
  const before="spawn('codex', args, {env, detached:";
  assert.equal(source.split(before).length,2,'Exactly one launcher substitution');
  source=source.replace(before,'spawn('+JSON.stringify(nativeExecutable)+', args, {env, detached:');
  return {adapter:await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64')),source};
}
