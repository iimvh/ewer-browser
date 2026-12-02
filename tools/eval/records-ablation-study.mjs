import {runControlled} from './records-controlled.mjs';
export const spec={
  name:'records-ablation',module:'./records-ablation-variants.mjs',
  suites:['next','status'],
  keys:['next--lazy-marker','next--static-clock','status--quiet-lazy','status--local-positions','status--busy-ledger','status--finished-status'],
  files:[
    'records-controlled.mjs','records-controlled-report.mjs','records-ablation-study.mjs','records-ablation-variants.mjs','records-ablation-protocol.md','records-ablation.test.mjs',
    'records-ownership-variants.mjs','records-ownership-study.mjs','records-ownership-report.mjs','records-ownership-oracles.mjs',
    'records-status-variants.mjs','records-next-variants.mjs','records-variants.mjs','records-observe.mjs','records-controller.mjs',
    'records-study.mjs','records-answer.mjs','harness.mjs','fixtures.mjs','records-pages.mjs','records-next-pages.mjs','records-status-pages.mjs','records-ownership-pages.mjs'
  ]
};
await runControlled(spec);
