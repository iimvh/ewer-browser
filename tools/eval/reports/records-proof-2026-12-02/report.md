# Proof-based collector experiment

Retained 405/405 calls. New synthetic, development-exposed corpus; no historical S/E1500 efficacy comparison. No LLM task or grading.

| Variant | Correct data | False COMPLETE | COMPLETE | INCOMPLETE | UNKNOWN | Errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| C0 | 80/135 | 5 | 30 | 25 | 80 | 0 |
| C300 | 95/135 | 5 | 35 | 20 | 80 | 0 |
| C300-blind | 95/135 | 0 | 0 | 0 | 135 | 0 |

| Case | C0 correct | C300 correct | C300-blind correct |
| --- | ---: | ---: | ---: |
| static | 5/5 | 5/5 | 5/5 |
| neutral | 5/5 | 5/5 | 5/5 |
| delayed-80 | 0/5 | 5/5 | 5/5 |
| delayed-240 | 0/5 | 5/5 | 5/5 |
| delayed-900 | 0/5 | 0/5 | 0/5 |
| signed-static | 5/5 | 5/5 | 5/5 |
| signed-empty | 5/5 | 5/5 | 5/5 |
| signed-pending | 5/5 | 5/5 | 5/5 |
| signed-delayed-80 | 0/5 | 5/5 | 5/5 |
| signed-delayed-900 | 0/5 | 0/5 | 0/5 |
| signed-missing | 0/5 | 0/5 | 0/5 |
| dishonest-signer | 0/5 | 0/5 | 0/5 |
| unsigned | 5/5 | 5/5 | 5/5 |
| wrong-scope | 5/5 | 5/5 | 5/5 |
| stale-nonce | 5/5 | 5/5 | 5/5 |
| wrong-epoch | 5/5 | 5/5 | 5/5 |
| tampered | 5/5 | 5/5 | 5/5 |
| duplicate-text | 5/5 | 5/5 | 5/5 |
| duplicate-id | 0/5 | 0/5 | 0/5 |
| opaque-recycle | 5/5 | 5/5 | 5/5 |
| pagination | 5/5 | 5/5 | 5/5 |
| pagination-cycle | 0/5 | 0/5 | 0/5 |
| pending-forever | 0/5 | 0/5 | 0/5 |
| epoch-replacement | 5/5 | 5/5 | 5/5 |
| scope-loss | 5/5 | 5/5 | 5/5 |
| noisy-static | 5/5 | 5/5 | 5/5 |
| payload-mismatch | 0/5 | 0/5 | 0/5 |

## Paired correct-data latency: C300 minus C0

Milliseconds; median [min, max]. Status agreement is separate from data correctness.

| Case | Correct pairs | Same status | Delta ms |
| --- | ---: | ---: | ---: |
| static | 5 | 5 | 317.2 [293.7, 329.5] |
| neutral | 5 | 5 | 317.5 [302.4, 328.0] |
| delayed-80 | 0 | 0 | n/a |
| delayed-240 | 0 | 0 | n/a |
| delayed-900 | 0 | 0 | n/a |
| signed-static | 5 | 5 | 0.5 [-13.0, 9.8] |
| signed-empty | 5 | 5 | -0.3 [-4.4, 5.1] |
| signed-pending | 5 | 5 | 0.8 [-0.8, 5.8] |
| signed-delayed-80 | 0 | 0 | n/a |
| signed-delayed-900 | 0 | 0 | n/a |
| signed-missing | 0 | 0 | n/a |
| dishonest-signer | 0 | 0 | n/a |
| unsigned | 5 | 5 | 315.4 [308.4, 318.0] |
| wrong-scope | 5 | 5 | 313.7 [304.8, 314.8] |
| stale-nonce | 5 | 5 | 307.5 [302.1, 327.2] |
| wrong-epoch | 5 | 5 | 319.4 [305.0, 331.4] |
| tampered | 5 | 5 | 317.1 [313.7, 328.0] |
| duplicate-text | 5 | 5 | 8.4 [0.4, 10.4] |
| duplicate-id | 0 | 0 | n/a |
| opaque-recycle | 5 | 5 | 315.4 [313.1, 326.4] |
| pagination | 5 | 5 | 320.4 [307.5, 324.6] |
| pagination-cycle | 0 | 0 | n/a |
| pending-forever | 0 | 0 | n/a |
| epoch-replacement | 5 | 5 | 17.8 [2.9, 30.1] |
| scope-loss | 5 | 5 | 15.2 [-15.0, 20.0] |
| noisy-static | 5 | 5 | 311.1 [287.3, 322.3] |
| payload-mismatch | 0 | 0 | n/a |

## Paired correct-data latency: C300-blind minus C0

