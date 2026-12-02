# End-to-end production/E1500 agent comparison

80/80 planned invocations retained. Previously opened synthetic storefront corpus. Model gpt-5.6-luna, effort low. No retries or LLM judge.

| Task | Production P | Research E |
| --- | ---: | ---: |
| ads | 5/5 | 5/5 |
| nested | 5/5 | 5/5 |
| mixed | 1/5 | 5/5 |
| widget | 4/5 | 5/5 |
| twins | 5/5 | 5/5 |
| virtual | 4/5 | 5/5 |
| locale | 5/5 | 5/5 |
| routing | 5/5 | 5/5 |

| Side | Correct / planned | Retained | Collect adoption | Observe after collect | Repeat collect | Tool errors | Missing usage |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| P | 34/40 | 40 | 33 | 7 | 7 | 6 | 0 |
| E | 40/40 | 40 | 36 | 20 | 3 | 11 | 0 |

## Paired final-answer-correct differences

E minus P. Input tokens already include cached input tokens. These are descriptive measurements; they are not an identified causal speedup.

| Task | Correct pairs | Seconds | Input tokens | Output tokens |
| --- | ---: | ---: | ---: | ---: |
| ads | 5 | 4.407 [1.021, 6.855] | 16562.000 [-181.000, 23700.000] | 160.000 [68.000, 254.000] |
| nested | 5 | 0.448 [-3.837, 9.001] | -2.000 [-14926.000, 7813.000] | 0.000 [-171.000, 54.000] |
| mixed | 1 | 8.826 [8.826, 8.826] | 28012.000 [28012.000, 28012.000] | 172.000 [172.000, 172.000] |
| widget | 4 | 1.648 [-1.713, 5.731] | 5717.000 [-15392.000, 24958.000] | 60.000 [-158.000, 150.000] |
| twins | 5 | 2.539 [1.737, 3.571] | 8290.000 [7994.000, 8303.000] | 85.000 [30.000, 98.000] |
| virtual | 4 | -2.753 [-8.407, 2.983] | -11154.500 [-24678.000, -124.000] | -144.000 [-277.000, 44.000] |
| locale | 5 | 2.348 [0.053, 10.451] | 8821.000 [-48.000, 16578.000] | 147.000 [83.000, 209.000] |
| routing | 5 | -2.809 [-8.375, 2.048] | 989.000 [-31362.000, 8581.000] | 52.000 [-118.000, 120.000] |

Recovery sequences do not prove causal recovery. Raw answers, policy failures, fixture events, usage, CLI streams and MCP traffic are retained. No real-site or Muse/Claude parity claim is supported. Read conclusion.md before considering a production decision.

Evidence SHA256: 13c6f320c8984b045723e3646461b9640d171e8345c259f054049820f04e2e9f
