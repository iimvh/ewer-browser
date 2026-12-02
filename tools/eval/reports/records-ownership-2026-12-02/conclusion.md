# B6 ownership study: reject this candidate

B6 does not pass the direct advancement gate. It repairs two opened failures but introduces a repeatable correctness regression. Production is unchanged. The joint goal of fewer errors without more end-to-end model tokens or latency remains **NOT VERIFIED**.

All **540 scheduled collector calls were measured and regraded**: 54 cases, two variants, five repetitions. There were no collector retries, missing rows, transport/tool errors or requests marked dangerous by the fixtures. Every failed row remains in the archive. Five repetitions of one synthetic case are not five independent websites.

## Results separated by evidence quality

| Dataset | Cases | B5 strict public+raw passes | B6 strict public+raw passes | Interpretation |
| --- | ---: | ---: | ---: | --- |
| Opened storefronts | 8 | 35/40 | 35/40 | Development data |
| Opened records suite | 16 | 70/80 | 70/80 | Development data |
| Opened next suite | 14 | 65/70 | 60/70 | Development data; regression |
| Opened status suite | 6 | 15/30 | 25/30 | Development data; two repairs |
| All opened cases | 44 | 185/220 | 190/220 | Descriptive net gain of one case, not a release result |
| Original new heldout submission | 10 | 0/50 | 0/50 | Oracle/rendering defects; invalid efficacy evidence, outcomes retained |
| Entire frozen schedule | 54 | 185/270 | 190/270 | Includes invalid references; not a generalization accuracy estimate |

The inherited ambiguous references remain labeled in the full report. Among the 38 unambiguous opened cases, B5 passes 165/190 and B6 170/190. No ambiguity label was changed after measurement. Changing completeness wording earns no credit: exact full record multiplicity, filtered counts/extrema, public displayed records and unsafe events are checked separately.

## Repairs do not offset the regression

| Case | B5 | B6 | Observed behavior |
| --- | ---: | ---: | --- |
| `status--quiet-lazy` | 0/5 | 5/5 | B6 collects six records rather than two |
| `status--local-positions` | 0/5 | 5/5 | B6 collects all nine physical rolls across three numbered sublists |
| `next--lazy-marker` | 5/5 | 0/5 | B6 collects six of eight records, then stops on local expansion timeout |
| `status--busy-ledger` | 0/5 | 0/5 | Both return four of eight; B6 also stops on local expansion timeout |

The lazy-marker failure's B5 RPC median is 564ms, range 549–586ms. B6 is 2813ms, range 2810–2833ms, while doing incomplete work. These are failure diagnostics, **not** an equal-correct-work latency comparison.

Source and traces explain the regression: B6 extends continuation evidence to a broad class of nonterminal statuses and suppresses the normal `moved` result while waiting for record changes. In the lazy list, another geometric scroll is needed to expose the final batch; B6 instead waits until its action deadline and terminates. In busy-ledger, an informational ready status can also trigger the probe before navigation is considered. A status observation, scroll movement and data growth are different facts; the candidate's policy conflates them.

This is evidence against this bundled B6 policy, not a mathematical impossibility result for the ownership model. This round does not isolate each change with an ablation. No post-exposure algorithm fix was made.

## Timing cannot establish non-regression

The full report provides all-run and paired equal-correct-work medians and ranges per case. There are 36 cases with five correct pairs: 17 have a higher observed B6 median and 19 a lower one. For example, paged-widget is 440ms [423,738] versus 487ms [440,499], and safe navigation is 314ms [284,324] versus 345ms [314,365]. These small samples do not establish a statistically significant difference or zero-margin non-regression.

One small-model fixture author's browser reference check ran concurrently with part of the main experiment, before it received the instruction to wait. Exact overlap timestamps were not preserved. No timing rows were excluded. Consequently timing is descriptive only, with an additional contention caveat. It must not support a no-latency-increase claim.

## Failed new-fixture work is preserved

