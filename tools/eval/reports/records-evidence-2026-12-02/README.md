# Replay and inspect

Goal: reproduce grading and inspect the repaired evidence contract without running another collector experiment.

Read [conclusion.md](conclusion.md), including the rejected latency gate and the failed concurrent B7 verification. [report.md](report.md) contains all 44 cases. [paired-analysis.json](paired-analysis.json) contains all three pairwise projections. [raw-logs.json](raw-logs.json) records the byte counts and hashes of 17 losslessly compressed logs, including failed checks. Local originals remain under ignored `tools/eval/runs`.

Run from the repository root with the historical Git objects present:

```powershell
node tools/eval/records-controlled-verify.mjs tools/eval/reports/records-evidence-2026-12-02/evidence.json.gz
node tools/eval/records-published-check.mjs tools/eval/reports/records-evidence-2026-12-02/evidence.json.gz tools/eval/reports/records-evidence-2026-12-02
node tools/eval/records-evidence-analysis.mjs tools/eval/reports/records-evidence-2026-12-02/evidence.json.gz tools/eval/reports/records-evidence-2026-12-02/paired-analysis.json --verify
node --test --test-concurrency=1 tools/eval/*.test.mjs
```

The first command rehydrates archived verification sources and checks all 660 rows. The second checks the published tables. The third checks the three-way analysis against the full verified archive. The last executes every eval test sequentially; the separate failed concurrent invocation remains retained evidence. The original `npm test` command passed separately with `RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu`.

`audit-index.json` binds the published artifacts and relevant posthoc tooling. Binary files use raw SHA256; text uses UTF-8 with CRLF converted to LF. The index cannot establish the truth of prose. The trusted freeze and source-derived grader replay provide the separate provenance and scoring checks.
