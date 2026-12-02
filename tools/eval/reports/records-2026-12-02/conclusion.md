# Collector study conclusion

Goal: reduce collection errors without increasing total LLM tokens or latency.

The joint target is NOT VERIFIED. No prototype is promoted to production.

The study completed 480 primary calls across 24 synthetic cases, four variants and five repetitions. Another 12 calls measured timing phases separately. The archives also preserve 35 excluded pilot calls. All primary failures remain in the tables.

B1 halves full harvest calls on the ordinary development list from six to three, but does not fix extraction errors. A separate profile attributes only 24.6ms of the baseline's 1176ms RPC to harvest RPCs, while fixed waits account for 1000ms. This small component cannot compensate for seconds of extra waiting. The profile is one diagnostic call per variant and case, not a repeated CPU benchmark.

B2 improves scoped extraction and pagination on several cases. It still chooses the wrong initial list when an unrelated retired list wins discovery scoring. It also fails nested records, multi-tbody coverage, initially short or empty lists, and virtual identity. Its combined changes do not isolate the effect of ownership from URL/control filtering.

B3 reads all 18 records in the development mixed-loading case in all five repetitions. It does not fix the new mixed case, which initially exposes only two records and fails discovery. On correctly completed development widget tasks, B2's median is 2003ms and B3's is 4188ms. The corresponding new widget medians are 2020ms and 4208ms. These are equal-correct-work comparisons, not comparisons against a faster incorrect collector.

The two new ambiguous cases remain in reference-agreement tables. Agreement with the North reference does not demonstrate inferred user intent. The opaque virtual case has no observable occurrence identity in rendered records. It does not define an inferable exact count. The new non-ambiguous cases produce 25/70 complete reference matches for B0 and B1, and 40/70 for B2 and B3. All 16 new cases, including both ambiguous cases, remain reported separately.

No model task, independent real-site run, or static DOM replay was performed. The direct gate failed to support the joint target. Total agent tokens and agent latency remain unverified. A competent programmatic-agent baseline is still needed before claiming an advantage over provider tools.

The next experiment should distinguish evidence that local expansion exists from a default policy that always performs quiet scroll probes. Initial discovery also needs a separate hypothesis for two-record and delayed-empty states. Neither change should be tuned against the newly opened suite and then called a holdout result. The new suite is now development evidence.

## Verification and principles

The reporter regrades all 492 archived primary and profile rows and checks source hashes. The stricter public-answer amendment produces no original-pass/public-fail disagreements. Eleven checks pass, including exact rendering of all 16 new pages in the same Chrome for Testing 156 used by the study. See `verification.log` and `review.md`.

- Foundational Thinking kept record ownership, controls and evidence explicit in the prototype data shape.
- Build the Lever produced rerunnable collection, grading and report commands.
- Explain the Number fixed the promotion rule before running and separated incorrect shortcuts, pilot calls, diagnostic profiles and actual model usage.
- Prove It Works required full record multiplicity and public answers, not just a matching total.
- Sequence Work into Verifiable Units captured baseline behavior before new-page exposure, checked grader mutations, then froze and ran the variants.
