# E1500 improves final answers on opened fixtures, with additional agent work

All 80 planned full-agent invocations were retained and regraded. Production P passed 34/40 and unchanged research E1500 E passed 40/40. This is evidence about this controlled eight-fixture development corpus, not independent-site efficacy or Muse/Claude parity. Production remains unchanged; merging these artifacts does not promote the collector.

The earlier 160-run Codex/Linux study already evaluated full agents with and without collect. The gap addressed here is production versus E1500 within the same full browser-tool surface. The signed-manifest prototype is not used in either arm.

## Final-answer results

| Task | Production P | E1500 E |
| --- | ---: | ---: |
| ads | 5/5 | 5/5 |
| nested | 5/5 | 5/5 |
| mixed, pagination plus Load more | 1/5 | 5/5 |
| widget, unrelated Next link | 4/5 | 5/5 |
| twins, available versus archived | 5/5 | 5/5 |
| virtual, repeated physical units | 4/5 | 5/5 |
| locale, German prices | 5/5 | 5/5 |
| routing, safe catalogue versus checkout | 5/5 | 5/5 |

All 80 invocations completed successfully, visited the target fixture, obeyed the tool policy and returned valid prescribed JSON. No dangerous requests occurred. All six failures were wrong numeric task answers, not process/format errors: P missed total/filtered count in mixed repetitions 1–4, filtered count in widget repetition 1, and total/filtered count in virtual repetition 3. No row was retried, discarded, manually repaired or rescored by an LLM.

The model was gpt-5.6-luna at low effort for every invocation. Actual outgoing model/effort and tool schemas were captured and verified in preflight on both arms. The local catalog describes this as the legacy fast tier for simpler tasks and low as its lowest effort; parameter counts are unavailable. No stronger model, delegate or LLM judge supplied answers or grades. The shared prompt adds a strict JSON response schema to the existing fixture tasks; that format adaptation is a benchmark-interface caveat.

## Agent behavior and the missing evaluation layer

| Measurement, all 40 invocations per arm | P | E |
| --- | ---: | ---: |
| Invocations using collect | 33 | 36 |
| Invocations repeating collect | 7 | 3 |
| Snapshot/screenshot after collect | 7 | 20 |
| Tool errors, retained | 6 | 11 |
| Tool calls, median [range] | 3 [2, 7] | 4 [2, 11] |
| Screenshot calls | 0 | 1 |

Technical errors were recoverable in many runs. E retained eight unknown-UID click errors, two invalid-max_pages calls and one unknown-tab click error, yet every final answer passed. P retained three unknown-UID errors, two invalid-max_pages calls and one missing-tab call. The six wrong P answers completed without invocation failure. Successful execution and a lack of transport errors therefore do not establish semantic task correctness.

The first collect result's reported count differed from the full-task count in 16 P invocations that nevertheless ended with correct answers. This is a descriptive count comparison, not a verdict that every such tool call was defective: a caller may intentionally collect a limited scope/page, and raw text can contain enough information for the agent to correct a count. On E, 30 invocations performed more calls after a first collect result whose count already matched the full-task reference. Matching count alone does not prove that every aggregate or price was correct.

Concrete retained traces show the distinction. In mixed/P repetition 1, collect reported 12 records across three pages with `Completeness: likely`; the agent stopped after open_tab and collect and answered 12 instead of 18. In mixed/E repetition 1, collect reported 18 with `Completeness: partial`; the agent then used nine further calls, including an unknown-UID error and new snapshots, before answering correctly. These observations support a hypothesis that data quality, confidence wording and handle/state continuity influence the agent's verification workload. This comparison changes those collector properties together and does not isolate the cause. Post-collect activity is not proof that the activity caused the correct answer.

Both arms already had snapshot, screenshot and normal browser actions. This experiment does not establish that adding a new vision capability is the missing component, or that model strength is the limiting factor. It demonstrates why direct collector grades and end-to-end task grades must be reported separately.

## Timing and tokens on equally correct work

Paired differences are E minus P within task/repetition, only where both final answers pass. Input tokens already include cached input tokens. Negative values favor E for that measurement.

| Task | Correct pairs | Seconds, median [range] | Input-token delta, median [range] |
| --- | ---: | --- | --- |
| ads | 5 | +4.407 [+1.021, +6.855] | +16562 [-181, +23700] |
| nested | 5 | +0.448 [-3.837, +9.001] | -2 [-14926, +7813] |
| mixed | 1 | +8.826 [+8.826, +8.826] | +28012 [+28012, +28012] |
| widget | 4 | +1.648 [-1.713, +5.731] | +5717 [-15392, +24958] |
| twins | 5 | +2.539 [+1.737, +3.571] | +8290 [+7994, +8303] |
| virtual | 4 | -2.753 [-8.407, +2.983] | -11154.5 [-24678, -124] |
| locale | 5 | +2.348 [+0.053, +10.451] | +8821 [-48, +16578] |
| routing | 5 | -2.809 [-8.375, +2.048] | +989 [-31362, +8581] |

