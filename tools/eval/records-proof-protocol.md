# Bounded proof-based collector experiment

This implements the algorithm proposed in the conversation as a research prototype. Production and all previous frozen collectors, graders and evidence remain unchanged. The user authorized an experiment on this design, not production promotion.

## Scope and assumptions

Use a generic asynchronous collector and a real Chromium DOM adapter. The adapter selects one explicit inventory scope, reads text and stable IDs when supplied, and operates declared More/Next controls. It does not solve automatic scope discovery, localized prices, arbitrary virtualization or browser-kernel integration. These remain outside the experiment and must be reported as limitations.

A COMPLETE claim requires a verified application manifest binding the requested scope, collection nonce, immutable epoch and the exact ID-to-payload-hash inventory. The local fixture application signs the manifest with Ed25519; the browser adapter has the public key. The private key and separate grading oracle are not passed through the collector's adapter interface; the shared experiment process is not a security isolation boundary. Signed manifests are cooperative application instrumentation, not a capability available on ordinary sites. No unsigned DOM count, status, quiet interval or boundary authenticates completeness. Cryptographic authenticity does not establish that a provider's inventory statement is truthful. An immutable inventory is a stated protocol assumption.

Unidentified record observations are retained by occurrence and payload, not collapsed by equal text; their logical identity remains unresolved. An epoch change clears incompatible prior records and certificates. A scope change prevents further collection. An action attempted without relevant new evidence cannot repeat indefinitely. An overall monotonic deadline applies to observation and execution, separate from one collection-wide unconfirmed exploration budget. Actual elapsed exploration, including scheduling overshoot, is recorded without capping. Node-side timeouts cannot cancel all page work; late outstanding work and timing overshoot are reportable.

## Frozen comparison

Three variants share one implementation and DOM adapter: C0 has zero exploration budget; C300 has 300 ms; C300-blind has 300 ms and disables trusted manifest verification. All other limits match: 1200 ms total and 300 ms per operation. The 300 ms choice is an explicit cost budget chosen before running this new corpus, not a tuned optimum. Declared pending operations and dispatched controls have separate bounded operation waits.

All cases in records-proof-pages.mjs run five times per variant, in fixed rotating variant order and rotating case order. Every row gets a fresh tab; each variant/repetition gets a fresh profile. Calls are sequential. No retries, best-of selection, discarded failures or concurrent browser tests/builds during measurement. Development test failures and infrastructure failures are retained. A completed candidate freeze is immutable; a subsequent correction requires a separately identified candidate and preserves the rejected one.

The new synthetic corpus is deliberately authored against the design, not independently selected websites or an unseen holdout. Seventeen cases were opened in browser development checks before the measurement freeze. It includes unannounced delayed appends below and above the budget, static lookalikes, neutral and stuck loading statuses, signed exact/missing inventory, unsigned and wrongly bound proofs, duplicated text and conflicting IDs, identity-free recycling, pagination cycles, scope loss and epoch replacement. A dishonest-signer case uses a valid signature on an inventory omitting real application records: this deliberately violates the truthful-provider assumption and remains in the MAIN denominator and false-COMPLETE gate. It is not discarded as invalid. The missing-inventory and cyclic cases intentionally have application inventory that cannot be fully reached through the offered interface. Their missing records remain failures. Results do not establish generalization or improvement over the historical S/E1500 runs.

## Measurements and rejection criteria

Grade exact final text multisets and counts against a fixture-author oracle, independently of the collector's status. UNKNOWN and INCOMPLETE never turn missing data into an accuracy pass. Also grade false COMPLETE, ability to certify valid full snapshots, correct known-missing declarations, preservation of unknown, epoch isolation, action bounds and latency/budget overshoot. Retain every raw observation/action/result and error. Record scheduled and completed row counts and wall-clock intervals.

Compare latency only for paired repetitions where BOTH variants have exact correct data; additionally report status agreement and the pair count. Report per-case ranges and paired deltas, not just a pooled average. Any false COMPLETE rejects the soundness claim; any missing records are accuracy failures regardless of status. A timing claim requires the same limits and equally correct work; the certificate-blind ablation changes the information used to stop and must be identified as such. No joint accuracy/no-latency-increase gate or production efficacy claim is assumed satisfied.

No LLM runs or grades a task. Auxiliary LLM evaluation, if used, must use the smallest available model tier at lowest effort; this experiment initially uses none.

## Work sequence

1. Write and observe failing core contract tests, then implement the generic state machine.
2. Implement the DOM adapter, signed local fixtures and separate grader; validate the fixtures in Chromium.
3. Freeze exact sources, corpus, keys/commitments, limits and schedule before timed calls.
4. Run the entire frozen schedule once, retain raw rows and failures, independently recompute the report, then run regression checks outside measurement.

The experiment is authorized by the user's request to test the preceding algorithm. No separate implementation approval is needed for this research prototype.
