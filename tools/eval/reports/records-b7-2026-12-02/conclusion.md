# B7 repairs collection but fails the no-latency-increase gate

Goal: identify the B6 fault, repair the supported mechanism and evaluate the next step without replacing unfavorable results. The work produced 120 factorial calls and 440 full opened-corpus calls. All 560 calls were retained and regraded. No collector retry, case exclusion, grade relaxation or post-freeze collector change occurred. Production is unchanged.

## What the ablation established

The [four-cell comparison](../records-ablation-2026-12-02/conclusion.md) separates ownership/identity and broad status waiting. Ownership-only S passes lazy-marker and busy-ledger 5/5; adding B6 waiting loses both. Waiting-only W reproduces lazy-marker failure without new ownership. Structure repairs local positions, while broad waiting is the only bundle that repairs quiet-lazy. Those observations justify separating movement from record growth. They do not establish unseen-site efficacy.

## B7 comparison on all 44 opened cases

S is the exact frozen ownership-only control. B7 retains ownership and changes the action boundary. Its result includes `status`, `moved`, `dataChanged`, `busy` and milliseconds. Real movement permits another scroll. At an uncertain physical boundary, it observes for the existing bounded budget. An exhausted observation leaves uncertainty but can fall through to owned Next. Completeness remains partial and numeric parsing is unchanged.

| Measurement | S | B7 |
| --- | ---: | ---: |
| Scheduled and retained calls | 220 | 220 |
| Strict raw and public successes | 195/220 | 200/220 |
| Cases correct in all five repetitions | 39/44 | 40/44 |
| quiet-lazy | 0/5 | 5/5 |
| lazy-marker | 5/5 | 5/5 |
| local-positions | 5/5 | 5/5 |
| busy-ledger | 5/5 | 5/5 |
| Tool or transport errors | 0 | 0 |
| Requests marked dangerous by fixtures | 0 | 0 |

No opened case loses accuracy against S. Inherited ambiguous references remain labeled and included; they are not proofs that arbitrary requested scope or identity-free duplicates are solved. All 44 original opened keys are pinned to the original archive SHA before freezing. The ten known-invalid new references from B6 remain in their original archive; this round does not replace their grades or claim a successful new holdout.

## Equal-correct-work latency rejects advancement

On busy-ledger, both configurations collect the same eight records correctly in all five repetitions. Full collector RPC time includes restoration and excludes browser provisioning/open_tab.

| Busy-ledger | Median milliseconds | Observed range milliseconds |
| --- | ---: | ---: |
| S RPC | 2256.147 | 2181.635 to 2329.414 |
| B7 RPC | 7333.015 | 7307.043 to 7367.979 |
| Paired B7 minus S | 5076.867 | 5003.679 to 5125.408 |
| B7 uncertain-boundary waiting | 5011.200 | 5006.400 to 5021.900 |

The five correct pairs have separated observed RPC ranges. Action traces show two boundary observations per B7 run with no movement, no data change and no busy indicator, each near the 2500ms limit. The B7 advance-phase median is 7013.9ms. These counters identify deliberate waiting as the dominant added wall time. No CPU profile or general speedup claim follows. Small timing differences on other cases remain descriptive rather than population significance claims.

B7 has no accuracy regression on this development corpus, but the added wait on informational status violates the no-latency-increase goal. An aggregate accuracy gain cannot cancel this per-case cost. **Do not promote B7 for the joint target.** No follow-up model-task comparison or favorable-site search was started after that failed direct gate.

## Fixture acceptance checks the trusted reference's rendered output

`records-fixture-gate.mjs` accepts USD fixture references only after checking an absolute HTTP URL, the complete rendered record multiset, duplicate multiplicity, the saved matched subset, count, full-string extrema and declared navigation/click/scroll evidence. It does not infer table-column semantics or certify other number formats. The trusted reference adapter logs commands it actually executes. Arbitrary untrusted action claims are not independently authenticated by the pure acceptance function.

The reference adapter ran all six existing status fixtures in real Chromium. It attempted the declared quiet scroll, exercised both Load more stages and both busy-ledger pages, and inspected local duplicate positions and the terminal negative control. Quiet-lazy can begin loading because its marker is already visible; an attempted scroll is not proof that scroll caused loading. The adapter checked actual DOM text against the saved oracle and a separate literal reference. All six passed. Unit tests reject the historical Choose-text mismatch, duplicate loss, relative URLs, threshold-filtered full-list oracles, numeric extrema, wrong matched subsets and missing reference actions. The historical eight-case invalid submission is rejected from its preserved source capsule.

This is validation infrastructure demonstrated on development data. It is not a new independently authored dataset or a website-generalization result. A DOM-validated independent set remains required before any unseen-site claim. The direct latency failure is sufficient to stop advancement in this round.

## Evidence and limits

- Factorial evidence SHA256: `d09cf111e9db759b323f0e6dab17cadfc3230a444115df45c5ab34ba460837ca`.
- B7 evidence SHA256: `a10dc91463bb34b4af2edfdc338e5ee9b249075eabd16da4b10e5e2983e7294c`.
- The archives include every output, record occurrence, public/raw grade, error, request event, wall-clock row boundary, phase/action trace, fixed schedule, exact source, generated modules, executed driver, freeze text and host bytes.
- The standalone verifier rehydrates the archived grader sources, verifies the trusted freeze and all hashes, checks the complete factorial schedule and derives saved task oracles from source again. It also verifies the historical Git fixture dependency used by the unchanged public grader. Run it from a repository containing that history.
- Runtime is Node 24.19.0, Chrome 156.0.8078.4 and the same Windows GNU release host. No intentional browser validation, build or test ran concurrently with either new measurement round. OS activity was not independently isolated or profiled. Median/range reports remain descriptive.
- All auxiliary reviews used `gpt-5.6-luna` with effort `low`. The catalog identifies a small-model tier but supplies no numerical parameter sizes. There was no scored LLM browser task. Token usage and total agent latency remain unmeasured, not zero. A cross-provider review was unavailable under the tools and user model ceiling.
- Localized prices, arbitrary desired collection scope, identity-free virtualization, snapshot consistency and hard lifecycle deadlines remain open. Partial wording does not prove calibrated completeness.

The append-only [decision trail](../records-ablation-2026-12-02/decisions.tsv) records the fixed comparisons and the rejection. Attack the Premise changed the work order to ablation first. Model the Domain and Fix Root Causes changed the action result and boundary decision. Explain the Number retained equal-work cost and waiting counters. Build the Lever produced the runner, analysis and verifier. Prove It Works required real browser behavior and raw regrading. Encode Lessons in Structure replaced repeated fixture instructions with executable acceptance checks.

Final verification passed with the current attributable process exits. `npm test` passed 71 Rust, 54 extension and 23 browser checks. All 62 eval checks passed. Both new archives, published summary tables, paired analysis, live source freezes, six reference paths and the preserved earlier archives were checked again. Eight raw verification logs are stored losslessly as `.log.gz`; the local originals remain under ignored runs. The initial pre-freeze reference output is preserved separately from the final stricter acceptance check. The audit index binds these versioned artifacts, prose and TSV snapshots. It does not prove the semantics of human prose.