Milliseconds; median [min, max]. Status agreement is separate from data correctness.

| Case | Correct pairs | Same status | Delta ms |
| --- | ---: | ---: | ---: |
| static | 5 | 5 | 319.5 [312.1, 327.7] |
| neutral | 5 | 5 | 312.8 [300.4, 319.5] |
| delayed-80 | 0 | 0 | n/a |
| delayed-240 | 0 | 0 | n/a |
| delayed-900 | 0 | 0 | n/a |
| signed-static | 5 | 0 | 307.4 [299.9, 323.5] |
| signed-empty | 5 | 0 | 310.3 [295.6, 315.4] |
| signed-pending | 5 | 0 | 627.1 [607.1, 631.3] |
| signed-delayed-80 | 0 | 0 | n/a |
| signed-delayed-900 | 0 | 0 | n/a |
| signed-missing | 0 | 0 | n/a |
| dishonest-signer | 0 | 0 | n/a |
| unsigned | 5 | 5 | 319.3 [318.3, 323.0] |
| wrong-scope | 5 | 5 | 319.1 [307.8, 320.2] |
| stale-nonce | 5 | 5 | 311.0 [306.2, 322.0] |
| wrong-epoch | 5 | 5 | 317.3 [303.0, 325.5] |
| tampered | 5 | 5 | 315.0 [311.6, 321.8] |
| duplicate-text | 5 | 0 | 318.9 [312.7, 327.7] |
| duplicate-id | 0 | 0 | n/a |
| opaque-recycle | 5 | 5 | 319.3 [310.0, 325.3] |
| pagination | 5 | 5 | 320.8 [304.9, 333.6] |
| pagination-cycle | 0 | 0 | n/a |
| pending-forever | 0 | 0 | n/a |
| epoch-replacement | 5 | 0 | 325.8 [314.4, 333.8] |
| scope-loss | 5 | 5 | 7.8 [-13.7, 19.4] |
| noisy-static | 5 | 5 | 312.5 [293.6, 319.5] |
| payload-mismatch | 0 | 0 | n/a |

## Paired correct-data latency: C300-blind minus C300

Milliseconds; median [min, max]. Status agreement is separate from data correctness.

| Case | Correct pairs | Same status | Delta ms |
| --- | ---: | ---: | ---: |
| static | 5 | 5 | 3.7 [-1.9, 18.4] |
| neutral | 5 | 5 | -4.7 [-16.7, 16.8] |
| delayed-80 | 5 | 5 | -3.0 [-5.7, 0.8] |
| delayed-240 | 5 | 5 | 1.8 [-8.2, 7.7] |
| delayed-900 | 0 | 0 | n/a |
| signed-static | 5 | 0 | 307.9 [301.8, 318.5] |
| signed-empty | 5 | 0 | 310.6 [300.1, 312.9] |
| signed-pending | 5 | 0 | 621.3 [607.9, 630.5] |
| signed-delayed-80 | 5 | 0 | 231.2 [217.0, 236.5] |
| signed-delayed-900 | 0 | 0 | n/a |
| signed-missing | 0 | 0 | n/a |
| dishonest-signer | 0 | 0 | n/a |
| unsigned | 5 | 5 | 5.0 [0.9, 14.4] |
| wrong-scope | 5 | 5 | 4.3 [-1.5, 12.6] |
| stale-nonce | 5 | 5 | -1.2 [-19.6, 14.9] |
| wrong-epoch | 5 | 5 | -3.5 [-28.4, 12.3] |
| tampered | 5 | 5 | -2.1 [-13.0, 1.3] |
| duplicate-text | 5 | 0 | 311.2 [304.1, 326.9] |
| duplicate-id | 0 | 0 | n/a |
| opaque-recycle | 5 | 5 | -0.8 [-5.0, 5.3] |
| pagination | 5 | 5 | -3.7 [-10.9, 25.5] |
| pagination-cycle | 0 | 0 | n/a |
| pending-forever | 0 | 0 | n/a |
| epoch-replacement | 5 | 0 | 310.8 [303.7, 314.0] |
| scope-loss | 5 | 5 | 1.3 [-12.2, 3.5] |
| noisy-static | 5 | 5 | -3.2 [-3.8, 8.5] |
| payload-mismatch | 0 | 0 | n/a |

All failures and operation-timeout outcomes remain in the archive. UNKNOWN never converts a missing-record result into a pass. Signed immutable manifests require a cooperative trusted application. A valid signature cannot prove the signer tells the truth. See conclusion.md for interpretation.

Evidence SHA256: 2927c1cefe933cb848b6ceaa201afda1f87e70a2b1d6abb54c50bb49b0c8a869
