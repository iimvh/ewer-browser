# Explicit evidence repairs false status waiting, with a remaining latency tradeoff

Goal: find the earliest invalid inference, repair it, and evaluate the repair without replacing unfavorable results. The research implementation now separates continuation offers, declared pending work, observed progress, and uncertainty. All 660 frozen calls were retained and regraded. E1500 repairs quiet-lazy and removes neutral-status scroll waiting, but still fails the joint no-latency-increase target. Production is unchanged.

## First principles and the repair

The collector observes a finite DOM/ARIA history. A static page and one with a hidden delayed append can have the same observed prefix. If the collector stops at that prefix, it can miss the delayed rows; if it waits, it spends time on the static page. DOM quiet and neutral status wording cannot resolve this distinction or prove completeness. The real-browser contract test checks an identical rendered prefix before a scheduled append, then contrasts successful bounded observation with a static lookalike that consumes its observation time.

The first incorrect inference in B6/B7 was turning generic nonterminal status into work that warranted waiting. The repair starts at the observation/decision boundary, using the unchanged S structural ownership and record ledger. `offers` describe controls, structural continuation hypotheses or scoped positive instructions. `pending` describes declared ARIA/progress/loading state, not independently proven network activity. Other text remains `uncertainty`. Terminal `Loading complete` is excluded, and loading statuses inside the selected container are supported without treating record text as a status.

```mermaid
flowchart LR
  DOM[DOM and ARIA] --> Observe[Observe evidence]
  Observe --> Pending[Declared pending]
  Observe --> Offer[Continuation offer]
  Observe --> Unknown[Uncertainty]
  Pending --> Wait[Bounded operation wait]
  Offer --> Action[Click, scroll or owned Next]
  Action --> Progress[Record change, movement or settled declaration]
  Action --> Probe[Unconfirmed scroll probe]
  Probe --> Budget[Subtract from shared budget]
  Unknown --> Partial[Keep completeness unknown]
```

E0 schedules no unconfirmed observation waiting. E1500 has one nominal 1500 ms exploration budget for the entire collection, with `B_next = max(0, B - measured_unconfirmed_time)`. Navigation does not replenish it. Declared pending and dispatched More operations retain separate 2500 ms action deadlines. The inherited overall deadline remains separate. Timer scheduling can overshoot a requested wait; the raw unconfirmed counter is not capped to hide overshoot. Geometry/frame processing and RPC overhead are not a zero-time guarantee. Progress signatures use selected record members, so a status-only mutation can settle a declaration without claiming record growth. Boundary and timeout remain uncertainty, and the original partial completeness output and strict graders remain unchanged.

## Fixed comparison

The [protocol](../../records-evidence-protocol.md) froze three variants, all 44 previously opened cases, five repetitions, rotating order and no retries. S is byte-exact historical control. E0 and E1500 share observation/advance code and differ only in the initial exploration budget. The 1500 ms choice was informed by the already opened 1300 ms quiet-lazy fixture; this is development evidence, not a fresh holdout. Historical invalid fixtures and prior negative results remain untouched.

| Measurement | S | E0 | E1500 |
| --- | ---: | ---: | ---: |
| Scheduled and retained | 220 | 220 | 220 |
| Strict raw/public successes | 195/220 | 195/220 | 200/220 |
| Cases correct in all five repetitions | 39/44 | 39/44 | 40/44 |
| quiet-lazy | 0/5 | 0/5 | 5/5 |
| lazy-marker | 5/5 | 5/5 | 5/5 |
| busy-ledger | 5/5 | 5/5 | 5/5 |
| local-positions | 5/5 | 5/5 | 5/5 |
| Tool/transport errors | 0 | 0 | 0 |
| Fixture-marked dangerous requests | 0 | 0 | 0 |

There is no opened-case accuracy regression relative to S. E0 still collects only two of six quiet-lazy records and fails all five repetitions; conservative wording does not turn those failures into success. E1500's only accuracy repair is quiet-lazy. All variants still fail storefront locale parsing, scopeFirst, opaque virtualization, and ambiguous-units. Passing ambiguity-labeled reference cases does not prove arbitrary scope or identity recovery.

## Equal-correct-work timing

Full collector RPC time includes restoration and excludes browser provisioning/open_tab. Comparisons below have five correct paired repetitions; paired differences are computed within repetition, not by subtracting medians.

