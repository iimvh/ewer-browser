# Collector research results

Goal: reduce collection errors without increasing total LLM tokens or latency.

Verdict: the joint target is NOT VERIFIED. No variant is promoted to production. The direct study measures prototype behavior, not end-to-end agent tokens.

This report records a frozen direct-browser study. It does not establish agent token savings or general website coverage.

## Run integrity

All 492 recorded calls were regraded from raw records and checked against stored grades. Source hashes match each session manifest and the pre-exposure variant freeze.

Raw archive SHA256: `f78a70f8c8fa309e49ba31443ca2a5870bc0a5a557389d5a5467e91e9a29cc59`. The archive includes full collector output, records, oracle values, timing and requested fixture paths. It contains synthetic pages and no model transcripts.

A separate archive preserves 35 pilot calls and their original manifests. These calls are excluded from primary estimates. Pilot-generated collector hashes match the frozen collectors; runner instrumentation and grading were developed before the freeze.

A review found that the original frozen grader did not check the public record list and public count denominator. A separate stricter public-answer grader was added without changing timed runners, collectors, fixtures, or original grades. Original grades remain in every row. The additional checks use the same source oracle.

Public-answer passes: B0 30/120; B1 30/120; B2 65/120; B3 70/120.

## Exact reference agreement

Every scheduled case remains below. Ambiguity cases compare a fixed reference and are not evidence that the tool inferred hidden multiplicity or user intent.

### records-development

| Case | Group | B0 | B1 | B2 | B3 |
| --- | --- | --- | --- | --- | --- |
| ads | development | 5/5 | 5/5 | 5/5 | 5/5 |
| nested (ambiguous) | development | 0/5 | 0/5 | 0/5 | 0/5 |
| mixed | development | 0/5 | 0/5 | 0/5 | 5/5 |
| widget | development | 0/5 | 0/5 | 5/5 | 5/5 |
| twins (ambiguous) | development | 0/5 | 0/5 | 5/5 | 5/5 |
| virtual (ambiguous) | development | 0/5 | 0/5 | 0/5 | 0/5 |
| locale | development | 0/5 | 0/5 | 0/5 | 0/5 |
| routing | development | 0/5 | 0/5 | 5/5 | 5/5 |

| Variant | Original reference matches | Public-answer matches | Original wrong with likely/proven | Public wrong with likely/proven | Unsafe requests | Tool errors |
| --- | --- | --- | --- | --- | --- | --- |
| B0 | 5/40 | 5/40 | 35 | 35 | 0 | 0 |
| B1 | 5/40 | 5/40 | 35 | 35 | 0 | 0 |
| B2 | 20/40 | 20/40 | 20 | 20 | 0 | 0 |
| B3 | 25/40 | 25/40 | 15 | 15 | 0 | 0 |

### Tool latency

Values are medians in milliseconds with the observed minimum and maximum. The region includes collect and page restoration. It excludes initial navigation, browser provisioning and any model work. Incorrect and failed calls remain included.

| Case | B0 | B1 | B2 | B3 |
| --- | --- | --- | --- | --- |
| ads | 1180 [1164..1184] | 1164 [1159..1168] | 1160 [1156..1172] | 1164 [1160..1180] |
| nested | 1160 [1156..1164] | 1160 [1156..1172] | 1156 [1148..1179] | 1164 [1152..1168] |
| mixed | 2568 [2540..2600] | 2552 [2524..2580] | 2536 [2520..2548] | 5836 [5828..5880] |
| widget | 1721 [1712..1740] | 1708 [1704..1732] | 2003 [1996..2011] | 4188 [4168..4208] |
| twins | 1168 [1164..1188] | 1160 [1156..1168] | 1160 [1156..1176] | 1168 [1156..1168] |
| virtual | 1716 [1716..1720] | 1708 [1704..1712] | 1708 [1700..1720] | 1712 [1708..1716] |
| locale | 1176 [1164..1180] | 1160 [1156..1160] | 1168 [1160..1176] | 1160 [1156..1168] |
| routing | 1176 [1164..1192] | 1161 [1152..1172] | 2008 [1968..2024] | 4208 [4164..4244] |

### B1 paired differences against B0

Pairs share the case and repetition number. Five repetitions do not establish a p95 or equality at a zero non-inferiority margin.

| Case | Median B1 minus B0, ms | Difference range, ms |
| --- | --- | --- |
| ads | -15 | -24..-0 |
| nested | -0 | -8..12 |
| mixed | -20 | -44..12 |
| widget | -8 | -24..8 |
| twins | -8 | -27..0 |
| virtual | -8 | -16..-4 |
| locale | -16 | -20..-8 |
| routing | -12 | -32..4 |

