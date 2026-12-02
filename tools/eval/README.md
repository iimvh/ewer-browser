# Collector experiment

Measures the `collect` tool. The Codex runner runs on Linux. The browser harness also preserves Windows support for the historical Claude experiment.

The [Codex report of 2026-12-02](reports/2026-12-02-codex.md) records 160 scored runs, per-task results, reproduced defects and measurement limits.

## Collector algorithm study

The [study protocol](records-protocol.md) defines four frozen collector variants and an independently authored synthetic suite. These variants run in temporary extension copies. They do not change the production collector. The [conclusion](reports/records-2026-12-02/conclusion.md) records the failed joint target. The [full results](reports/records-2026-12-02/report.md) preserve all cases. The [fixture reference](records-pages-report.md) explains the source oracle and ambiguous cases.

Use Node 24 and the existing release host binary. Each measurement command requires a fresh session directory. Profile calls are separate from the five-repetition timing samples.

```sh
node --test tools/eval/records-study.test.mjs tools/eval/records-answer.test.mjs
node tools/eval/records-pages.test.mjs
node tools/eval/records-study.mjs --phase development --repetitions 5 --session tools/eval/runs/records-development
node tools/eval/records-study.mjs --phase independent --repetitions 5 --session tools/eval/runs/records-independent
node tools/eval/records-study.mjs --phase development --profile --cases ads,mixed,widget --repetitions 1 --session tools/eval/runs/records-profile
node tools/eval/records-report.mjs
```

The report command checks source hashes and regrades every raw result before creating a compressed archive and tables. The separate public-answer check preserves the original grades. No model task runs in this study, so it cannot establish unchanged agent token usage. The eight older storefront fixtures are development cases now.

## Evidence-directed follow-ups

The [factorial diagnosis](reports/records-ablation-2026-12-02/conclusion.md) retains 120 calls that separate ownership/identity from broad status waiting. The [B7 conclusion](reports/records-b7-2026-12-02/conclusion.md) retains another 440 calls on all 44 opened cases. B7 repairs quiet-lazy against structure-only S, but adds about five seconds of unnecessary waiting on equally correct busy-ledger work. B7 is not promoted. There is no new-site or token/agent-latency claim.

Verify the exact archived sources and published tables from this repository with the historical Git fixture commit available:

```sh
node tools/eval/records-controlled-verify.mjs tools/eval/reports/records-ablation-2026-12-02/evidence.json.gz
node tools/eval/records-controlled-verify.mjs tools/eval/reports/records-b7-2026-12-02/evidence.json.gz
node tools/eval/records-published-check.mjs tools/eval/reports/records-ablation-2026-12-02/evidence.json.gz tools/eval/reports/records-ablation-2026-12-02
node tools/eval/records-published-check.mjs tools/eval/reports/records-b7-2026-12-02/evidence.json.gz tools/eval/reports/records-b7-2026-12-02
node tools/eval/records-audit-index.mjs
```

The [decision trail](reports/records-ablation-2026-12-02/decisions.tsv) is append-only. The audit index hashes its versioned snapshot and human prose; hashes do not prove prose semantics. Published summary tables and paired analysis are regenerated from retained rows. `records-fixture-reference.mjs` demonstrates the USD fixture-acceptance checks on six existing real Chromium reference paths. It is a trusted adapter, not a new independently authored dataset or a certificate for untrusted action claims.

The [B6 ownership conclusion](reports/records-ownership-2026-12-02/conclusion.md) **rejects the candidate**. All 540 scheduled calls are retained. B6 repairs two opened failures but regresses on `lazy-marker`; the new fixture submission has oracle/rendering defects. Two further fixture submissions failed preflight and made zero collector calls. No algorithm or grader was tuned after exposure, and no production change was promoted. Read that conclusion before interpreting the machine-generated tables.

Verify the B6 archive and the preserved failed submissions without a browser or model:

