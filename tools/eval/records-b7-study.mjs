import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {runControlled} from './records-controlled.mjs';
import {sources as factors,digest} from './records-ablation-variants.mjs';
import {sources} from './records-b7-variants.mjs';
const keys=JSON.parse(await readFile(new URL('./records-b7-cases.json',import.meta.url),'utf8'));
assert.equal(keys.length,44);assert.equal(new Set(keys).size,44);
const historical=await readFile(new URL('./reports/records-ownership-2026-12-02/evidence.json.gz',import.meta.url));
assert.equal(digest(historical),'d7a59f5e93311094aa13e707338a7da482a5f995ebbacefd0eaf4045f97cf4a8');
const historicalKeys=[...new Set(JSON.parse(gunzipSync(historical)).manifest.schedule.map(s=>s.task.caseKey))].filter(k=>!k.startsWith('heldout--'));
assert.deepEqual(keys,historicalKeys,'Exact historical opened corpus');
assert.deepEqual(sources('S'),factors('S'));
const ablationFreeze=JSON.parse(await readFile(new URL('./records-ablation-freeze.json',import.meta.url),'utf8'));
assert.deepEqual(sources('S').hashes,ablationFreeze.variants.S,'Frozen S control hashes');
await runControlled({
  name:'records-b7',module:'./records-b7-variants.mjs',suites:['storefront','records','next','status'],keys,
  files:[
    'records-b7-study.mjs','records-b7-variants.mjs','records-b7-cases.json','records-b7-protocol.md','records-b7-controller.test.mjs','records-b7-observe.test.mjs',
    'records-controlled.mjs','records-controlled-report.mjs','records-ablation-variants.mjs','records-ablation-freeze.json',
    'records-ownership-variants.mjs','records-ownership-study.mjs','records-ownership-report.mjs','records-ownership-oracles.mjs',
    'records-status-variants.mjs','records-next-variants.mjs','records-variants.mjs','records-observe.mjs','records-controller.mjs',
    'records-study.mjs','records-answer.mjs','harness.mjs','fixtures.mjs','records-pages.mjs','records-next-pages.mjs','records-status-pages.mjs','records-ownership-pages.mjs'
  ]
});
