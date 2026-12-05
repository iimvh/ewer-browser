# Ewer Browser with batch, against the build before it and Browser-Pilot, 2026-12-05

Temporary notes from one session. Not a stable benchmark. It follows [RESULTS-2026-12-05.md](RESULTS-2026-12-05.md).

## Setup

- Model `gpt-5.6-luna`, reasoning effort `low`, through `codex exec` with a clean `CODEX_HOME` that has one MCP server. The model is the lowest tier in Codex's model list on this machine, and `low` is the lowest effort it offers.
- The same eight tasks, prompts and grading as the earlier rounds. Nothing in them changed after the `batch` tool was written. Three runs per task per tool, 72 runs.
- Three tools ran in the same session. The three runs of one task and repetition ran at the same time, so load was equal.
  - `ewer`: the working tree with the `batch` tool.
  - `ewer-old`: commit `c9b2c15`, built in a separate worktree. It is the control, so the effect of `batch` is not mixed with model drift between sessions.
  - `bp`: `kasonye/browser-pilot` 0.6.0 at commit `8ee02c8`, cloned again and built, MCP only, asked to open its session headless.
- The only change to `run.mjs` adds the `ewer-old` tool name and its `--ewer-old` path. Tasks, prompts and grading are as before.
- Limits: a small model, eight tasks we invented, three runs per cell, tasks written after seeing what Browser-Pilot advertises. Treat a difference of one run as noise.

## Result

| tool | passed | tool calls | input tokens | seconds, summed |
|---|---|---|---|---|
| ewer | 24/24 | 91 | 2,606,515 | 779 |
| ewer-old | 23/24 | 100 | 2,512,121 | 755 |
| bp | 24/24 | 126 | 2,619,605 | 579 |

Passed, calls and input tokens per task:

| task | ewer | ewer-old | bp |
|---|---|---|---|
| form | 3/3, 7, 237k | 3/3, 18, 286k | 3/3, 11, 251k |
| approve | 3/3, 22, 553k | 3/3, 24, 567k | 3/3, 16, 335k |
| modal | 3/3, 16, 417k | 3/3, 14, 361k | 3/3, 12, 264k |
| people | 3/3, 8, 258k | 2/3, 6, 207k | 3/3, 31, 614k |
| combo | 3/3, 11, 316k | 3/3, 12, 321k | 3/3, 12, 265k |
| feed | 3/3, 9, 275k | 3/3, 8, 244k | 3/3, 23, 423k |
| orders | 3/3, 9, 276k | 3/3, 9, 263k | 3/3, 12, 250k |
| report | 3/3, 9, 275k | 3/3, 9, 263k | 3/3, 9, 217k |

Failed run: ewer-old-people-3. The agent called `collect` with `contains: "Engineer"`, did not filter by status, and answered 7.

## What the numbers show

- `batch` cut the form task from 18 calls to 7 over three runs, and its input tokens from 286k to 237k. Every form run used one `batch` call. This is the one task where the sequence of uids is known after the first read, so it is the only clear effect.
- `batch` was called 5 times in 24 runs: 3 in form, 1 in combo, 1 in modal. None stopped early or failed.
- Total input tokens did not fall. Ewer used 4% more than the control, within what one run can move. Form is one task in eight.
- Pass counts are equal within noise. The one failure was in the control and has nothing to do with `batch`.
- Browser-Pilot finished the same runs in 579 s against 779 s for Ewer. The causes are in the next sections.
- Browser-Pilot used 11 calls on form this round and 6 in the earlier round, so one cell moves by that much between sessions.

## Why Ewer was slower

The gap sat mostly in the `approve` task: 82 s per run for Ewer against 26 s for Browser-Pilot, with 11 s per tool call against 5 s. The page is static, so the time was not the page. Two faults explained it. Both were reproduced before they were fixed.