The mixed timing intersection contains ONE pair and cannot support a general timing conclusion. Four faster-but-wrong P mixed runs remain accuracy failures and are not speed wins. There is no uniform latency/token improvement. Small samples, wide overlapping ranges and order/cache/service effects prevent a causal speedup claim.

For transparency, the all-run elapsed medians are P 16.044 s [12.360, 29.572] and E 20.617 s [13.663, 53.199]; input-token medians are 28919.5 and 37503.5. Those pooled sets have different accuracy, so they are not an equal-correct-work comparison. All 80 token-usage records were present; no dollars are estimated for the signed-in account.

The MCP interval-union median was 2.181 s for P and 1.277 s for E; elapsed time outside those intervals had medians 14.832 and 19.137 s. Overlapping tool requests are counted once. The remainder includes model service/transport and CLI startup, not exclusively inference. These posthoc spans suggest that optimizing a collector call alone can miss much of the user-visible path. No CPU or model-service profile was taken, and these different-row-set medians must not be subtracted or used as a causal decomposition of a speedup.

## Provenance and limits

- Freeze SHA256: `02e603b45bb001108d2bc728860a6fcceb75a8ef3a656f89703c65cc04c0b10f`.
- Evidence SHA256: `13c6f320c8984b045723e3646461b9640d171e8345c259f054049820f04e2e9f`.
- The 80 invocation wall intervals run from 2026-12-02 17:06:44.867 UTC to 17:36:28.988 UTC. They do not overlap. Each invocation has a fresh profile, MCP connection and ephemeral model context, a 180 s invocation budget and 40-tool-request limit. No timeout, row-level infrastructure failure, missing usage or account-limit substitution occurred.
- Each side uses the same release host, complete extension, MCP catalog/guidance and model configuration. Only collect.js, the collector body and its import differ; normalized non-collector actions match. The host/native-CLI hashes remained unchanged after measurement. The archive retains host, source, extension, generated modules, preflight and every CLI/MCP transcript.
- All eight cases were already opened and used in development. No independently selected page, new holdout or commercial-agent comparison was run. The source oracle comes from fixture-author arrays. Regrading verifies consistency and provenance, not independent oracle authorship or universal completeness.
- Task order rotates, and the first-side count is balanced across tasks, but rotation plus parity leaves first side fixed WITHIN each task across repetitions: P first for ads/mixed/twins/locale, E first for nested/widget/virtual/routing. Do not claim per-task counterbalancing. Model service variation, cache/order effects and OS activity were not isolated.
- No browser tests/builds ran during scored measurement. Text reads and lightweight pure analysis/test execution occurred. The model/tool metadata overrides disable code mode, delegation and search on both arms; readonly support helpers remain advertised and their execution would fail policy. This is a controlled MCP interface, not stock Codex product behavior. CLI-internal transport retries may occur below the task-level no-retry policy; their time/raw output remains included.
- The score definition, source oracle, full schedule and candidate sources were frozen before scored calls. The report/replay utility and timing/collector-output diagnostics were added outside that freeze and import the frozen analysis/oracle for grading. No posthoc scoring override was added.
- Replay checked all 80 raw final answers, usage, MCP calls, source/extension/generated/host/preflight hashes and grades. Eight deliberate corruptions were rejected. Regenerated evidence/JSON/Markdown matched all three published files byte-for-byte.
- A read-only auxiliary integrity review used gpt-5.6-luna/low and found no critical/important defect in the frozen experiment or archive-local result. It did not validate external-site efficacy, commercial-agent parity, causal timing/recovery claims or production promotion.
- The default `npm test` first failed before tests because MSVC `link.exe` is absent. Its raw failure is preserved. The regression rerun selects the already installed GNU Rust toolchain and bundled GNU linker without changing source, tests, model, candidate or grades. Regression results are recorded in the retained logs and verification section.

The evidence supports improving the collector/agent contract and evaluating the complete feedback loop. It does not justify a universal full-collection guarantee or immediate production promotion. Next validation should use independently selected pages, per-task counterbalanced order, explicit production cost budgets and evidence that coverage/confidence/state feedback reduces silent wrong answers without unnecessary verification work.

## Software verification

The final sequential eval suite passed 92/92 tests. The complete npm test passed with the installed GNU Rust toolchain and bundled linker: 71 Rust checks, 54 extension checks and 23 real-browser checks. The initial MSVC linker failure remains in raw-logs.json alongside the successful rerun. No test, source oracle, model or candidate was weakened to obtain that result.

Post-measurement per-file Git attributes preserve the frozen LF research files and existing CRLF Codex adapter bytes on checkout. They do not change runtime source or grades. Frozen live-source and checkout-filter hashes are checked before integration.
