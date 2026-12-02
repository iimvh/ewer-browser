# Separate collection ownership from waiting policy

Goal: determine which B6 change causes the observed collection regression before designing another collector. This is a development diagnostic, not an unseen-site effectiveness study.

## Hypothesis and data

The premise under examination is that any nonterminal collection status justifies waiting for record changes before accepting scroll movement. B6 bundles that policy with collection/control ownership and namespaced occurrence positions. A two-factor comparison separates those bundles.

Module data is `{collect, actions, hashes}`. A task has `{caseKey, suite, url, args, expected, ambiguity}`. A measured row retains the task, output, full occurrence trace, request events, error, elapsed RPC time and raw/public grades. The existing graders remain unchanged.

| Label | Ownership and namespaced positions | Broad status waiting | Source |
| --- | --- | --- | --- |
| B5 | old | old | Exact frozen B5 |
| S | B6 | old | B6 with only waiting changes removed |
| W | old | B6 | B5 with only waiting changes added |
| B6 | B6 | B6 | Exact frozen B6 |

## Fixed schedule and criteria

- Six opened cases: next/lazy-marker, next/static-clock, status/quiet-lazy, status/local-positions, status/busy-ledger and status/finished-status. They cover the regression, both repairs, an unresolved failure and two negative controls. No opened case is called heldout.
- Five repetitions, four configurations, 120 scheduled collector calls. Rotate configuration order across repetitions. Fresh browser/profile per configuration and repetition, fresh tab per task. Sequential collector execution. No simultaneous browser validation/build/test work during measurement.
- Freeze protocol, source inventory, generated modules, host bytes and schedule policy before calls. No collector tuning in this round. No retries, task exclusions or early stopping. Errors/timeouts remain failed rows. Raw and public multiset grades both matter; partial wording earns no credit.
- Primary result is per-case correctness across factors. If W and B6 regress while B5 and S succeed, the waiting bundle is implicated on that case. This does not isolate every line inside a bundle or prove a general causal law across websites. Ownership changes can alter which status is observed, so interactions remain possible.
- Time the full collector RPC including restoration, excluding provisioning/open_tab. Report median and range per case, errors, collected work and phase counters. Compare latency only for equally correct work. Treat timing as descriptive; without profiling and stable noise bounds, make no speedup or zero-margin non-regression claim.
- No model performs a scored browser task. Exact programmatic grading is the judge. Model-panel and multiple-vendor instructions do not apply to deterministic collector cells and cannot override the user's smallest-model/lowest-effort constraint. Auxiliary review uses gpt-5.6-luna/low, same-provider limitation disclosed.
- Write the follow-up decision after all 120 rows are retained and regraded. If the mechanism is supported, freeze a separately named B7 that distinguishes movement, record growth and busy state. Any B7 development checks are development data. Full opened regression coverage and a DOM-validated independent set are required before any new-site claim. Model tokens and agent latency require a later gate.

## Architecture choice

Reuse the frozen driver's browser lifecycle and grading with a checked, archived transformation. A second complete runner would duplicate lifecycle/error logic. The new wrapper changes source inventory, four labels, task selection and freeze/session paths only. The generated source is retained. B5/B6 corner bytes must equal their old frozen hashes. The original B6 archive and every rejected fixture submission remain unchanged.

## Checklist

- [ ] Verify factor modules and real browser/controller contracts.
- [ ] Review the fixed comparison and freeze all inputs.
- [ ] Measure and regrade all 120 scheduled rows.
- [ ] Write the factor-specific conclusion and decide the B7 boundary.
- [ ] If supported, implement and separately freeze B7, then run the direct regression gate and fixture-reference gate.
- [ ] Verify artifacts, review the decision trail and preserve the worktree.