1. **A hidden tab in headless Chrome gets no frames.** Ewer opened every tab with `background: true`. In headless Chrome that tab is never drawn, so `Page.captureScreenshot` took 3 to 16 s or failed after a 20 s timeout. A tab in the foreground took 30 to 40 ms. With several tabs, each new tab hides the previous one, so a tab-by-tab `bringToFront` also races between agents. Fix: a headless Chrome opens every tab in its own window (`newWindow: true`), so no tab hides another. A Chrome with a person's windows keeps `background: true`. Test: `crates/browser/tests/tabs.rs`.
2. **A fetch whose body the page never reads is never reported finished.** The approve page calls `fetch(...)` and ignores the result. Chrome sent `responseReceived` and `dataReceived` but never `loadingFinished`. Ewer counted the request as in flight, so every click waited for the 2.5 s quiet limit although the page had been quiet after 183 ms. Fix: a request whose response arrived and that has been silent for 300 ms no longer holds the wait. A body still arriving keeps it busy up to the old 5 s limit. Test: `crates/browser/tests/settle.rs`.

`EWER_TRACE_SETTLE=1` makes the settle loop print its state every 60 ms. The probe forwards it. It is how fault 2 was found, and the first thing to run when an action is slow.

On Chrome with a person's windows, screenshots of a background tab also stalled in a separate experiment, with or without focus emulation, and the results were too noisy to name a cause. Nothing was changed for that case.

## Round after the speed fixes

Same setup, same eight tasks, same three tools, 72 runs. The old build was rebuilt from `c9b2c15` and ran in the same session.

| tool | passed | tool calls | input tokens | seconds, summed | seconds per run |
|---|---|---|---|---|---|
| ewer | 24/24 | 84 | 2,456,442 | 576 | 24.0 |
| ewer-old | 24/24 | 107 | 2,692,607 | 855 | 35.6 |
| bp | 24/24 | 129 | 2,700,706 | 607 | 25.3 |

Per task, passed, calls and seconds per run:

| task | ewer | ewer-old | bp |
|---|---|---|---|
| form | 3/3, 7, 22 s | 3/3, 19, 31 s | 3/3, 7, 18 s |
| approve | 3/3, 18, 34 s | 3/3, 26, 101 s | 3/3, 18, 30 s |
| modal | 3/3, 14, 26 s | 3/3, 15, 28 s | 3/3, 12, 21 s |
| people | 3/3, 8, 22 s | 3/3, 8, 23 s | 3/3, 32, 36 s |
| combo | 3/3, 10, 23 s | 3/3, 12, 29 s | 3/3, 16, 24 s |
| feed | 3/3, 7, 21 s | 3/3, 9, 25 s | 3/3, 26, 34 s |
| orders | 3/3, 9, 20 s | 3/3, 9, 25 s | 3/3, 9, 18 s |
| report | 3/3, 11, 25 s | 3/3, 9, 24 s | 3/3, 9, 21 s |

- Ewer went from 779 s to 576 s, and the control in the same session took 855 s, so the gain comes from the fixes and not from a quicker session. Browser-Pilot took 579 s and 607 s in the two rounds, so the session speed did not move.
- Ewer and Browser-Pilot are level on time, 576 s against 607 s. Ewer needs 84 calls against 129 and 9% fewer input tokens. Browser-Pilot loses most on `people` and `feed`, where `collect` answers in one or two calls.
- Ewer is still 3 to 5 s slower per run than Browser-Pilot on the tasks where both use the same number of calls: form 22 s against 18 s, orders 20 s against 18 s. The cause is not measured. A fixed cost per run, such as opening the tab, is the first suspect.
- All three pass every run, so this round does not separate them on correctness.

## Not covered

- Only the form task has a long run of known uids. A task that needs a fresh read after every step gains nothing from `batch`.
- The agent never combined `batch` with a step that navigates, so the stop on a new document has a test but no model run.
- Windows only. The Linux build was not run.

## Reproduce

```sh
node tools/compare/run.mjs --bp <browser-pilot checkout> --ewer-old <old ewer-browser.exe> \
  --tools ewer,ewer-old,bp --model gpt-5.6-luna --effort low --reps 3 --jobs 3 --out tools/compare/runs/<name>
```