```sh
node tools/eval/records-ownership-verify.mjs tools/eval/reports/records-ownership-2026-12-02/evidence.json.gz
node tools/eval/records-ownership-verify.mjs tools/eval/reports/records-ownership-2026-12-02/failed-preflight-v1.json.gz
node tools/eval/records-ownership-verify.mjs tools/eval/reports/records-ownership-2026-12-02/failed-preflight-v2.json.gz
```

The bootstrap uses the versioned freeze and archived exact source bytes, including the host capsule. Failed preflight verification proves snapshot integrity; it does **not** mean the fixtures passed validation. Repeating live measurements requires restoring the source capsule bytes exactly; checkout newline conversion otherwise changes the frozen hashes. The original live runner requires a fresh explicit session and rejects source drift. Raw local sessions remain under ignored `tools/eval/runs/`.

The follow-up [B4 results](reports/records-next-2026-12-02/report.md) and [B5 status results](reports/records-status-2026-12-02/report.md) preserve separate frozen rounds. The [implementation notes](records-observe.md) describe provisional discovery, occurrence merging and event-driven waiting. These remain research variants.

Verify the saved follow-up archives without a browser or model:

```sh
node tools/eval/records-verify.mjs
```

Run a new comparison in fresh session directories:

```sh
node tools/eval/records-next-study.mjs --phase development --repetitions 5 --session tools/eval/runs/records-next-development
node tools/eval/records-next-study.mjs --phase independent --repetitions 5 --session tools/eval/runs/records-next-known
node tools/eval/records-next-study.mjs --phase fresh --repetitions 5 --session tools/eval/runs/records-next-fresh
node tools/eval/records-status-study.mjs --phase opened --repetitions 5 --session tools/eval/runs/records-status-opened
node tools/eval/records-status-study.mjs --phase fresh --repetitions 5 --session tools/eval/runs/records-status-fresh
```

These are direct collector calls. They do not run Codex. Report generation also expects preserved development pilots; use the saved-archive verifier when reviewing the published evidence.

## Run with Codex

Use Node 24, Python 3, Rust, Chromium and a signed-in Codex CLI. Chromium defaults to the Playwright location in `tools/lib/test-chromium.mjs`; set `EWER_BROWSER_TEST_CHROMIUM` for another binary.

```sh
cargo build --release --locked
codex login status
node --test tools/eval/fixtures.test.mjs
python3 -I tools/eval/codex-grade.py --self-test

# Four model smoke runs, separate from the scored runs.
node tools/eval/codex-run.mjs --smoke --tasks fiction,ads --session tools/eval/runs/codex-smoke

# Eight public tasks and eight frozen storefront fixtures, five repetitions per side.
node tools/eval/codex-run.mjs --repetitions 5 --session tools/eval/runs/codex-main

# Resume an interrupted session. Keep its source, binary and task selection unchanged.
node tools/eval/codex-run.mjs --resume --repetitions 5 --session tools/eval/runs/codex-main
```

The runner fixes the model to `gpt-5.6-luna` and reasoning effort to `low`. It spends the signed-in account's usage. It never substitutes another model. The selection follows the local model catalog's description for simpler tasks, not a measured ranking of all available models.

Both sides use the same release binary. Side A removes `collect` and its server guidance through `bridge.mjs`; side B exposes it. An attempted `collect` call on A is rejected. Each run has a fresh browser profile and MCP connection. Runs execute sequentially with alternating side order. The limit is eight minutes per run. Infrastructure failures get at most one retry; model failures and timeouts remain failures.

Before any scored run, the runner saves independently fetched public reference data and source bytes, freezes source hashes, captures both actual outgoing tool catalogs with a local endpoint, calls the collector directly and runs smoke tasks. Fixtures cover advertisements, nested lists, lazy loading with pagination, unrelated Next links, identical list markup, virtual repeated rows, localized prices and safe pagination alongside checkout links. Their expected values come from source arrays, never the collector.

