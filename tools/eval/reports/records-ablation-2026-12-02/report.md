# Controlled collector comparison

Retained and regraded 120/120 scheduled calls. No scored LLM tasks. Token and total agent latency remain unmeasured.

| Case | B5 correct | S correct | W correct | B6 correct |
| --- | ---: | ---: | ---: | ---: |
| next--lazy-marker | 5/5 | 5/5 | 0/5 | 0/5 |
| next--static-clock | 5/5 | 5/5 | 5/5 | 5/5 |
| status--quiet-lazy | 0/5 | 0/5 | 5/5 | 5/5 |
| status--local-positions | 0/5 | 5/5 | 0/5 | 5/5 |
| status--busy-ledger | 0/5 | 5/5 | 0/5 | 0/5 |
| status--finished-status | 5/5 | 5/5 | 5/5 | 5/5 |

## Full collector RPC milliseconds

| Case | B5 | S | W | B6 |
| --- | --- | --- | --- | --- |
| next--lazy-marker | 537 [533,581] | 536 [533,581] | 2831 [2797,2852] | 2822 [2776,2846] |
| next--static-clock | 18 [16,21] | 19 [16,26] | 46 [42,47] | 49 [39,58] |
| status--quiet-lazy | 17 [14,22] | 16 [15,17] | 1026 [1013,1033] | 1031 [724,1053] |
| status--local-positions | 33 [29,37] | 47 [42,52] | 42 [41,45] | 44 [42,46] |
| status--busy-ledger | 948 [919,954] | 2304 [2280,2345] | 3437 [3152,3446] | 3442 [3126,3451] |
| status--finished-status | 38 [31,42] | 39 [32,344] | 42 [35,59] | 42 [38,44] |

Timings are descriptive medians and ranges. Incomplete work is not an equal-correct-work comparison. Phase counters, correct-only timings, errors, counts and stop reasons remain in report.json. Read conclusion.md before making an advancement decision.
