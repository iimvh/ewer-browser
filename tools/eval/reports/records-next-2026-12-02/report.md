# Evidence-directed collector results

Goal: improve exact collection without increasing end-to-end tokens or latency.

Verdict: NOT VERIFIED. A per-case correctness regression prevents production promotion.

These are direct browser measurements. End-to-end model tokens remain unmeasured. B4 reports partial rather than claiming a generic completeness certificate.

Primary calls: 570. Diagnostic calls: 9. Excluded development pilot calls preserved: 56.
Raw archive SHA256: `2cd07358ca5ec091f5065ff1cd3da8127be86d24e02416449b621762d175042a`. All rows were regraded; generated sources match each manifest.

## Integrity and scope

B0-B3 sources, previous measurements and graders remain unchanged. The old 24 cases are development data. Fourteen new synthetic cases were authored by a separate agent from the same provider and frozen before B4 was exposed. They are not a representative real-site sample. B4 was not tuned after exposure. Source snapshots for every measured variant and every pilot are archived. Earlier pilot snapshots were reconstructed after development edits and checked against their original cryptographic hashes.

The existing pure numeric parser is retained. Unknown user intent, unstable business-data snapshots and identity-free multiplicity remain unresolved. Correct raw extraction is measured independently from confidence wording.

## records-next-development

| Variant | Original matches | Public matches | Wrong likely/proven | Partial reports | Tool errors | Unsafe |
| --- | --- | --- | --- | --- | --- | --- |
| B2 | 20/40 | 20/40 | 20 | 5 | 0 | 0 |
| B3 | 25/40 | 25/40 | 15 | 5 | 0 | 0 |
| B4 | 35/40 | 35/40 | 0 | 40 | 0 | 0 |

Every case remains below. Ambiguous cases are reference agreement only, not proof of inferred identity or intent. Times are collect-RPC medians in milliseconds, with minimum and maximum. Errors and wrong answers remain in the table.

| Case | B2 matches; ms | B3 matches; ms | B4 matches; ms |
| --- | --- | --- | --- |
| ads | 5/5; 1160 [1160..1172] | 5/5; 1164 [1160..1172] | 5/5; 68 [67..72] |
| locale | 0/5; 1160 [1152..1164] | 0/5; 1164 [1156..1172] | 0/5; 64 [64..68] |
| mixed | 0/5; 2544 [2536..2556] | 5/5; 5840 [5800..5888] | 5/5; 616 [604..720] |
| nested (ambiguous) | 0/5; 1160 [1156..1188] | 0/5; 1160 [1156..1168] | 5/5; 64 [64..84] |
| routing | 5/5; 2008 [1980..2040] | 5/5; 4204 [4172..4236] | 5/5; 232 [220..325] |
| twins (ambiguous) | 5/5; 1160 [1152..1220] | 5/5; 1164 [1160..1176] | 5/5; 64 [60..72] |
| virtual (ambiguous) | 0/5; 1708 [1696..1716] | 0/5; 1708 [1700..1720] | 5/5; 200 [192..208] |
| widget | 5/5; 2012 [1984..2072] | 5/5; 4188 [4168..4208] | 5/5; 224 [216..244] |

### Equal-correct-work latency

All eligible non-ambiguous cases appear. Both sides must pass the stricter public-answer check in every repetition. Ratios below one favor B4.

| Case | Baseline | Median baseline, ms | Median B4, ms | B4 / baseline |
| --- | --- | --- | --- | --- |
| ads | B2 | 1160 | 68 | 0.059 |
| ads | B3 | 1164 | 68 | 0.059 |
| mixed | B3 | 5840 | 616 | 0.105 |
| routing | B2 | 2008 | 232 | 0.116 |
| routing | B3 | 4204 | 232 | 0.055 |
| widget | B2 | 2012 | 224 | 0.111 |
| widget | B3 | 4188 | 224 | 0.053 |
## records-next-known

| Variant | Original matches | Public matches | Wrong likely/proven | Partial reports | Tool errors | Unsafe |
| --- | --- | --- | --- | --- | --- | --- |
| B2 | 45/80 | 45/80 | 25 | 5 | 10 | 0 |
| B3 | 45/80 | 45/80 | 25 | 5 | 10 | 0 |
| B4 | 70/80 | 70/80 | 0 | 80 | 0 | 0 |

Every case remains below. Ambiguous cases are reference agreement only, not proof of inferred identity or intent. Times are collect-RPC medians in milliseconds, with minimum and maximum. Errors and wrong answers remain in the table.

