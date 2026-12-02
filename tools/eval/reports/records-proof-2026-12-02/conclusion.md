# The bounded collector improves some delayed coverage but fails unconditional completeness

The proposed state machine was implemented as a research prototype and tested in real headless Chromium. All 405 scheduled calls were retained: 27 synthetic cases, three variants and five repetitions. No scored LLM task or LLM grading was used. Production is unchanged. This is not an efficacy comparison with the earlier S/E1500 collector or a fresh independent website corpus.

## Results without changing the gate

| Variant | Exact correct data | False COMPLETE | COMPLETE / INCOMPLETE / UNKNOWN |
| --- | ---: | ---: | --- |
| C0, zero exploration | 80/135 | 5 | 30 / 25 / 80 |
| C300, 300 ms exploration | 95/135 | 5 | 35 / 20 / 80 |
| C300-blind, same budget without certificate verification | 95/135 | 0 | 0 / 0 / 135 |

There were zero row-level infrastructure errors. This does not mean every operation succeeded: C0/C300/blind retained 5/100/142 operation timeout/error outcomes respectively. The report and archive include them. Unknown status never turns missing records into a pass.

C300 repairs three cases relative to C0: delayed-80, delayed-240 and signed-delayed-80, each from 0/5 to 5/5. It still fails all five repetitions on delayed-900, signed-delayed-900, signed-missing, dishonest-signer, duplicate-id, pagination-cycle, pending-forever and payload-mismatch. No failing case was removed or reclassified as invalid. The missing-inventory and cyclic cases deliberately include inventory unreachable through the offered interface.

The false COMPLETE gate is failed. In dishonest-signer, the fixture application's real inventory has four records but its correctly signed manifest lists only the two displayed records. Both certificate-enabled variants trust the signed list and assert COMPLETE in all five repetitions while missing two records. This violates the protocol's truthful-provider assumption and remains in the MAIN denominator. A signature authenticates the speaker and binds the message; it does not prove that the declared inventory is exhaustive. The result rejects an unconditional completeness guarantee, not the mathematics conditional on a truthful immutable inventory.

The blind variant makes no completion claims at all. Its zero false-COMPLETE count therefore does not demonstrate an ability to certify completeness. On cooperative, truthful fixtures, C300 makes 30 correct COMPLETE claims and five incorrect ones on the dishonest source; C0 makes 25 correct and five incorrect claims. Incorrectly bound, unsigned and tampered certificates never produce COMPLETE. These observations are conditional on this explicit fixture protocol.

## Correct-work timing retains the unfavorable cases

All following comparisons have five paired repetitions with exact correct data on both sides. Deltas are calculated within repetition.

| Case | Comparison | Paired median ms | Range ms | Same status |
| --- | --- | ---: | --- | ---: |
| static | C300 minus C0 | +317.155 | +293.717 to +329.525 | 5/5 |
| pagination | C300 minus C0 | +320.410 | +307.524 to +324.597 | 5/5 |
| noisy-static | C300 minus C0 | +311.070 | +287.345 to +322.342 | 5/5 |
| signed-static | blind minus C300 | +307.901 | +301.801 to +318.523 | 0/5 |
| signed-pending | blind minus C300 | +621.311 | +607.883 to +630.456 | 0/5 |

Unconfirmed waiting still costs time on static pages. A valid manifest can avoid that wait on cooperative pages; the certificate-blind comparisons change the stopping information and completion capability. They are not equivalent-status ordinary-site speedups. Faster incomplete C0 calls on delayed data are excluded from correct-work timing, not counted as wins. All 27 cases and all three pairwise projections remain in report.json/report.md, including small unfavorable differences such as epoch replacement. Five repetitions and these fixture choices do not establish population effects.

The collector timer includes fixture arming, all observe/action round trips and verification, and excludes browser/profile creation, page opening and tab cleanup. The separately retained wall interval includes page provisioning and cleanup. Core elapsed time is recorded separately. Timing starts before the fixture timer is armed, so a shorter data delay is not credited to opening/ready work. Delayed cases are not evidence that a click or scroll caused the append.