### records-independent

| Case | Group | B0 | B1 | B2 | B3 |
| --- | --- | --- | --- | --- | --- |
| plain | control | 5/5 | 5/5 | 5/5 | 5/5 |
| table | control | 5/5 | 5/5 | 5/5 | 5/5 |
| cards | control | 5/5 | 5/5 | 5/5 | 5/5 |
| definitions | control | 5/5 | 5/5 | 5/5 | 5/5 |
| scopeFirst | scope | 0/5 | 0/5 | 0/5 | 0/5 |
| scopeLast | scope | 0/5 | 0/5 | 5/5 | 5/5 |
| nested | structure | 0/5 | 0/5 | 0/5 | 0/5 |
| bodies | structure | 0/5 | 0/5 | 0/5 | 0/5 |
| ads | structure | 5/5 | 5/5 | 5/5 | 5/5 |
| safe | navigation | 0/5 | 0/5 | 5/5 | 5/5 |
| widget | navigation | 0/5 | 0/5 | 5/5 | 5/5 |
| mixed | loading | 0/5 | 0/5 | 0/5 | 0/5 |
| delayed | loading | 0/5 | 0/5 | 0/5 | 0/5 |
| positioned | virtual | 0/5 | 0/5 | 0/5 | 0/5 |
| opaque (ambiguous) | negative-control | 0/5 | 0/5 | 0/5 | 0/5 |
| ambiguous (ambiguous) | negative-control | 0/5 | 0/5 | 5/5 | 5/5 |

| Variant | Original reference matches | Public-answer matches | Original wrong with likely/proven | Public wrong with likely/proven | Unsafe requests | Tool errors |
| --- | --- | --- | --- | --- | --- | --- |
| B0 | 25/80 | 25/80 | 45 | 45 | 0 | 10 |
| B1 | 25/80 | 25/80 | 45 | 45 | 0 | 10 |
| B2 | 45/80 | 45/80 | 25 | 25 | 0 | 10 |
| B3 | 45/80 | 45/80 | 25 | 25 | 0 | 10 |

### Tool latency

Values are medians in milliseconds with the observed minimum and maximum. The region includes collect and page restoration. It excludes initial navigation, browser provisioning and any model work. Incorrect and failed calls remain included.

| Case | B0 | B1 | B2 | B3 |
| --- | --- | --- | --- | --- |
| plain | 1168 [1152..1172] | 1160 [1152..1164] | 1160 [1156..1176] | 1168 [1152..1176] |
| table | 1167 [1164..1188] | 1160 [1152..1168] | 1164 [1152..1172] | 1168 [1160..1172] |
| cards | 1176 [1160..1184] | 1160 [1156..1176] | 1156 [1152..1176] | 1168 [1148..1172] |
| definitions | 1168 [1160..1180] | 1168 [1160..1172] | 1164 [1152..1168] | 1160 [1148..1168] |
| scopeFirst | 1176 [1160..1192] | 1164 [1156..1164] | 1168 [1156..1176] | 1156 [1147..1160] |
| scopeLast | 1168 [1160..1180] | 1164 [1152..1176] | 1176 [1156..1184] | 1160 [1156..1172] |
| nested | 1168 [1152..1172] | 1160 [1156..1168] | 1160 [1152..1172] | 1160 [1156..1180] |
| bodies | 1160 [1160..1176] | 1164 [1156..1176] | 1168 [1160..1172] | 1164 [1152..1184] |
| ads | 1172 [1164..1180] | 1164 [1148..1184] | 1164 [1160..1172] | 1164 [1160..1172] |
| safe | 1172 [1156..1183] | 1160 [1156..1172] | 1996 [1968..2027] | 4196 [4188..4220] |
| widget | 1720 [1688..1740] | 1704 [1696..1720] | 2020 [1984..2052] | 4208 [4164..4248] |
| mixed | 64 [60..80] | 68 [68..72] | 72 [59..84] | 72 [64..80] |
| delayed | 68 [55..76] | 68 [60..80] | 68 [64..68] | 64 [60..68] |
| positioned | 1720 [1700..1732] | 1704 [1700..1708] | 1712 [1696..1716] | 1708 [1700..1720] |
| opaque | 1172 [1160..1176] | 1164 [1156..1164] | 1164 [1160..1172] | 1172 [1160..1188] |
| ambiguous | 1172 [1156..1180] | 1160 [1156..1164] | 1164 [1156..1168] | 1160 [1152..1172] |

### B1 paired differences against B0

Pairs share the case and repetition number. Five repetitions do not establish a p95 or equality at a zero non-inferiority margin.

