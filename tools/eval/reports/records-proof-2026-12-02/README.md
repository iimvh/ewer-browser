# Bounded proof-based collector evidence

Read [conclusion.md](conclusion.md) before interpreting [report.md](report.md). The experiment failed the unconditional false-COMPLETE gate. All 405 rows, including dishonest-signer failures, remain in [evidence.json.gz](evidence.json.gz). [report.json](report.json) has every case, error, status and paired-correct-data timing projection.

Candidate: [protocol](../../records-proof-protocol.md), [freeze](../../records-proof-freeze.json), [state machine](../../records-proof.mjs), [DOM adapter](../../records-proof-browser.mjs), [fixtures and oracle](../../records-proof-pages.mjs). These are research additions; production is unchanged.

Verify the retained archive without running Chromium:

```powershell
node tools/eval/records-proof-report.mjs --verify tools/eval/reports/records-proof-2026-12-02/evidence.json.gz
```

This checks the versioned freeze, all ten source capsules, the exact complete schedule, no overlapping call intervals and every grade recomputed with the frozen fixture oracle. It does not create an independently authored oracle or authenticate the honesty of a signed inventory. The fixture-only private key in the freeze is intentionally published for reproduction and is not a production credential.

Run software and browser contract regressions sequentially:

```powershell
node --test --test-concurrency=1 tools/eval/*.test.mjs
```

To reproduce a separately identified full measurement, retain the same Chromium executable/Node version and frozen source bytes, and choose new output directories. Never overwrite the original run or replace its results with a favorable rerun:

```powershell
node tools/eval/records-proof-study.mjs --run tools/eval/runs/records-proof-reproduction tools/eval/runs/records-proof-reproduction-report
```

Source/corpus changes require a separately named candidate/freeze and preservation of the old evidence. The original script refuses to overwrite its freeze and an existing run directory. [raw-logs.json](raw-logs.json) indexes losslessly compressed development, failure, run and verification logs. [review.md](review.md) records the read-only integrity review and its limits.
