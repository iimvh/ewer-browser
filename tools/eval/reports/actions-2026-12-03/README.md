# Issue #7 browser action baseline

Measure production browser action execution and agent task success without changing production or replacing failed runs.

Read [the report](report.md) with its oracle-validity notice. The [frozen automatic report](raw-report.md) preserves the original grades. The post-exposure interpretation designates every scheduled Wikipedia case oracle-invalid. It grants no replacement pass.

## Verify retained evidence

Use Node 24 from the repository root. These commands make no browser or model calls.

```sh
node tools/eval/actions-study.mjs verify tools/eval/reports/actions-2026-12-03
node tools/eval/reports/actions-2026-12-03/interpret.mjs
```

The first command verifies embedded source hashes and recomputes every stored workflow and action grade. The second regenerates the validity annotation from the unchanged archive, completion reviews, and oracle-validation record. Neither command changes a stored run result.

## Files

| File | Contents |
| --- | --- |
| `evidence.json.gz` | Every scheduled run, action observation, model answer, frozen source capsule, configuration bytes, binary hashes, and audit trail |
| `summary.json` | Frozen automatic counts and resource distributions |
| `reviews.json` | Separate same-vendor completion-claim reviews, including unknown false-completion status for the invalid Wikipedia oracle |
| `claim-review-inputs.json.gz` | Original four review batches and disclosure that reviewers inherited parent history containing model identity |
| `oracle-validation.json` | Expected and observed article identity plus independent primary-source checks |
| `interpretation.json` | Derived validity, completion, focus, recovery, and action-type counts with the evidence digest |
| `decisions.tsv` | Append-only decision trail copied from the measurement session |
| `preflight.json.gz` | Unscored setup attempts and JavaScript, Rust, and grading-test logs |
| `checks.json` | Completed verification checks and the evidence digest |
| `audit.md` | Final review findings and remaining limitations |

The four claim reviews were not blinded. Their batch inputs omit model identifiers, but full-history forks exposed the parent context. All original judgments remain unchanged. The final audit uses a fresh context and is also from the same vendor.

Separate agents constructed tasks before scoring, but they also inherited production implementation excerpts. Implementation-blind selection is not established. Whether the inherited context influenced task selection is unknown. The frozen independent-authorship wording is qualified in the report and final audit.

The offline verifier can validate a partial archive. For completeness, also require `planned=retained=70` and unique indices `0..69`. The report generator enforces a complete schedule. Both conditions passed for this retained study.

Trail pointers such as `runs/026/result.json` refer to the original ignored session. The corresponding result is retained as archive row `index: 26`. Inspect a row directly with Node.

```sh
node --input-type=module <<'JS'
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const archive = JSON.parse(gunzipSync(readFileSync('tools/eval/reports/actions-2026-12-03/evidence.json.gz')));
console.log(JSON.stringify(archive.rows.find(row => row.index === 26), null, 2));
JS
```

Preflight pointers to `/tmp/actions-*.log` resolve through the `verificationLogs` object in `preflight.json.gz`. The failed first setup and superseded development attempt are also retained there. They were not scored trials.

## Repeat the original study

Follow [the frozen protocol](../../actions-protocol.md) and the report's reproduction commands with a fresh session directory. Restore the source capsule and matching binaries for the original source-drift checks. Raw transcripts remain local to the ignored session.

The original source intentionally retains the defective Wikipedia exact-match oracle so the published raw scores remain reproducible. A future study must validate its own corrected oracle and freeze a new version before scoring. This report supports no production promotion or general website reliability claim.
