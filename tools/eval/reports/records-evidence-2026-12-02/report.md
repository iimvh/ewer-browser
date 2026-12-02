# Controlled collector comparison

Retained and regraded 660/660 scheduled calls. No scored LLM tasks. Token and total agent latency remain unmeasured.

| Case | S correct | E0 correct | E1500 correct |
| --- | ---: | ---: | ---: |
| storefront--ads | 5/5 | 5/5 | 5/5 |
| storefront--nested | 5/5 | 5/5 | 5/5 |
| storefront--mixed | 5/5 | 5/5 | 5/5 |
| storefront--widget | 5/5 | 5/5 | 5/5 |
| storefront--twins | 5/5 | 5/5 | 5/5 |
| storefront--virtual | 5/5 | 5/5 | 5/5 |
| storefront--locale | 0/5 | 0/5 | 0/5 |
| storefront--routing | 5/5 | 5/5 | 5/5 |
| records--plain | 5/5 | 5/5 | 5/5 |
| records--table | 5/5 | 5/5 | 5/5 |
| records--cards | 5/5 | 5/5 | 5/5 |
| records--definitions | 5/5 | 5/5 | 5/5 |
| records--scopeFirst | 0/5 | 0/5 | 0/5 |
| records--scopeLast | 5/5 | 5/5 | 5/5 |
| records--nested | 5/5 | 5/5 | 5/5 |
| records--bodies | 5/5 | 5/5 | 5/5 |
| records--ads | 5/5 | 5/5 | 5/5 |
| records--safe | 5/5 | 5/5 | 5/5 |
| records--widget | 5/5 | 5/5 | 5/5 |
| records--mixed | 5/5 | 5/5 | 5/5 |
| records--delayed | 5/5 | 5/5 | 5/5 |
| records--positioned | 5/5 | 5/5 | 5/5 |
| records--opaque | 0/5 | 0/5 | 0/5 |
| records--ambiguous | 5/5 | 5/5 | 5/5 |
| next--plain-list | 5/5 | 5/5 | 5/5 |
| next--plain-table | 5/5 | 5/5 | 5/5 |
| next--one-then-more | 5/5 | 5/5 | 5/5 |
| next--two-then-more | 5/5 | 5/5 | 5/5 |
| next--busy-180 | 5/5 | 5/5 | 5/5 |
| next--busy-750 | 5/5 | 5/5 | 5/5 |
| next--busy-1100 | 5/5 | 5/5 | 5/5 |
| next--lazy-marker | 5/5 | 5/5 | 5/5 |
| next--static-clock | 5/5 | 5/5 | 5/5 |
| next--paged-widget | 5/5 | 5/5 | 5/5 |
| next--disabled-terminal | 5/5 | 5/5 | 5/5 |
| next--two-bodies | 5/5 | 5/5 | 5/5 |
| next--recycled-ledger | 5/5 | 5/5 | 5/5 |
| next--ambiguous-units | 0/5 | 0/5 | 0/5 |
| status--quiet-lazy | 0/5 | 0/5 | 5/5 |
| status--unrelated-status | 5/5 | 5/5 | 5/5 |
| status--staged-more | 5/5 | 5/5 | 5/5 |
| status--busy-ledger | 5/5 | 5/5 | 5/5 |
| status--local-positions | 5/5 | 5/5 | 5/5 |
| status--finished-status | 5/5 | 5/5 | 5/5 |

## Full collector RPC milliseconds