| Case and measurement | Median ms | Observed range ms |
| --- | ---: | ---: |
| busy-ledger S RPC | 2285.374 | 2271.711 to 2304.058 |
| busy-ledger E1500 RPC | 2287.409 | 2251.187 to 2307.806 |
| busy-ledger paired E1500 minus S | -8.197 | -34.187 to 28.976 |
| busy-ledger E1500 uncertain boundary waiting | 0 | 0 to 0 |
| storefront virtual S RPC | 126.044 | 113.067 to 407.543 |
| storefront virtual E1500 RPC | 1600.414 | 1588.543 to 1615.851 |
| storefront virtual paired E1500 minus S | 1471.790 | 1192.871 to 1485.299 |
| storefront virtual E1500 uncertain boundary waiting | 1458.900 | 1441.100 to 1459.900 |

The busy-ledger neutral-status defect is removed: its raw traces contain zero uncertain boundary waiting, and the new S/E1500 timing ranges overlap. This is not a general speedup claim or a paired comparison with the earlier B7 run. On virtual, both sides produce the accepted records but E1500 spends its remaining exploration budget at an unconfirmed boundary. The virtual case remains ambiguity-labeled and included. Its separated observed ranges and action counters establish an unfavorable cost on this opened fixture. There was no CPU profile or population significance test.

Quiet-lazy E1500 RPC median is 1036.547 ms, range 1016.682 to 1041.510. S and E0 are incomplete, so their shorter calls are not speedups. Some of the fixture's 1300 ms delay elapses during open/ready before the timed collect RPC; an attempted scroll does not prove that scrolling caused loading. The three-way paired analysis includes every case and reports the paired-correct intersection. Small separated ranges such as records--ambiguous for E0/E1500 remain descriptive, not proof of a general regression.

**Do not promote E1500 for the joint target.** The state contract repair is concrete and tested; a universal promise of completeness plus no extra waiting is unsupported. No favorable-site search, model-task comparison or fresh-site efficacy claim followed this gate failure.

## Verification, provenance and limits

- Evidence SHA256 is `ae67f5666cc6ca4d3f7365eefc7008b6a9506972ba6157bcb92fa3e9f6d25bf6`. The archive includes all raw/public outputs and grades, record occurrences, errors, events, row wall-clock boundaries, phase/action counters, schedule, exact sources, generated modules, executed driver, freeze and host bytes.
- Calls ran from 2026-12-02 14:27:04.397 UTC to 14:37:24.562 UTC. Retained row intervals have zero overlaps. No browser validation or build was intentionally run concurrently with the timed study. Lightweight code review, text reads and a pure posthoc analysis unit test occurred during it. OS activity was not isolated.
- Runtime was Node 24.19.0 and Chrome 156.0.8078.4 on Windows with the frozen GNU release host. Live ablation, B7 and evidence source inventories remain unchanged at 23, 27 and 31 files respectively. The original workspace is clean. Explicit per-file Git line-ending attributes preserve the mixed byte formats already captured by these inventories despite `core.autocrlf=true`; all 81 source/checkout-filter comparisons match the freezes. This post-run repository metadata change does not alter runtime sources or archived evidence.
- Standalone verification rehydrated the archived grader, checked the trusted freeze, source/generated/driver/host hashes, historical Git fixture dependency, full schedule, every grade and source-derived task oracle. Published Markdown/JSON tables and all three paired projections were checked against the archive. The three-way analyzer was added post-freeze and reuses the existing two-way pure analysis; it does not change task selection or grading.
- `npm test` passed 71 Rust, 54 extension and 23 browser checks. The pre-freeze eval suite passed 68/68. A later concurrent full suite passed 68/69: the frozen historical B7 movement test returned `boundary` instead of `moved`. The B7 timer permits that outcome before its two-frame movement callback; contention is consistent with the symptom, but callback scheduling was not profiled. The failed raw log is retained. The final sequential suite passed 69/69; neither the frozen B7 test nor the 660 collector rows was changed or retried. E's timeout path checks physical movement, and its zero-budget movement browser regression passed.
- The [review record](review.md) retains accepted defects and a disputed budget interpretation. Auxiliary LLMs used `gpt-5.6-luna` at effort `low`; no LLM ran or graded a browser task. Parameter counts and a cross-provider reviewer were unavailable. Token usage and total agent latency are unmeasured.
- The finite English instruction/loading grammar can miss or misread declarations. Pending is a page claim, not authenticated application work. Snapshot consistency, locale parsing, desired scope, identity-free virtualization, hard lifecycle deadlines and calibrated completeness remain unresolved. A DOM-validated independent corpus and an explicit recall/latency policy are required before broader claims.

Fix Root Causes changed the repair location from downstream timeout handling to the observation contract. Model the Domain separated offers, declared work, progress and uncertainty. Explain the Number required equally correct pairs and retained virtual's added cost. Prove It Works required real-browser counterexamples and archive regrading. The append-only [decision trail](decisions.tsv) records both the failed advancement gate and the failed concurrent verification.
