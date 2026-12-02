import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const root=new URL('./reports/',import.meta.url);
const indexFile=new URL('./reports/records-ablation-2026-12-02/audit-index.json',import.meta.url);
const files=[
  'records-ablation-2026-12-02/evidence.json.gz','records-ablation-2026-12-02/report.json','records-ablation-2026-12-02/report.md',
  'records-ablation-2026-12-02/conclusion.md','records-ablation-2026-12-02/decisions.tsv','records-ablation-2026-12-02/review.md',
  'records-ablation-2026-12-02/verification.json',
  'records-b7-2026-12-02/evidence.json.gz','records-b7-2026-12-02/report.json','records-b7-2026-12-02/report.md',
  'records-b7-2026-12-02/conclusion.md','records-b7-2026-12-02/paired-analysis.json','records-b7-2026-12-02/fixture-reference.json',
  'records-b7-2026-12-02/review.md','records-b7-2026-12-02/verification.json',
  'records-ablation-2026-12-02/ablation-red.log.gz','records-ablation-2026-12-02/ablation-browser-preflight.log.gz',
  'records-b7-2026-12-02/b7-red.log.gz','records-b7-2026-12-02/b7-prefreeze.log.gz','records-b7-2026-12-02/fixture-gate-red.log.gz',
  'records-b7-2026-12-02/published-check-red.log.gz','records-b7-2026-12-02/ablation-b7-eval-test-final.log.gz',
  'records-b7-2026-12-02/ablation-b7-npm-test.log.gz','records-b7-2026-12-02/reference-before-freeze.json'
];
const hashes={};
for(const file of files){const raw=await readFile(new URL(file,root));const data=file.endsWith('.gz')?raw:raw.toString('utf8').replaceAll('\r\n','\n');hashes[file]=createHash('sha256').update(data).digest('hex');}
if(process.argv.includes('--write'))await writeFile(indexFile,JSON.stringify({algorithm:'SHA256; binary bytes; UTF-8 text with LF line endings',hashes},null,2)+'\n');
else{
  const saved=JSON.parse(await readFile(indexFile,'utf8'));
  assert.deepEqual(saved.hashes,hashes,'Published evidence, reports, prose and decision trail must match the committed index');
  console.log(JSON.stringify({indexedFilesVerified:files.length,proseSemantics:'reviewed by a human/agent, not inferred from its hash'}));
}