| Case | S | E0 | E1500 |
| --- | --- | --- | --- |
| storefront--ads | 22 [19,28] | 24 [22,26] | 25 [21,29] |
| storefront--nested | 21 [17,324] | 21 [20,25] | 21 [17,28] |
| storefront--mixed | 542 [530,558] | 536 [511,563] | 521 [515,535] |
| storefront--widget | 313 [295,636] | 354 [297,706] | 335 [287,342] |
| storefront--twins | 33 [32,39] | 34 [28,38] | 35 [27,43] |
| storefront--virtual | 126 [113,408] | 128 [116,148] | 1600 [1589,1616] |
| storefront--locale | 30 [17,41] | 31 [25,34] | 32 [26,40] |
| storefront--routing | 315 [240,327] | 331 [303,342] | 332 [131,399] |
| records--plain | 33 [16,40] | 38 [30,45] | 34 [16,42] |
| records--table | 33 [18,48] | 37 [28,40] | 40 [36,337] |
| records--cards | 35 [26,46] | 34 [26,361] | 30 [17,39] |
| records--definitions | 35 [29,46] | 36 [28,40] | 33 [16,41] |
| records--scopeFirst | 36 [30,39] | 32 [30,40] | 35 [16,44] |
| records--scopeLast | 32 [30,49] | 37 [34,42] | 38 [17,48] |
| records--nested | 41 [29,44] | 38 [37,43] | 39 [17,45] |
| records--bodies | 27 [25,38] | 37 [31,39] | 36 [15,42] |
| records--ads | 41 [28,47] | 43 [33,47] | 35 [18,45] |
| records--safe | 332 [294,442] | 328 [319,656] | 326 [162,421] |
| records--widget | 329 [288,347] | 334 [324,358] | 322 [150,347] |
| records--mixed | 960 [919,977] | 928 [904,1048] | 929 [693,1040] |
| records--delayed | 366 [315,384] | 382 [342,390] | 391 [359,405] |
| records--positioned | 134 [106,139] | 117 [94,132] | 124 [102,146] |
| records--opaque | 123 [117,149] | 137 [117,166] | 1562 [1561,1580] |
| records--ambiguous | 39 [26,42] | 33 [23,35] | 44 [42,48] |
| next--plain-list | 35 [32,38] | 47 [28,345] | 43 [37,50] |
| next--plain-table | 38 [34,45] | 33 [28,35] | 41 [32,44] |
| next--one-then-more | 467 [461,485] | 476 [464,478] | 474 [467,479] |
| next--two-then-more | 478 [462,504] | 470 [459,497] | 468 [459,486] |
| next--busy-180 | 40 [25,50] | 36 [16,45] | 39 [35,44] |
| next--busy-750 | 464 [444,479] | 475 [448,496] | 471 [452,487] |
| next--busy-1100 | 819 [786,845] | 833 [824,851] | 812 [797,841] |
| next--lazy-marker | 578 [561,600] | 576 [531,594] | 573 [564,602] |
| next--static-clock | 44 [40,46] | 45 [15,50] | 43 [36,47] |
| next--paged-widget | 415 [402,468] | 428 [187,510] | 434 [416,450] |
| next--disabled-terminal | 46 [28,47] | 41 [17,47] | 40 [28,46] |
| next--two-bodies | 37 [35,57] | 37 [22,55] | 41 [29,56] |
| next--recycled-ledger | 91 [64,105] | 100 [86,105] | 80 [71,103] |
| next--ambiguous-units | 118 [114,123] | 128 [121,135] | 1579 [1572,1583] |
| status--quiet-lazy | 42 [35,45] | 43 [33,48] | 1037 [1017,1042] |
| status--unrelated-status | 34 [32,44] | 36 [33,45] | 47 [41,55] |
| status--staged-more | 1508 [1504,1517] | 1509 [1498,1514] | 1507 [1496,1526] |
| status--busy-ledger | 2285 [2272,2304] | 2287 [2280,2612] | 2287 [2251,2308] |
| status--local-positions | 43 [43,57] | 44 [43,45] | 43 [34,46] |
| status--finished-status | 45 [38,61] | 49 [37,64] | 43 [37,59] |

Timings are descriptive medians and ranges. Incomplete work is not an equal-correct-work comparison. Phase counters, correct-only timings, errors, counts and stop reasons remain in report.json. Read conclusion.md before making an advancement decision.
