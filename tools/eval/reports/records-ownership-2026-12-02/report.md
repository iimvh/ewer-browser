**Interpretation: B6 rejected. The 10 heldout references have oracle/rendering defects and cannot support efficacy claims. Timing has a concurrent-validation caveat. Read [conclusion.md](conclusion.md) before interpreting these unchanged raw grades.**

# Ownership and occurrence evaluation: B5 versus B6

Direct collector measurements. End-to-end model tokens and agent latency: NOT VERIFIED. Production collector unchanged.

Scheduled 540; retained and regraded 540. Five repetitions are repeated synthetic cases, not independent websites.

| Case | Ambiguous reference | Expected | B5 pass | B6 pass | B5 RPC ms median [min,max] | B6 RPC ms median [min,max] |
| --- | --- | ---: | ---: | ---: | --- | --- |
| storefront--ads | no | 14 | 5/5 | 5/5 | 21 [19,23] | 25 [23,27] |
| storefront--nested | yes | 12 | 5/5 | 5/5 | 18 [15,22] | 21 [19,24] |
| storefront--mixed | no | 18 | 5/5 | 5/5 | 538 [522,548] | 530 [511,628] |
| storefront--widget | no | 12 | 5/5 | 5/5 | 306 [298,336] | 295 [278,331] |
| storefront--twins | yes | 9 | 5/5 | 5/5 | 31 [24,35] | 32 [28,35] |
| storefront--virtual | yes | 18 | 5/5 | 5/5 | 108 [95,122] | 122 [120,142] |
| storefront--locale | no | 12 | 0/5 | 0/5 | 34 [27,47] | 33 [31,36] |
| storefront--routing | no | 12 | 5/5 | 5/5 | 336 [317,370] | 329 [326,360] |
| records--plain | no | 6 | 5/5 | 5/5 | 37 [27,42] | 34 [24,42] |
| records--table | no | 7 | 5/5 | 5/5 | 35 [30,42] | 37 [30,43] |
| records--cards | no | 5 | 5/5 | 5/5 | 38 [32,56] | 34 [31,40] |
| records--definitions | no | 8 | 5/5 | 5/5 | 34 [31,37] | 38 [29,39] |
| records--scopeFirst | no | 5 | 0/5 | 0/5 | 35 [28,40] | 38 [32,54] |
| records--scopeLast | no | 8 | 5/5 | 5/5 | 34 [28,49] | 31 [31,48] |
| records--nested | no | 12 | 5/5 | 5/5 | 31 [29,35] | 37 [31,40] |
| records--bodies | no | 9 | 5/5 | 5/5 | 33 [25,40] | 35 [33,41] |
| records--ads | no | 10 | 5/5 | 5/5 | 35 [33,39] | 34 [26,37] |
| records--safe | no | 12 | 5/5 | 5/5 | 314 [284,324] | 345 [314,365] |
| records--widget | no | 9 | 5/5 | 5/5 | 320 [257,366] | 308 [297,338] |
| records--mixed | no | 12 | 5/5 | 5/5 | 921 [896,942] | 915 [902,938] |
| records--delayed | no | 8 | 5/5 | 5/5 | 377 [348,398] | 380 [375,384] |
| records--positioned | no | 12 | 5/5 | 5/5 | 115 [85,135] | 99 [89,121] |
| records--opaque | yes | 12 | 0/5 | 0/5 | 122 [113,130] | 124 [119,451] |
| records--ambiguous | yes | 4 | 5/5 | 5/5 | 34 [29,40] | 34 [29,343] |
| next--plain-list | no | 8 | 5/5 | 5/5 | 37 [29,43] | 32 [28,35] |
| next--plain-table | no | 8 | 5/5 | 5/5 | 38 [32,42] | 35 [30,43] |
| next--one-then-more | no | 8 | 5/5 | 5/5 | 469 [460,482] | 474 [463,480] |
| next--two-then-more | no | 8 | 5/5 | 5/5 | 467 [458,474] | 466 [461,486] |
| next--busy-180 | no | 8 | 5/5 | 5/5 | 32 [28,47] | 33 [28,42] |
| next--busy-750 | no | 8 | 5/5 | 5/5 | 472 [434,781] | 476 [461,494] |
| next--busy-1100 | no | 8 | 5/5 | 5/5 | 828 [806,833] | 821 [814,837] |
| next--lazy-marker | no | 8 | 5/5 | 0/5 | 564 [549,586] | 2813 [2810,2833] |
| next--static-clock | no | 8 | 5/5 | 5/5 | 38 [27,46] | 44 [39,47] |
| next--paged-widget | no | 8 | 5/5 | 5/5 | 440 [423,738] | 487 [440,499] |
| next--disabled-terminal | no | 8 | 5/5 | 5/5 | 33 [26,35] | 29 [26,34] |
| next--two-bodies | no | 8 | 5/5 | 5/5 | 35 [26,39] | 33 [31,41] |
| next--recycled-ledger | no | 8 | 5/5 | 5/5 | 86 [70,87] | 79 [70,88] |
| next--ambiguous-units | yes | 8 | 0/5 | 0/5 | 120 [112,143] | 121 [117,142] |
| status--quiet-lazy | no | 6 | 0/5 | 5/5 | 32 [28,35] | 1040 [1023,1047] |
| status--unrelated-status | no | 20 | 5/5 | 5/5 | 35 [30,37] | 34 [30,38] |
| status--staged-more | no | 8 | 5/5 | 5/5 | 1497 [1492,1502] | 1509 [1496,1517] |
| status--busy-ledger | no | 8 | 0/5 | 0/5 | 912 [902,932] | 3410 [3125,3434] |
| status--local-positions | no | 9 | 0/5 | 5/5 | 43 [35,48] | 40 [36,43] |
| status--finished-status | no | 6 | 5/5 | 5/5 | 32 [30,38] | 44 [39,54] |
| heldout--amber-market | no | 4 | 0/5 | 0/5 | 39 [29,51] | 35 [29,54] |
| heldout--quiet-shelf | no | 4 | 0/5 | 0/5 | 42 [35,48] | 33 [30,38] |
| heldout--field-kit | no | 4 | 0/5 | 0/5 | 32 [29,39] | 31 [26,42] |
| heldout--slow-cart | no | 4 | 0/5 | 0/5 | 31 [25,329] | 35 [28,45] |
| heldout--many-same | no | 5 | 0/5 | 0/5 | 39 [31,46] | 43 [29,47] |
| heldout--split-shelves | no | 4 | 0/5 | 0/5 | 35 [26,43] | 33 [27,38] |
| heldout--edge-labels | no | 4 | 0/5 | 0/5 | 36 [32,41] | 37 [33,37] |
| heldout--mixed-groups | no | 4 | 0/5 | 0/5 | 32 [29,39] | 35 [30,39] |
| heldout--long-list | no | 7 | 0/5 | 0/5 | 34 [28,40] | 34 [34,37] |
| heldout--unclear-boundary | yes | 4 | 0/5 | 0/5 | 31 [24,40] | 36 [26,43] |