The fixed total limit is 1200 ms and per-operation limit is 300 ms. No measured core call exceeded the total limit, but this does not prove a hard real-time deadline: the browser corpus does not force the overall deadline, and JavaScript/CDP cannot guarantee immediate cancellation. Operation limits overshot by up to 15.140/17.154/17.789 ms for C0/C300/blind. Raw elapsed values are retained. Hanging observation and action deadline behavior is covered by core contract tests. Background page work may still complete after a Node-side timeout and before tab cleanup.

## Provenance and limits

- Candidate freeze SHA256: `e9374779374726620d122467528fcc1465c3ab6bead41902c3e4931c273169da`.
- Evidence SHA256: `2927c1cefe933cb848b6ceaa201afda1f87e70a2b1d6abb54c50bb49b0c8a869`.
- The run covers 2026-12-02 16:18:29.010 UTC through 16:20:53.912 UTC, with no overlapping call intervals, no retries and 15 fresh profiles. Each row gets a fresh tab. No browser tests/builds ran concurrently with measurement. Text reads and a lightweight auxiliary source review occurred; OS load was not isolated.
- Runtime: Node 24.19.0 and Chrome 156.0.8078.4 on Windows. The freeze includes Chromium executable hash, OS details, fixture-only key pair, schedule/nonces and ten source hashes. The archive retains exact source bytes, every raw trace/result/grade and browser version events. Regrading imports the frozen fixture oracle; this verifies reproducibility, not independence of fixture authoring and oracle design.
- The corpus is newly authored against the design, with 17 cases opened during development. It is not a holdout or a randomly sampled set of websites. The 300 ms cost budget was fixed before measurements and was not tuned after results. The three variants share one implementation. There was no historical S/E1500 rerun.
- The DOM adapter uses explicit inventory selectors, stable record IDs where supplied, and a cooperative signed inventory protocol. It does not implement automatic ownership/scope discovery, price parsing, general pagination/navigation, filter semantics or arbitrary identity-free virtualization. Its simple opaque-recycling fixture does not establish recovery in the general case. Scope-loss output is graded against retained original-scope data and is never a completeness proof.
- Signature verification assumes a configured public key, correct canonical extraction and a truthful immutable source manifest. Hash/nonce/epoch binding helps reject wrong sources and stale context; it cannot authenticate honesty or guarantee future versions do not exist. The private fixture key/oracle are not passed through the collector adapter, but the shared Node process is not an isolation boundary.
- Pre-freeze development found and repaired missing per-operation timeout enforcement and page-cycle renewal caused by new DOM occurrences. Their failing raw logs remain retained. Frozen candidate sources and the 405 rows were not changed after measurement.
- The final sequential eval suite passed 86/86 tests. These are software/contract checks, not 86 successful collection tasks. The dishonest-signer browser contract deliberately expects the counterexample; its test passing does not erase the scored failure.
- Archive integrity checks rejected five deliberate corruptions (dropped row, altered grade, overlap, altered source capsule and changed freeze). Regenerated evidence/JSON/Markdown matched the three published files byte-for-byte. All ten live source and Git checkout-filter hashes match the freeze. The whitespace check retains one formatting warning in frozen fixture source; it was not suppressed or repaired after measurement.
- A read-only auxiliary review used `gpt-5.6-luna` at effort `low`, the lowest named available tier/effort. Parameter sizes are unavailable. No LLM ran or graded browser tasks, and token usage and total agent latency are unmeasured.
- Post-run per-file Git attributes preserve the frozen LF sources and existing CRLF browser-helper bytes under Windows checkout conversion. This repository metadata change does not alter candidate source bytes or measured behavior.

The next defensible claim is conditional collection with explicit provenance and UNKNOWN when no truthful authoritative coverage contract is available. Neither longer waiting nor signatures alone resolves the missing-information problem. Do not promote this prototype as a universal complete collector.
