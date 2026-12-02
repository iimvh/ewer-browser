# Controlled collector comparison

Retained and regraded 440/440 scheduled calls. No scored LLM tasks. Token and total agent latency remain unmeasured.

| Case | S correct | B7 correct |
| --- | ---: | ---: |
| storefront--ads | 5/5 | 5/5 |
| storefront--nested | 5/5 | 5/5 |
| storefront--mixed | 5/5 | 5/5 |
| storefront--widget | 5/5 | 5/5 |
| storefront--twins | 5/5 | 5/5 |
| storefront--virtual | 5/5 | 5/5 |
| storefront--locale | 0/5 | 0/5 |
| storefront--routing | 5/5 | 5/5 |
| records--plain | 5/5 | 5/5 |
| records--table | 5/5 | 5/5 |
| records--cards | 5/5 | 5/5 |
| records--definitions | 5/5 | 5/5 |
| records--scopeFirst | 0/5 | 0/5 |
| records--scopeLast | 5/5 | 5/5 |
| records--nested | 5/5 | 5/5 |
| records--bodies | 5/5 | 5/5 |
| records--ads | 5/5 | 5/5 |
| records--safe | 5/5 | 5/5 |
| records--widget | 5/5 | 5/5 |
| records--mixed | 5/5 | 5/5 |
| records--delayed | 5/5 | 5/5 |
| records--positioned | 5/5 | 5/5 |
| records--opaque | 0/5 | 0/5 |
| records--ambiguous | 5/5 | 5/5 |
| next--plain-list | 5/5 | 5/5 |
| next--plain-table | 5/5 | 5/5 |
| next--one-then-more | 5/5 | 5/5 |
| next--two-then-more | 5/5 | 5/5 |
| next--busy-180 | 5/5 | 5/5 |
| next--busy-750 | 5/5 | 5/5 |
| next--busy-1100 | 5/5 | 5/5 |
| next--lazy-marker | 5/5 | 5/5 |
| next--static-clock | 5/5 | 5/5 |
| next--paged-widget | 5/5 | 5/5 |
| next--disabled-terminal | 5/5 | 5/5 |
| next--two-bodies | 5/5 | 5/5 |
| next--recycled-ledger | 5/5 | 5/5 |
| next--ambiguous-units | 0/5 | 0/5 |
| status--quiet-lazy | 0/5 | 5/5 |
| status--unrelated-status | 5/5 | 5/5 |
| status--staged-more | 5/5 | 5/5 |
| status--busy-ledger | 5/5 | 5/5 |
| status--local-positions | 5/5 | 5/5 |
| status--finished-status | 5/5 | 5/5 |

## Full collector RPC milliseconds

| Case | S | B7 |
| --- | --- | --- |
| storefront--ads | 20 [18,22] | 23 [21,26] |
| storefront--nested | 21 [17,23] | 19 [18,21] |
| storefront--mixed | 524 [513,557] | 543 [511,563] |
| storefront--widget | 312 [206,358] | 316 [303,354] |
| storefront--twins | 40 [29,45] | 36 [20,51] |
| storefront--virtual | 129 [121,136] | 127 [88,133] |
| storefront--locale | 42 [34,54] | 32 [19,58] |
| storefront--routing | 358 [300,361] | 331 [143,339] |
| records--plain | 36 [32,49] | 30 [15,38] |
| records--table | 32 [27,44] | 36 [16,39] |
| records--cards | 33 [29,46] | 32 [16,33] |
| records--definitions | 30 [28,44] | 33 [16,43] |
| records--scopeFirst | 44 [35,46] | 37 [15,44] |
| records--scopeLast | 39 [34,39] | 33 [14,61] |
| records--nested | 38 [29,52] | 37 [16,55] |
| records--bodies | 34 [27,44] | 29 [16,41] |
| records--ads | 35 [28,46] | 30 [16,42] |
| records--safe | 328 [312,338] | 332 [139,359] |
| records--widget | 318 [302,370] | 327 [139,348] |
| records--mixed | 932 [905,1215] | 913 [717,987] |
| records--delayed | 369 [352,385] | 387 [364,401] |
| records--positioned | 115 [93,157] | 94 [71,113] |
| records--opaque | 125 [114,162] | 114 [96,129] |
| records--ambiguous | 37 [17,38] | 32 [16,40] |
| next--plain-list | 34 [18,37] | 31 [17,331] |
| next--plain-table | 32 [15,43] | 37 [18,51] |
| next--one-then-more | 474 [453,481] | 471 [449,478] |
| next--two-then-more | 473 [452,481] | 476 [450,495] |
| next--busy-180 | 37 [16,54] | 37 [19,44] |
| next--busy-750 | 486 [463,498] | 469 [456,473] |
| next--busy-1100 | 839 [810,849] | 838 [815,842] |
| next--lazy-marker | 591 [527,867] | 574 [572,620] |
| next--static-clock | 42 [16,50] | 45 [41,50] |
| next--paged-widget | 453 [202,497] | 470 [425,487] |
| next--disabled-terminal | 38 [16,49] | 40 [32,356] |
| next--two-bodies | 30 [17,47] | 34 [30,44] |
| next--recycled-ledger | 74 [59,91] | 74 [66,87] |
| next--ambiguous-units | 116 [96,140] | 123 [119,145] |
| status--quiet-lazy | 31 [17,51] | 1015 [732,1035] |
| status--unrelated-status | 33 [15,36] | 38 [30,45] |
| status--staged-more | 1497 [1480,1509] | 1504 [1499,1513] |
| status--busy-ledger | 2256 [2182,2329] | 7333 [7307,7368] |
| status--local-positions | 43 [15,56] | 45 [40,51] |
| status--finished-status | 45 [16,54] | 45 [41,63] |

Timings are descriptive medians and ranges. Incomplete work is not an equal-correct-work comparison. Phase counters, correct-only timings, errors, counts and stop reasons remain in report.json. Read conclusion.md before making an advancement decision.