## Equal-correct-work timing

| Case | Paired correct runs | B5 ms median [min,max] | B6 ms median [min,max] | Median B6−B5 ms |
| --- | ---: | --- | --- | ---: |
| storefront--ads | 5 | 21 [19,23] | 25 [23,27] | 4 |
| storefront--nested | 5 | 18 [15,22] | 21 [19,24] | 3 |
| storefront--mixed | 5 | 538 [522,548] | 530 [511,628] | -8 |
| storefront--widget | 5 | 306 [298,336] | 295 [278,331] | -11 |
| storefront--twins | 5 | 31 [24,35] | 32 [28,35] | 1 |
| storefront--virtual | 5 | 108 [95,122] | 122 [120,142] | 14 |
| storefront--locale | 0 | n/a | n/a | n/a |
| storefront--routing | 5 | 336 [317,370] | 329 [326,360] | -6 |
| records--plain | 5 | 37 [27,42] | 34 [24,42] | -3 |
| records--table | 5 | 35 [30,42] | 37 [30,43] | 1 |
| records--cards | 5 | 38 [32,56] | 34 [31,40] | -3 |
| records--definitions | 5 | 34 [31,37] | 38 [29,39] | 4 |
| records--scopeFirst | 0 | n/a | n/a | n/a |
| records--scopeLast | 5 | 34 [28,49] | 31 [31,48] | -3 |
| records--nested | 5 | 31 [29,35] | 37 [31,40] | 6 |
| records--bodies | 5 | 33 [25,40] | 35 [33,41] | 2 |
| records--ads | 5 | 35 [33,39] | 34 [26,37] | -1 |
| records--safe | 5 | 314 [284,324] | 345 [314,365] | 31 |
| records--widget | 5 | 320 [257,366] | 308 [297,338] | -12 |
| records--mixed | 5 | 921 [896,942] | 915 [902,938] | -6 |
| records--delayed | 5 | 377 [348,398] | 380 [375,384] | 3 |
| records--positioned | 5 | 115 [85,135] | 99 [89,121] | -15 |
| records--opaque | 0 | n/a | n/a | n/a |
| records--ambiguous | 5 | 34 [29,40] | 34 [29,343] | 0 |
| next--plain-list | 5 | 37 [29,43] | 32 [28,35] | -5 |
| next--plain-table | 5 | 38 [32,42] | 35 [30,43] | -3 |
| next--one-then-more | 5 | 469 [460,482] | 474 [463,480] | 6 |
| next--two-then-more | 5 | 467 [458,474] | 466 [461,486] | -1 |
| next--busy-180 | 5 | 32 [28,47] | 33 [28,42] | 0 |
| next--busy-750 | 5 | 472 [434,781] | 476 [461,494] | 4 |
| next--busy-1100 | 5 | 828 [806,833] | 821 [814,837] | -6 |
| next--lazy-marker | 0 | n/a | n/a | n/a |
| next--static-clock | 5 | 38 [27,46] | 44 [39,47] | 6 |
| next--paged-widget | 5 | 440 [423,738] | 487 [440,499] | 46 |
| next--disabled-terminal | 5 | 33 [26,35] | 29 [26,34] | -4 |
| next--two-bodies | 5 | 35 [26,39] | 33 [31,41] | -2 |
| next--recycled-ledger | 5 | 86 [70,87] | 79 [70,88] | -6 |
| next--ambiguous-units | 0 | n/a | n/a | n/a |
| status--quiet-lazy | 0 | n/a | n/a | n/a |
| status--unrelated-status | 5 | 35 [30,37] | 34 [30,38] | -2 |
| status--staged-more | 5 | 1497 [1492,1502] | 1509 [1496,1517] | 12 |
| status--busy-ledger | 0 | n/a | n/a | n/a |
| status--local-positions | 0 | n/a | n/a | n/a |
| status--finished-status | 5 | 32 [30,38] | 44 [39,54] | 12 |
| heldout--amber-market | 0 | n/a | n/a | n/a |
| heldout--quiet-shelf | 0 | n/a | n/a | n/a |
| heldout--field-kit | 0 | n/a | n/a | n/a |
| heldout--slow-cart | 0 | n/a | n/a | n/a |
| heldout--many-same | 0 | n/a | n/a | n/a |
| heldout--split-shelves | 0 | n/a | n/a | n/a |
| heldout--edge-labels | 0 | n/a | n/a | n/a |
| heldout--mixed-groups | 0 | n/a | n/a | n/a |
| heldout--long-list | 0 | n/a | n/a | n/a |
| heldout--unclear-boundary | 0 | n/a | n/a | n/a |