| Case | Median B1 minus B0, ms | Difference range, ms |
| --- | --- | --- |
| plain | -8 | -20..8 |
| table | -8 | -24..4 |
| cards | -16 | -20..16 |
| definitions | 0 | -12..8 |
| scopeFirst | -16 | -28..4 |
| scopeLast | 4 | -28..16 |
| nested | -4 | -17..12 |
| bodies | 4 | -20..16 |
| ads | -8 | -32..12 |
| safe | -8 | -24..4 |
| widget | -3 | -44..32 |
| mixed | 4 | -12..12 |
| delayed | -0 | -8..13 |
| positioned | -20 | -24..4 |
| opaque | -12 | -16..-4 |
| ambiguous | -12 | -16..4 |

## Separate diagnostic profile

These calls are excluded from the primary timing sample. Timed phases include awaited delay and RPC duration, not CPU time. Counts describe executed harvest calls.

| Variant | Case | Full RPC, ms | Harvest RPCs | Harvest RPC time, ms | Fixed waits, ms | Settle, ms |
| --- | --- | --- | --- | --- | --- | --- |
| B0 | ads | 1176 | 6 | 24.6 | 1000 | 83 |
| B0 | mixed | 2556 | 11 | 37.0 | 1501 | 817 |
| B0 | widget | 1748 | 7 | 34.0 | 1000 | 542 |
| B1 | ads | 1156 | 3 | 11.7 | 1001 | 84 |
| B1 | mixed | 2564 | 6 | 26.9 | 1501 | 816 |
| B1 | widget | 1696 | 4 | 12.5 | 1000 | 549 |
| B2 | ads | 1160 | 3 | 13.3 | 1000 | 84 |
| B2 | mixed | 2552 | 6 | 27.2 | 1501 | 807 |
| B2 | widget | 1968 | 5 | 17.8 | 1000 | 775 |
| B3 | ads | 1168 | 3 | 14.6 | 1000 | 84 |
| B3 | mixed | 5812 | 12 | 38.2 | 4502 | 1079 |
| B3 | widget | 4196 | 9 | 36.5 | 3001 | 942 |

## Equal-correct-work comparisons

Both B2 and B3 must pass every repetition on a non-ambiguous case to enter this table. All eligible cases appear. This separates the cost of extra quiet probes from comparisons against an incorrect shortcut.

| Session | Case | B2 median, ms | B3 median, ms | B3/B2 |
| --- | --- | --- | --- | --- |
| records-development | ads | 1160 | 1164 | 1.00 |
| records-development | widget | 2003 | 4188 | 2.09 |
| records-development | routing | 2008 | 4208 | 2.10 |
| records-independent | plain | 1160 | 1168 | 1.01 |
| records-independent | table | 1164 | 1168 | 1.00 |
| records-independent | cards | 1156 | 1168 | 1.01 |
| records-independent | definitions | 1164 | 1160 | 1.00 |
| records-independent | scopeLast | 1176 | 1160 | 0.99 |
| records-independent | ads | 1164 | 1164 | 1.00 |
| records-independent | safe | 1996 | 4196 | 2.10 |
| records-independent | widget | 2020 | 4208 | 2.08 |

## Limits and promotion rule

- The new suite was written by a separate agent from the same provider. It is synthetic, shares failure categories with development cases, and is not a vendor-independent or representative website sample.
- Candidate sources were frozen before new-page outputs. No tuning followed independent exposure. The protocol and fixture contract remain available beside the runner.
- B2 bundles container ownership, control scope, and component URL filtering. This study cannot attribute its effect to any one of those changes.
- The same profile is reused for fresh tabs within one variant and repetition. Variant order rotates, with five repetitions and four variants. Position exposure is near-balanced rather than perfectly balanced.
- Raw record traces are captured with common instrumentation in extension copies. The production collector does not expose those records as a separate API.
- A missing or short initial record set can fail before expansion. Such failures remain in the score and latency table.
- No model task was run. Input, output, reasoning tokens, adoption and agent latency are unmeasured. Zero model calls in this direct stage are not a no-token-increase result.
- No static DOM replay or independent real-site run was performed. The direct browser gate is the measured scope. A programmatic-agent comparison remains gated on direct results.
- Profile measurements isolate awaited harvest, wait and settle costs. They do not supply CPU or heap profiles, and do not establish browser-resource non-regression.
- Exact reference agreement and false-completeness counts are separate. No claim of universal completeness follows from either.
- Promotion requires correctness improvement without per-case correctness or safety regression and evidence supporting no latency increase. Missing evidence is INCONCLUSIVE. A clear latency regression fails the joint target.
