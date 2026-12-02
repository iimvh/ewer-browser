import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {runControlled} from './records-controlled.mjs';
import {sources as factors,digest} from './records-ablation-variants.mjs';
import {sources} from './records-evidence-variants.mjs';
const keys=JSON.parse(await readFile(new URL('./records-b7-cases.json',import.meta.url),'utf8'));
assert.equal(keys.length,44);assert.equal(new Set(keys).size,44);
const historical=await readFile(new URL('./reports/records-ownership-2026-12-02/evidence.json.gz',import.meta.url));
assert.equal(digest(historical),'d7a59f5e93311094aa13e707338a7da482a5f995ebbacefd0eaf4045f97cf4a8');
const historicalKeys=[...new Set(JSON.parse(gunzipSync(historical)).manifest.schedule.map(s=>s.task.caseKey))].filter(k=>!k.startsWith('heldout--'));
assert.deepEqual(keys,historicalKeys);
assert.deepEqual(sources('S'),factors('S'));
const prior=JSON.parse(await readFile(new URL('./records-ablation-freeze.json',import.meta.url),'utf8'));
assert.deepEqual(sources('S').hashes,prior.variants.S);
await runControlled({
  name:'records-evidence',module:'./records-evidence-variants.mjs',suites:['storefront','records','next','status'],keys,
  files:[
    'records-evidence-study.mjs','records-evidence-variants.mjs','records-evidence-advance.mjs','records-continuation.mjs',
    'records-continuation.test.mjs','records-evidence-controller.test.mjs','records-evidence-observe.test.mjs','records-evidence-protocol.md',
    'records-b7-cases.json','records-observe.test.mjs','records-controlled.mjs','records-controlled-report.mjs','records-ablation-variants.mjs','records-ablation-freeze.json',
    'records-ownership-variants.mjs','records-ownership-study.mjs','records-ownership-report.mjs','records-ownership-oracles.mjs',
    'records-status-variants.mjs','records-next-variants.mjs','records-variants.mjs','records-observe.mjs','records-controller.mjs',
    'records-study.mjs','records-answer.mjs','harness.mjs','fixtures.mjs','records-pages.mjs','records-next-pages.mjs','records-status-pages.mjs','records-ownership-pages.mjs'
  ]
});
