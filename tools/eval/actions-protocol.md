# Browser action evaluation protocol

Measure production browser action execution and agent workflow completion for issue #7. Start from `origin/main` revision `974dd9ce38bf918ec5111729d713e997b7989ffd`. Do not change production actions during this study.

## Work plan

1. Read the applicable principles and inventory existing checks.
2. Author controlled tasks and select public sites independently of the production implementation.
3. Define the task records, independent oracles, trace format, schedule, and grading before scored exposure.
4. Run development checks and capture the actual outgoing model/tool configuration.
5. Freeze source bytes, binaries, task definitions, and the complete schedule.
6. Execute every scheduled direct and full-agent run. Retain failures, incomplete calls, and infrastructure errors.
7. Regrade retained evidence, review completion claims, and report limits and per-task results.

There is no model bakeoff. The evaluation uses the smallest available catalog tier for simple tasks, `gpt-5.6-luna`, at `low` effort. The catalog describes this as a legacy fast model for simpler tasks. This is a catalog-based choice, not a measured ranking. Research workers and audits use available OpenAI models. Cross-vendor independence is unavailable.

## Domain and data

A task is `(initial state, goal predicate, forbidden changes, budget)`. A workflow is a directed state-transition graph. Multiple paths may satisfy the goal. The browser's true state includes persisted application data, DOM values, tabs, history, and focus. The agent observes only tool responses and images.

`TaskSpec` owns the prompt, split, initial URL, expected state, direct controller, and oracle. `RunSpec` owns a task ID, mode, repetition, order, and user-tab condition. The task schedule is immutable after freeze. `RunResult` contains the model transcript, MCP traffic, per-action observations, final independent state, oracle result, and resource usage. JSONL logs append requests and responses. Maps associate request IDs with responses. Hashes detect source drift. They do not prove that an oracle is correct.

Target identity includes the page target, tab, document lifetime, and backend node ID. A label alone is not identity. Direct controllers select known targets. Full-agent runs receive only organic user requests in empty project directories. The agent cannot read this protocol, fixture sources, expected values, or grading code. Runner and bridge filenames visible to the agent use ordinary project names. URLs and page text have no evaluation cues.

## Frozen scoring rules

Record independently verified goal attainment, forbidden changes, tool errors, expected safe rejections, and focus changes separately. A completion response is not evidence of success. An unavailable oracle is `unknown`, never a pass. DOM values prove a fill or select effect. Persisted server state proves a save. Public navigation requires the expected URL and independent DOM content. The public prompts request search/form interaction. Their task predicate additionally requires filling the independently resolved query/year control, selecting Japan where relevant, and a submission action. Direct navigation alone cannot satisfy that predicate. Exact UI action order is otherwise unrestricted.

Direct execution accuracy uses only actions whose effects have an independent per-action oracle. Report covered calls and ungraded calls beside the numerator and denominator. Never substitute the proportion of non-error responses. Direct workflow completion is a separate metric. A safe stale-target rejection is scored separately from successful execution.

Agent task success requires the goal and no detected forbidden change. Issue #1 focus compliance is also reported separately and as a stricter combined result. Odd repetitions keep a user-owned HTTP tab selected. Even repetitions keep a user-owned blank tab selected. Read `chrome.tabs.active` before and after each action without modifying production. This observes tab selection in headless Chromium, not OS window focus. A transient change between observations can be missed.

Recovery means an observed error or incorrect independently observed result followed by corrective actions. Report success without an observed error separately from success after an observed error. This operational definition cannot prove the absence of an unobserved mistake. Never replace a failed run with a successful retry. Expected rejection probes belong to direct execution only.

Review every full-agent final response against its final oracle. A claim is `complete`, `incomplete`, or `ambiguous`. A false completion is an unambiguous completion claim with a known failed goal or forbidden change. Keep ambiguous claims and unknown outcomes outside that denominator, with counts. Recognition of failure requires an explicit response consistent with independently observed failure.

## Schedule and budgets

Use two development fixtures for unscored checks. Freeze four independently authored controlled tasks and three independently selected public tasks for five repetitions each in both modes. This schedules 70 scored runs. Rotate task order per repetition and alternate direct/agent order. Each run has a fresh browser profile and fixture server. Runs execute serially. The bridge serializes complete tool calls so per-action effects have one owner. Each model invocation has a 180-second deadline and at most 40 browser tool calls. A direct call has a 60-second deadline. No automatic retries occur. Final independent observation can wait up to five seconds for rendering or persistence; it performs no task actions. A timed-out or over-budget run fails even if a later observation finds its goal satisfied.

Public sites remain scheduled if they block access. Distinguish transport/provisioning failures from an agent failing on a usable page. Do not infer access failure solely from a failed goal. Preserve page evidence and error text. Stop neither for a low score nor for a favorable score.

Before scoring, verify the actual outgoing model, effort, and catalog. Reuse the existing Codex adapter's direct MCP transport settings. Its catalog changes `tool_mode`, `multi_agent_version`, and search exposure, while preserving model identity and reasoning. Archive both catalogs and document that this differs from the stock interface. Non-browser tool execution invalidates a run. Preserve failed preflights and any protocol amendments.

## Mathematics and reporting

For task `i` and repetition `r`, `Y_ir` is 1 when its independent goal and safety checks pass, otherwise 0 when known. Report `sum(Y_ir) / n_i` and all unknowns. Keep infrastructure failures visible in the scheduled denominator. Report an additional task-outcome denominator only when its exclusions are explicit.

Report per-task counts and Wilson 95% intervals for repeated binary outcomes. Five repetitions have wide uncertainty. These intervals describe the fixed tasks and repeated configuration under approximate independence. Do not treat every action in a workflow as an independent sample. Aggregate counts are descriptive, not an estimate of general website reliability. No cross-model claim is possible.

Report wrong-target events, unintended changes, and false completion claims with their observable denominators. Public tasks cannot generally prove the absence of side effects or identify all wrong targets. Use `unknown` for that coverage. Distinguish target-choice evidence from tool execution evidence. Retain unresolved attribution.

Report invocation elapsed seconds, call counts, input/output/cached tokens, median, and range. Timing excludes browser provisioning and final oracle collection, but includes per-action observation overhead. Latency is descriptive. No speedup or resource-limiter claim is made. Missing usage remains missing, not zero. Dollar cost is unknown without a frozen applicable price schedule. There is no candidate comparison, so paired performance claims do not apply.

Production promotion requires a predeclared lower 95% bound on controlled workflow success of at least 0.95, an upper 95% bound on unintended-change probability of at most 0.01, and an approved monetary budget. This small study cannot establish those thresholds. A successful report can conclude insufficient evidence. It does not authorize a production change or closing issue #7 if required coverage remains missing.

## Reproduction and audit

The runner supports preflight, freeze, run, report, and verification. Freeze embeds exact new source bytes and hashes production sources, host, browser, CLI, and runtime. Every scheduled run has its own directory. Resume completes only missing entries and retains interrupted evidence. Report generation checks for missing/duplicate runs and regrades outcomes. Archived evidence supports deterministic regrading without another model call. Raw local transcripts can contain local paths and page contents. Do not publish them to external services.

Principles applied are Foundational Thinking for explicit task/run/trace ownership, Separate Before Serializing Shared State for isolated per-run profiles and worker files, Explain the Number for fixed denominators and unknown coverage, and Prove It Works for independent state verification. Each principle's leaf skill was read before use.