| Case | B2 matches; ms | B3 matches; ms | B4 matches; ms |
| --- | --- | --- | --- |
| ads | 5/5; 1160 [1156..1168] | 5/5; 1160 [1152..1176] | 5/5; 72 [60..76] |
| ambiguous (ambiguous) | 5/5; 1160 [1156..1164] | 5/5; 1160 [1156..1172] | 5/5; 64 [56..72] |
| bodies | 0/5; 1164 [1156..1176] | 0/5; 1168 [1160..1184] | 5/5; 64 [60..80] |
| cards | 5/5; 1164 [1156..1184] | 5/5; 1164 [1152..1173] | 5/5; 72 [64..72] |
| definitions | 5/5; 1160 [1156..1168] | 5/5; 1160 [1152..1172] | 5/5; 68 [60..84] |
| delayed | 0/5; 64 [60..68] | 0/5; 60 [56..72] | 5/5; 408 [396..412] |
| mixed | 0/5; 64 [60..68] | 0/5; 64 [60..76] | 5/5; 812 [800..839] |
| nested | 0/5; 1160 [1152..1172] | 0/5; 1160 [1148..1164] | 5/5; 65 [64..68] |
| opaque (ambiguous) | 0/5; 1160 [1156..1168] | 0/5; 1172 [1152..1176] | 0/5; 224 [212..231] |
| plain | 5/5; 1164 [1160..1180] | 5/5; 1164 [1160..1172] | 5/5; 64 [60..76] |
| positioned | 0/5; 1712 [1708..1720] | 0/5; 1708 [1700..1712] | 5/5; 180 [172..192] |
| safe | 5/5; 2004 [1991..2032] | 5/5; 4200 [4152..4240] | 5/5; 232 [204..248] |
| scopeFirst | 0/5; 1164 [1156..1168] | 0/5; 1156 [1152..1164] | 0/5; 64 [60..76] |
| scopeLast | 5/5; 1168 [1152..1184] | 5/5; 1160 [1152..1176] | 5/5; 64 [60..76] |
| table | 5/5; 1164 [1156..1180] | 5/5; 1164 [1156..1176] | 5/5; 76 [64..84] |
| widget | 5/5; 1992 [1972..2028] | 5/5; 4196 [4172..4208] | 5/5; 228 [228..240] |

### Equal-correct-work latency

All eligible non-ambiguous cases appear. Both sides must pass the stricter public-answer check in every repetition. Ratios below one favor B4.

| Case | Baseline | Median baseline, ms | Median B4, ms | B4 / baseline |
| --- | --- | --- | --- | --- |
| ads | B2 | 1160 | 72 | 0.062 |
| ads | B3 | 1160 | 72 | 0.062 |
| cards | B2 | 1164 | 72 | 0.062 |
| cards | B3 | 1164 | 72 | 0.062 |
| definitions | B2 | 1160 | 68 | 0.058 |
| definitions | B3 | 1160 | 68 | 0.058 |
| plain | B2 | 1164 | 64 | 0.055 |
| plain | B3 | 1164 | 64 | 0.055 |
| safe | B2 | 2004 | 232 | 0.116 |
| safe | B3 | 4200 | 232 | 0.055 |
| scopeLast | B2 | 1168 | 64 | 0.054 |
| scopeLast | B3 | 1160 | 64 | 0.055 |
| table | B2 | 1164 | 76 | 0.065 |
| table | B3 | 1164 | 76 | 0.065 |
| widget | B2 | 1992 | 228 | 0.114 |
| widget | B3 | 4196 | 228 | 0.054 |
## records-next-fresh

| Variant | Original matches | Public matches | Wrong likely/proven | Partial reports | Tool errors | Unsafe |
| --- | --- | --- | --- | --- | --- | --- |
| B2 | 30/70 | 30/70 | 15 | 0 | 25 | 0 |
| B3 | 30/70 | 30/70 | 15 | 0 | 25 | 0 |
| B4 | 60/70 | 60/70 | 0 | 70 | 0 | 0 |

Every case remains below. Ambiguous cases are reference agreement only, not proof of inferred identity or intent. Times are collect-RPC medians in milliseconds, with minimum and maximum. Errors and wrong answers remain in the table.