Codex 0.173.0 model metadata enables code-mode and delegation independently of feature flags. The runner saves the original catalog and a session-local copy that changes only the selected model's `tool_mode`, `multi_agent_version` and `supports_search_tool` to expose MCP directly without delegation. Model identity and reasoning stay unchanged. Shell, web, plugins, skills and other MCP servers are disabled. Codex still advertises resource helpers, `request_user_input` and `apply_patch` in a read-only sandbox. Catalog preflight rejects other tool surfaces, and non-browser execution invalidates a run. This tool configuration differs from the stock Codex interface and is identical on both sides.

Artifacts stay under the git-ignored session directory:

- `manifest.json`, original and effective model catalogs, `source/` with frozen runner code, and public `truth.json` with source snapshots.
- `preflight/` for request catalogs, direct collector output and smoke transcripts.
- `runs/` for raw Codex stdout, stderr, MCP traffic and normalized results.
- `truth-after.json`, `drift.json` and `reference-validation.json` for reference changes and blocked sources after the run.
- `report.json` and `report.md` for automatic scores, missing runs, failures, paired results and median/range metrics.

Do not publish raw transcripts. They contain local paths and page contents. Reports do not estimate dollars from token usage. Automatic text checks are provisional until every final answer is reviewed. Record justified content overrides in the session's `reviews.json`, then rerun `python3 -I tools/eval/codex-grade.py SESSION`.

Reported seconds cover the Codex invocation and its tool operations. They exclude browser provisioning, cleanup and reference fetching. Latency is descriptive; the report does not establish a speedup without evidence of the limiting resource.

## Files

| File | Contents |
| --- | --- |
| `harness.mjs` | Extension and host in a disposable headless Chromium profile |
| `direct.mjs` | Calls `collect` on each test list without a model |
| `run.mjs`, `tasks.json` | Runs the tasks with the `claude` CLI |
| `grade.py` | Scores the runs and reports calls, tokens, time and cost |
| `truth.py` | Reference values parsed with selectors written for each site |

## Run

```powershell
# This branch
cargo +stable-x86_64-pc-windows-gnu build --release --locked --target x86_64-pc-windows-gnu
node tools/eval/direct.mjs

# A second checkout without collect, as the base build
git worktree add ..\ewer-base refactor/monorepo-layout
cargo +stable-x86_64-pc-windows-gnu build --release --locked --target x86_64-pc-windows-gnu --manifest-path ..\ewer-base\Cargo.toml

$env:EWER_EVAL_BASE = '..\ewer-base'
node tools/eval/run.mjs 1 5
python -I tools/eval/grade.py
```

`run.mjs` spends money on the signed-in account. Transcripts go to `tools/eval/runs`, which git ignores. They hold local paths, so do not publish them.

## Results of 2026-12-01

Effort `low`. Five multi-page list tasks (`quotes`, `scroll`, `loadmore`, `laptops`, `fiction`). Haiku 5.5 ran five times per task and Haiku 4.5 three times. Values are means per run.

| Measure | 5.5 base | 5.5 collect | 4.5 base | 4.5 collect |
| --- | --- | --- | --- | --- |
| All checks pass | 20/25 | 25/25 | 5/15 | 15/15 |
| Tool calls | 19.7 | 3.3 | 26.5 | 3.2 |
| Input tokens | 364k | 74k | 1,054k | 71k |
| Seconds | 45 | 26 | 119 | 35 |
| Cost in USD | 0.0120 | 0.0030 | 0.231 | 0.029 |

Three single page tasks (`range`, `catalog`, `wiki`) as a control.

| Measure | 5.5 base | 5.5 collect | 4.5 base | 4.5 collect |
| --- | --- | --- | --- | --- |
| All checks pass | 13/15 | 12/15 | 9/9 | 9/9 |
| Input tokens | 47k | 44k | 37k | 54k |

These numbers are optimistic. The collector was written and corrected on the same pages that the experiment measures. The run that produced them kept user settings with plugins and one skill turned off. `run.mjs` here loads no user settings at all.