## Failures retained

- storefront--locale B5: 5/5 failures; observed counts 12; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- storefront--locale B6: 5/5 failures; observed counts 12; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- records--scopeFirst B5: 5/5 failures; observed counts 10; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- records--scopeFirst B6: 5/5 failures; observed counts 10; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- records--opaque B5: 5/5 failures; observed counts 3; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- records--opaque B6: 5/5 failures; observed counts 3; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- next--lazy-marker B6: 5/5 failures; observed counts 6; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- next--ambiguous-units B5: 5/5 failures; observed counts 2; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- next--ambiguous-units B6: 5/5 failures; observed counts 2; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- status--quiet-lazy B5: 5/5 failures; observed counts 2; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- status--busy-ledger B5: 5/5 failures; observed counts 4; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- status--busy-ledger B6: 5/5 failures; observed counts 4; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- status--local-positions B5: 5/5 failures; observed counts 3; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--amber-market B5: 5/5 failures; observed counts 4; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--amber-market B6: 5/5 failures; observed counts 4; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--quiet-shelf B5: 5/5 failures; observed counts 4; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--quiet-shelf B6: 5/5 failures; observed counts 4; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--field-kit B5: 5/5 failures; observed counts 4; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--field-kit B6: 5/5 failures; observed counts 4; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--slow-cart B5: 5/5 failures; observed counts 4; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--slow-cart B6: 5/5 failures; observed counts 4; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--many-same B5: 5/5 failures; observed counts 5; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--many-same B6: 5/5 failures; observed counts 5; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--split-shelves B5: 5/5 failures; observed counts 2; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--split-shelves B6: 5/5 failures; observed counts 2; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--edge-labels B5: 5/5 failures; observed counts 4; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--edge-labels B6: 5/5 failures; observed counts 4; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--mixed-groups B5: 5/5 failures; observed counts 4; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--mixed-groups B6: 5/5 failures; observed counts 4; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--long-list B5: 5/5 failures; observed counts 7; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--long-list B6: 5/5 failures; observed counts 7; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--unclear-boundary B5: 5/5 failures; observed counts 4; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.
- heldout--unclear-boundary B6: 5/5 failures; observed counts 4; errors 0; unsafe requests 0. See evidence.json.gz and report.json for each missing/extra occurrence, public grade and unresolved condition.

## Limits

All previously opened fixtures are development data. The new 10-case set was independently authored by gpt-5.6-luna at low effort in a separate context, same provider. It is synthetic and not a representative sample of real websites. The author and reviewer are LLMs, not model-task participants. No parameter counts are provided by the model catalog; the small tier was used. All candidate completeness claims remain partial, which is not evidence of completeness calibration. Numeric parsing, arbitrary requested scope, identity-free virtualization and snapshot consistency remain open. Timings exclude browser provisioning/open_tab and include restoration. Initial delayed work may occur before the timed RPC. No production promotion follows.
