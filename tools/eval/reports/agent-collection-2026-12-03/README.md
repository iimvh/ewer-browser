# Full agent loop: production collector versus E1500

Read conclusion.md before interpreting report.md/report.json. This is a controlled smallest-named-tier, low-effort Codex experiment on all eight previously opened storefront fixtures. It is not an independent-site benchmark or a comparison with Muse/Claude. The older 160-run agent study already compared collect availability; this study substitutes the collector while retaining the same browser tool catalog.

The fixed [protocol](../../agent-collection-protocol.md) and [freeze](../../agent-collection-freeze.json) define 80 scheduled invocations, gpt-5.6-luna/low, 180 seconds and 40 browser-tool requests per invocation, strict JSON final answers and no task-level retries. P is production and E is the unchanged E1500 candidate. No signed manifest is supplied. No LLM judge or posthoc score override is used. Cached input is a subset of input, not an additional token count.

Verify the retained evidence without running a model or browser:

```powershell
node tools/eval/agent-collection-report.mjs --verify tools/eval/reports/agent-collection-2026-12-03/evidence.json.gz
```

Verification checks the trusted freeze, exact source/extension/generated/host capsules, preflight model/effort/tool catalogs, scheduled rows, non-overlapping intervals, source-derived fixture oracles, raw final answers/usage/MCP traffic and every grade. The replay/report utility was added outside the candidate freeze and imports the frozen analysis and fixture sources for grading. Its timing decomposition and collector-output diagnostics are posthoc descriptive additions, never changes to pass/fail criteria. Source regrading is not independent fixture-oracle authorship.

Preserved rows include raw CLI stdout/stderr, MCP calls/results, final answers, model usage and fixture request events. The archive contains only this local synthetic experiment; connection configuration/auth tokens are not included. Raw artifacts include local filesystem paths. No monetary cost is inferred for the signed-in account.

The original scored session remains under ignored tools/eval/runs/agent-collection-v1 and cannot be overwritten. Separate reproduction requires a new session path, the exact frozen source/extension/host/native CLI/Chromium versions, and account access to the same model. Reproduction spends account usage and must never replace an unfavorable original result. Keep the frozen model catalogs and metadata overrides; those overrides disable code mode/delegation and are a controlled-interface caveat rather than stock Codex behavior.

```powershell
node tools/eval/agent-collection-study.mjs --run tools/eval/runs/agent-collection-reproduction
```

Software regressions run separately from model measurement:

```powershell
node --test --test-concurrency=1 tools/eval/*.test.mjs
npm test
```

Losslessly compressed logs and their hashes are indexed in raw-logs.json. The report and archive retain failed answers; successful CLI completion does not mean a successful task. Production promotion is a separate decision.
