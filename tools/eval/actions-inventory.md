# Browser action coverage inventory

The goal is to measure tool execution accuracy and agent task success for issue #7. This inventory describes existing checks at source revision `974dd9ce38bf918ec5111729d713e997b7989ffd`. It does not contain new measured success rates.

## Existing checks and gaps

| Behavior | Existing evidence | Gap for issue #7 |
| --- | --- | --- |
| Click below a sticky header | [Browser check](../../apps/extension/tests/browser.test.mjs#L231) verifies the actual button text through CDP. | No independent agent selection, duplicate-label ambiguity, general overlay, or moving-target result. |
| Scroll the page rather than a sidebar | [Browser check](../../apps/extension/tests/browser.test.mjs#L238) verifies page and sidebar scroll offsets through CDP. | No independently selected public workflow or repeated agent task measurement. |
| Alert, confirm, and unsaved changes | [Dialog checks](../../apps/extension/tests/browser.test.mjs#L161) verify reporting and continued usability. [Shared-tab check](../../apps/extension/tests/browser.test.mjs#L201) verifies that unsaved input survives a refused close. | No agent recovery rate, wrong-decision rate, or false-completion review. |
| Fill and submit | [Product check](../../tests/e2e/verify-product.mjs#L144) fills the docs.rs search box with Enter. [Unsaved-input check](../../apps/extension/tests/browser.test.mjs#L201) independently reads the input value. | Public search verification mostly reads tool output. No persisted server-side form record, editing sequence, or unintended-record-change oracle. |
| Native select | [Product check](../../tests/e2e/verify-product.mjs#L150) selects a sort order and rejects a missing option. [Browser check](../../apps/extension/tests/browser.test.mjs#L259) checks guidance after clicking an option. | No independent persisted-value check for a submitted selection. No custom select workflow. |
| Navigation and history | [Product check](../../tests/e2e/verify-product.mjs#L134) clicks and navigates back. [Browser check](../../apps/extension/tests/browser.test.mjs#L265) checks an unavailable back operation. | Existing public assertions mostly inspect the tool's reported URL. No independent final application-state oracle or multi-step task retention score. |
| Tab ownership and lifecycle | [Product check](../../tests/e2e/verify-product.mjs#L116) uses separate clients and groups. [Shared-link check](../../apps/extension/tests/browser.test.mjs#L286) distinguishes user-created and agent-created tabs. | Ownership is distinct from preserving the user's selected tab. No issue #1 focus-preservation assertion. |
| Delayed rendering and shadow DOM | [Browser check](../../apps/extension/tests/browser.test.mjs#L224) observes delayed shadow content. [Large-page check](../../apps/extension/tests/browser.test.mjs#L310) checks cache invalidation. | No measured agent wait, recovery, or completion decision on an independently authored delayed workflow. |
| Stale references | [Workspace check](../../apps/extension/tests/workspace-worker.test.mjs#L480) rejects stale turn calls and pins the sending window. [Product check](../../tests/e2e/verify-product.mjs#L129) checks UID stability on an unchanged page. | Turn ownership and stable UIDs do not test a detached DOM target, safe rejection, or reacquisition after replacement. |
| Keyboard and upload | [Product check](../../tests/e2e/verify-product.mjs#L147) submits through Enter. The advertised catalog includes `press_key` and `upload_file`. | Catalog presence does not establish keyboard navigation, modifier behavior, or uploaded-file correctness. |
| Full-agent runs | [Optional Haiku product checks](../../tests/e2e/verify-product.mjs#L180) inspect tool names and answer text. Collector studies retain repeated agent runs. | Answer text and tool adoption cannot establish action outcomes. Collector scores do not establish browser-action reliability. |

## Issue #1 focus requirement

[Issue #1](https://github.com/iimvh/ewer-browser/issues/1), read on 2026-12-03, requires the extension to leave the user's selected tab unchanged while the agent works in the background. Keeping an agent's own tab handle is insufficient.

The production [open function](../../apps/extension/src/background/worker.js#L230) uses `active: true`. The [reveal function](../../apps/extension/src/background/worker.js#L112) can activate the acting tab when the selected tab is agent-owned or has a non-HTTP URL. These are source observations, not measurements from this study.

A focus probe should independently record `chrome.tabs` active state before and after `open_tab`, normal background actions, and a click that creates a new tab. The selected user tab should include ordinary HTTP, shared, and internal or blank cases. A final active-tab sample misses a temporary switch followed by restoration. Retain activation events where possible. Headless Chromium tab selection does not establish headed OS focus, minimized-window behavior, or uninterrupted human typing.

## Requirements for defensible scoring

1. Freeze task definitions, direct recipes, expected states, grader source, source revision, browser binary, model configuration, actual tool catalog, repetition count, schedule, and budgets before scored exposure. Keep development cases separate. A second author using the same model vendor provides task separation, not independent-vendor evidence.
2. Grade direct calls against independently verified effects. Keep successful effects, expected safe rejections, unexpected errors, and unverified effects separate. A tool response without an error is not an execution oracle.
3. Grade task success with the requested persisted state and forbidden-change checks. Do not require one fixed valid action sequence unless the user explicitly requested that sequence. An agent that navigates to an equivalent final page can pass a goal-based task, but that run does not establish click or fill accuracy.
4. Record every scheduled run and every recovery call. Preserve failures, missing runs, timeouts, malformed calls, and infrastructure problems. Report both attempted and scheduled denominators. A failed public site remains in the schedule.
5. Use `null` for unobserved wrong-target actions and side effects. A final-state pass cannot prove the absence of a transient wrong change that the agent later reverses. Server mutation logs must retain all writes, including corrected writes.
6. Define first-attempt success before running. At minimum distinguish task success with no recovery, task success after recovery, and deliberate stale-target rejection in direct mode. Multiple planned workflow steps do not themselves constitute recovery.
7. Review completion claims against the independent final state. Keep no claim, explicit failure recognition, accurate completion, false completion, and ambiguous language separate. Do not make task success depend on whether an answer contains a positive word.
8. Count and retain oracle failures. An unreadable DOM, a late pending write, or a verifier exception is unverified evidence. It cannot silently become a tool success, task pass, or zero side-effect count.
9. Report per-task results before aggregates. Repetitions of the same fixture do not expand website coverage. Action observations within a run are correlated. Report Wilson intervals only with their assumptions and preserve the task structure in aggregate uncertainty estimates.
10. Define accuracy and cost thresholds before interpreting the results. A descriptive baseline can finish with a negative or inconclusive verdict. It must not justify a production change merely because a scripted path passed.

## Review limits and applied principles

This audit uses the same available model vendor as the implementation work. A cross-vendor review did not run.

**Prove It Works** changed the evidence requirement to persisted state, CDP observations, and retained mutation logs. **Explain the Number** changed the reporting requirement to scheduled and attempted denominators, per-task outcomes, and explicit unknowns. The `unslop` and `technical-writing` skills shaped this reference document.
