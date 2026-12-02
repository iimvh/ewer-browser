# Collector study protocol

Goal: reduce collection errors without increasing end-to-end LLM tokens or latency. Unfavorable results remain in the report.

## Status and scope

This is a research implementation, not a release change. Production sources remain unchanged unless the stated gates pass. Baseline is commit `f7e3644`. The original eight synthetic storefront cases are development cases, regardless of their historical `holdout` label.

## Workflow

1. Read the principles and freeze this protocol before measuring.
2. Build a rerunnable direct browser runner and capture the unchanged baseline.
3. Implement B1, B2, and B3 in extension copies. Check each against development cases.
4. Freeze variant and independent fixture hashes before inspecting new-case results.
5. Run five balanced repetitions of every variant on every scheduled case. Preserve all raw results.
6. Inspect correctness, adverse actions, elapsed time, and measurement limitations.
7. Run a model comparison only if the direct gate advances. Otherwise report the failed gate and leave total LLM token claims unverified.
8. Review the code and evidence, run relevant repository checks, and report a promotion decision.

## Data shape and alternatives

An observation contains records, a container lock, controls, a declared total, and stop evidence. A record contains text, table cells, and its page number. The fixture oracle contains complete record texts with multiplicity and expected query results. Oracle data never enters the page or collector.

Two implementation shapes were considered. A production strategy parameter would permanently widen the collector API. An experiment module can instead derive extension copies from fixed baseline sources and keep production unchanged. This study uses the latter. Every source transformation must match exactly once or fail.

## Variants

| Variant | Changes relative to preceding variant |
| --- | --- |
| B0 | Fixed original collector |
| B1 | Separate expansion action from full harvest, reuse the immediately preceding post-settle observation, select extrema in one pass with unchanged tie behavior |
| B2 | Preserve one concrete selected container using its structural path, bind navigation controls to its nearest section or main region, classify risky URL components rather than substrings, retain rejected-navigation evidence |
| B3 | Expand the current document before following Next, under the original time/page limits |

B2 retains initial discovery scoring. It does not solve arbitrary user intent or nested record granularity. B3 does not claim to solve identity-free virtualization or localized numeric parsing. Those cases stay in the suite as failures or negative controls. Completeness wording is scored separately from record accuracy.

## Decisions fixed before the run

- All variants use the same host binary, tool schema, browser version, viewport, locale, original settle function, 36-second collector budget and page limits.
- All variants receive the same common trace instrumentation. Raw unfiltered record multisets are captured from the extension after collection. No hidden fixture IDs are injected into the DOM.
- Correctness requires the exact normalized record multiset, requested matched count, and matched extrema. Total-only agreement does not pass.
- Confident wrong means incorrect data with `likely` or `proven` completeness. Weaker wording cannot count as extraction improvement.
- Cases whose intended scope is absent from the tool arguments remain in the report. They are not retrospectively excluded as impossible.
- An independently authored synthetic suite is frozen before its collector outputs are opened. Its author must not inspect the variants. This is author separation, not double-blind or vendor-independent evaluation.
- Run five repetitions. Each repetition uses all four variants in cyclic order. Cases use fresh tabs. A browser profile is fresh per variant and repetition. This controls startup costs but is not equivalent to a fresh browser per task.
- No automatic collector retries. Infrastructure failures remain recorded and stop the run if execution cannot continue safely. A corrected runner requires a separate session and an explicit superseding log entry.
- Timing includes the full `collect` RPC including page restoration, excludes profile provisioning and initial navigation, and is a tool-latency metric rather than agent latency. Raw timings include failed/incorrect runs. Correct-work comparisons are reported separately.
- Count tokens only from actual provider usage in a future model run. Response length and zero model invocations cannot establish unchanged agent tokens.
- Direct promotion requires improved exact correctness, no new unsafe action or correctness regression per case, and no latency increase supported by paired evidence. A zero non-inferiority margin is retained. Small noisy samples are INCONCLUSIVE, not proof of equality.
- Report per-case median and range, aggregate task counts, all failure reasons, and the worst latency regression. Do not select a favorable subset or tune after opening the independent results.
- A separate instrumented profiling run may diagnose harvest/RPC costs but must not be mixed into the primary latency sample. If the limiter is not measured, performance claims remain INCONCLUSIVE.

## Model comparison gate

The old runner hides or exposes `collect` and disables code execution. It is not a competent programmatic-agent baseline. A future model comparison must add a controlled browser code executor with equivalent page observations/actions, identical model and reasoning effort, isolated working directories without oracle files, organic prompts, and no experiment metadata visible to the model. Count input plus output tokens across the whole task, including schemas, recovery and verification. Cached input is a subset of input. Missing usage prevents the no-token-increase claim.

## Limits

Synthetic fixtures are not representative of all websites. Five repetitions do not establish p95 stability or universal non-regression. Browser source paths can become stale after unrelated layout changes. A concrete container does not identify which container the user intended. Identical virtual occurrences without logical identity cannot always be distinguished. None of these limitations may be relabeled as a successful result.
