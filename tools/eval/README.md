# Collector experiment

Measures the `collect` tool of this branch against a build without it. Windows only.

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