The original ten-case source was opened only after candidate/driver/protocol freeze `22a40269c1ee23c34f6aabec8a651757b85a4391b93b63a7ec921f11eec1d7f9`, at research commit `c7c36cb`. Post-freeze source audit found visible `Choose`/`Details` button words omitted from expected record text, and two layouts cutting serialized HTML mid-tag. The complete original schedule still ran; none of its grades were relaxed, replaced or removed. Its 0/50 results per side are retained diagnostic outcomes, not collector-accuracy estimates. Independent small-model review confirmed these defects.

Two supplementary fixture submissions were attempted with the **same unchanged collector hashes**. They produced no collector measurements:

- V1: 80 planned, zero actual calls. A claimed browser validation compared a different formula rather than the saved expected object; absolute URLs and record-string extrema also failed preflight. The full-list oracle omitted below-threshold records, and advertised layout variation was not implemented.
- V2: 80 planned, zero actual calls. Independent review found incomplete navigation/loading reference paths and advertised-layout defects. The author reported unresolved browser validation after requested fixes, with no passing hashes. This set was never measurement-frozen or scored.

Both rejected submissions are archived byte-for-byte as failed preflight source capsules. Their collector-call count is zero; they are not counted among the 540 measurements. They were not used to manufacture a passing holdout. The initial candidate already fails the direct regression gate, so there is no justification for promoting it or continuing to search for a favorable evaluation set.

No valid new holdout or independent real-site evaluation was measured. Therefore this round establishes the old-case regression and some development-case repairs; it establishes no unseen-site improvement.

## Provenance and reproducibility

- Frozen B5 generation is unchanged. B6 runs only in disposable extension copies; no file under `apps/` or `crates/` changed.
- Runtime: Node 24.19.0, Chrome 156.0.8078.4, Windows, GNU Rust release host. Compare B5/B6 within this round, not directly with earlier Linux timings.
- Host SHA256: `7d6259e6cc5690b4a8316d89b3802b93cf38ee2180a969fd9893aef39aed2e64`.
- Main evidence SHA256: `d7a59f5e93311094aa13e707338a7da482a5f995ebbacefd0eaf4045f97cf4a8`.
- Failed v1 capsule SHA256: `d3ab44459c042fb99dccb409c2a9a0d165ecb227228d4ca7a505c417644d0b9c`.
- Failed v2 capsule SHA256: `507f9e1b8427271dde379c62e5b098b04782f898b8036c0e38e6743f9a58a4b1`.

The main archive includes the raw output, full occurrence traces, task oracles, request events, source capsules, generated B5/B6 modules, exact freeze text and host binary bytes. The verifier checks the versioned trusted freeze, source/host/generated hashes, unique complete schedule and raw/public regrades. The bootstrap rehydrates exact source bytes so checkout newline conversion cannot silently change historical grading.

The bootstrap also derives all 54 scheduled task definitions again from the frozen fixture source and compares saved oracles and metadata, ignoring ephemeral URL origins and scheduling-only metadata. This rejects a coherent schedule/row oracle substitution. It verifies provenance of the known defective references; it does not certify their semantics. The historical storefront fixture source is unchanged between the study base `f7e3644` and publication base `8c07c33`.

Final verification passed: `npm test` (71 Rust, 54 extension and 23 browser checks), all 28 eval checks, the prior 779-row archive verifier, the main 540-row archive verifier and both failed-preflight capsule hash checks. Frozen live sources and B5/B6 generated hashes remain unchanged. See `verification.json` and `review.md`.

All fixture authoring and independent review used `gpt-5.6-luna` at `low`, the small-model tier available in the catalog. The catalog supplies no numerical parameter counts, so absolute smallest-parameter ranking cannot be certified. No LLM performed a scored browser task. Token usage and total agent latency are **unmeasured**, not zero. Same-provider authorship/review is not cross-provider validation.

## Next research boundary

Keep B6 rejected. A future candidate should separate status relevance from continuation action choice, allow useful geometric progress without claiming data growth, and test ownership/occurrence changes separately from waiting policy. Existing exposed cases, including this regression, become development data. Before another effectiveness claim, obtain a genuinely DOM-validated independent set and then measure a competent programmatic-agent comparison, total input/output tokens and recovery latency. Localized numeric parsing, arbitrary desired scope, identity-free virtual multiplicity, snapshot consistency and hard lifecycle deadlines remain open.