| Case | B2 matches; ms | B3 matches; ms | B4 matches; ms |
| --- | --- | --- | --- |
| ambiguous-units (ambiguous) | 0/5; 1164 [1156..1168] | 0/5; 1164 [1152..1172] | 0/5; 236 [228..244] |
| busy-1100 | 0/5; 71 [64..76] | 0/5; 64 [60..76] | 5/5; 848 [836..868] |
| busy-180 | 5/5; 1156 [1152..1172] | 5/5; 1168 [1156..1176] | 5/5; 68 [68..72] |
| busy-750 | 0/5; 64 [60..72] | 0/5; 60 [60..76] | 5/5; 504 [500..524] |
| disabled-terminal | 5/5; 1164 [1152..1176] | 5/5; 1160 [1160..1168] | 5/5; 68 [64..143] |
| lazy-marker | 5/5; 2256 [2252..2276] | 5/5; 2252 [2248..2260] | 0/5; 68 [65..84] |
| one-then-more | 0/5; 76 [56..84] | 0/5; 72 [60..76] | 5/5; 500 [500..564] |
| paged-widget | 0/5; 64 [64..80] | 0/5; 72 [60..76] | 5/5; 292 [247..360] |
| plain-list | 5/5; 1164 [1152..1208] | 5/5; 1164 [1156..1169] | 5/5; 64 [63..72] |
| plain-table | 5/5; 1164 [1156..1204] | 5/5; 1164 [1152..1168] | 5/5; 72 [64..80] |
| recycled-ledger | 0/5; 1164 [1156..1180] | 0/5; 1168 [1148..1176] | 5/5; 152 [143..164] |
| static-clock | 5/5; 1156 [1152..1160] | 5/5; 1160 [1160..1168] | 5/5; 64 [64..80] |
| two-bodies | 0/5; 1160 [1152..1176] | 0/5; 1160 [1152..1168] | 5/5; 68 [60..76] |
| two-then-more | 0/5; 64 [64..80] | 0/5; 64 [60..72] | 5/5; 512 [492..524] |

### Equal-correct-work latency

All eligible non-ambiguous cases appear. Both sides must pass the stricter public-answer check in every repetition. Ratios below one favor B4.

| Case | Baseline | Median baseline, ms | Median B4, ms | B4 / baseline |
| --- | --- | --- | --- | --- |
| busy-180 | B2 | 1156 | 68 | 0.059 |
| busy-180 | B3 | 1168 | 68 | 0.058 |
| disabled-terminal | B2 | 1164 | 68 | 0.058 |
| disabled-terminal | B3 | 1160 | 68 | 0.059 |
| plain-list | B2 | 1164 | 64 | 0.055 |
| plain-list | B3 | 1164 | 64 | 0.055 |
| plain-table | B2 | 1164 | 72 | 0.062 |
| plain-table | B3 | 1164 | 72 | 0.062 |
| static-clock | B2 | 1156 | 64 | 0.055 |
| static-clock | B3 | 1160 | 64 | 0.055 |

## Correctness regressions against B2

- records-next-fresh/lazy-marker: B2 5/5, B4 0/5.

## Diagnostic phases

Component times are awaited RPC or wait durations, not CPU measurements. B4 also records these small phase counters during primary calls; old variants record component times only in this separate diagnostic.

| Variant | Case | Total, ms | Harvest, ms | Fixed wait, ms | Settle, ms | Advance, ms | Navigation, ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| B2 | ads | 1160 | 8.9 | 1000 | 83 | 0 | 0 |
| B2 | mixed | 2540 | 24.9 | 1501 | 818 | 0 | 42 |
| B2 | widget | 2008 | 19.7 | 1000 | 785 | 0 | 35 |
| B3 | ads | 1157 | 13.0 | 1000 | 84 | 0 | 0 |
| B3 | mixed | 5852 | 46.3 | 4502 | 1082 | 0 | 41 |
| B3 | widget | 4183 | 37.9 | 3001 | 939 | 0 | 36 |
| B4 | ads | 68 | 6.0 | 0 | 0 | 0 | 0 |
| B4 | mixed | 648 | 47.7 | 0 | 0 | 371 | 107 |
| B4 | widget | 224 | 18.4 | 0 | 0 | 0 | 101 |

## Decision and limitations

A per-case correctness regression fails the direct promotion rule. No production promotion.

- B4 always emits partial completeness. Its zero confident-wrong count is not evidence of calibrated completeness. Exact multiset and public-answer matches carry the data result.
- Collect timing excludes initial navigation. Some initial loading occurs before the timed region. Initial loading failures can be faster than correct waiting; they are not evidence that the failed collector is more efficient at the same work.
- Discovery, ownership, position handling, conditional expansion and waiting changed together. This study does not attribute gains to an individual component.
- Atomic candidate pruning and merging perform pairwise checks. Large-DOM CPU complexity and memory use remain unmeasured; these results do not establish a linear extraction bound.
- Scroll moved means geometry changed, not data arrived. Async loaders without supported progress evidence can be missed. Conservative partial reporting does not repair missing records.
- The loop deadline is not a hard cancellation guarantee for awaited navigation or restoration.
- Five repetitions do not prove a stable p95 or universal zero-margin non-regression. Rotation is near-balanced.
- No actual model usage, competent programmatic-agent comparison, independent real-site result, CPU profile or heap profile is claimed.
