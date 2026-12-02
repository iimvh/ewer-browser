import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {verifyTaskOracles} from './records-ownership-oracles.mjs';
const archive=new URL('./reports/records-ownership-2026-12-02/evidence.json.gz',import.meta.url);
test('saved oracles must derive from frozen fixture source, even if schedule and rows agree',async()=>{
  const evidence=JSON.parse(gunzipSync(await readFile(archive)));
  assert.equal(await verifyTaskOracles(evidence,new URL('./',import.meta.url)),54);
  const changed=structuredClone(evidence);
  changed.manifest.schedule[0].task.expected.texts[0]='A substituted source oracle $99.00';
  changed.rows[0].case.expected.texts[0]='A substituted source oracle $99.00';
  await assert.rejects(verifyTaskOracles(changed,new URL('./',import.meta.url)),/source oracle/);
});
