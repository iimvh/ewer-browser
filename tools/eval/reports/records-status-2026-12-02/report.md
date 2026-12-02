# Status frontier follow-up results

Goal: repair B4 lazy-loading coverage without hiding its original regression or claiming unmeasured model savings.

Primary calls: 200. Excluded B5 development pilot calls: 14. Raw archive SHA256: `4cd92881ef059d11f1b107ef2fefad7dad95575bbbdca7e90de4fd0dc41e4e7d`.

B4 remains unchanged. B5 only adds scoped status-based continuation and loading checks. Both variants report partial. Zero confident-wrong claims are not calibrated completeness. The original 14-page set is now development; the six-page set was independently authored and frozen before candidate exposure. Same-provider synthetic authorship is not representative real-web validation.

One driver preflight attempted the six-page phase before its source was copied and failed before a manifest or collector call. The original error is preserved. The pilot and all measured generated sources are also preserved.

## records-status-opened

| Variant | Original matches | Public matches | Errors | Unsafe |
| --- | --- | --- | --- | --- |
| B4 | 60/70 | 60/70 | 0 | 0 |
| B5 | 65/70 | 65/70 | 0 | 0 |

| Case | B4 matches; median ms [range] | B5 matches; median ms [range] |
| --- | --- | --- |
| ambiguous-units (ambiguous) | 0/5; 228 [220..236] | 0/5; 228 [220..248] |
| busy-1100 | 5/5; 852 [844..856] | 5/5; 864 [852..869] |
| busy-180 | 5/5; 68 [63..72] | 5/5; 68 [64..72] |
| busy-750 | 5/5; 512 [504..515] | 5/5; 512 [504..532] |
| disabled-terminal | 5/5; 64 [60..76] | 5/5; 68 [60..72] |
| lazy-marker | 0/5; 60 [60..71] | 5/5; 616 [600..632] |
| one-then-more | 5/5; 508 [500..512] | 5/5; 500 [496..508] |
| paged-widget | 5/5; 288 [264..312] | 5/5; 288 [287..308] |
| plain-list | 5/5; 64 [64..79] | 5/5; 65 [60..72] |
| plain-table | 5/5; 72 [60..76] | 5/5; 68 [68..72] |
| recycled-ledger | 5/5; 140 [136..148] | 5/5; 156 [148..160] |
| static-clock | 5/5; 64 [64..64] | 5/5; 68 [64..96] |
| two-bodies | 5/5; 72 [68..84] | 5/5; 68 [60..72] |
| two-then-more | 5/5; 500 [492..520] | 5/5; 508 [492..512] |

### Equal correct work

Both variants must pass every repetition and the case must be non-ambiguous. All eligible cases appear.

| Case | B4 median ms | B5 median ms | B5/B4 |
| --- | --- | --- | --- |
| busy-1100 | 852 | 864 | 1.014 |
| busy-180 | 68 | 68 | 0.999 |
| busy-750 | 512 | 512 | 1.000 |
| disabled-terminal | 64 | 68 | 1.064 |
| one-then-more | 508 | 500 | 0.984 |
| paged-widget | 288 | 288 | 1.001 |
| plain-list | 64 | 65 | 1.006 |
| plain-table | 72 | 68 | 0.944 |
| recycled-ledger | 140 | 156 | 1.114 |
| static-clock | 64 | 68 | 1.069 |
| two-bodies | 72 | 68 | 0.943 |
| two-then-more | 500 | 508 | 1.016 |

## records-status-fresh

| Variant | Original matches | Public matches | Errors | Unsafe |
| --- | --- | --- | --- | --- |
| B4 | 10/30 | 10/30 | 0 | 0 |
| B5 | 15/30 | 15/30 | 0 | 0 |

| Case | B4 matches; median ms [range] | B5 matches; median ms [range] |
| --- | --- | --- |
| busy-ledger | 0/5; 952 [940..960] | 0/5; 952 [932..964] |
| finished-status | 5/5; 72 [60..76] | 5/5; 76 [64..77] |
| local-positions | 0/5; 68 [60..72] | 0/5; 64 [60..76] |
| quiet-lazy | 0/5; 72 [64..72] | 0/5; 64 [60..83] |
| staged-more | 0/5; 200 [192..208] | 5/5; 1540 [1524..1548] |
| unrelated-status | 5/5; 72 [64..88] | 5/5; 72 [60..77] |

### Equal correct work

Both variants must pass every repetition and the case must be non-ambiguous. All eligible cases appear.

| Case | B4 median ms | B5 median ms | B5/B4 |
| --- | --- | --- | --- |
| finished-status | 72 | 76 | 1.055 |
| unrelated-status | 72 | 72 | 0.998 |

## Decision and limits

No per-case correctness regression was observed in this follow-up. This does not establish the full joint target.

- Complete answer failures remain failures even when the public status says partial. The six new cases are a falsification set, not a random website sample.
- Different loading phrases, relations, and external pagination can remain unsupported. No finite keyword list or structural path proves a generic page contract.
- The scoped status rules are heuristic. Model tokens, recovery calls, stable snapshots, CPU and heap cost are unmeasured.
- Timing includes collect and restoration and excludes initial navigation/profile setup. Correct waiting can take longer than a prior fast error. A small timing difference does not prove zero-margin non-regression.
- No B5 tuning followed six-page exposure. B4 failures and original reports remain unchanged. No model task or real-site generalization claim is made.
