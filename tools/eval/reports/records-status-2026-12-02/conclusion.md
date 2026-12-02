# Evidence-directed solution conclusion

Goal: improve collection correctness without increasing end-to-end model tokens or latency.

The implementation advances collection and tool latency, but the joint target remains NOT VERIFIED. Production sources remain unchanged.

## Implemented solution

B4 separates page observation, local actions and background control. It retains one- and two-record candidates, observes explicit initial loaders, reads nested groups and multiple tbody elements, retains logical positions, refreshes navigation locks, and waits for relevant changes instead of fixed 500ms sleeps and default quiet-scroll pairs. Conservative partial reporting prevents a missing continuation from becoming a generic completeness claim.

B4 exposed a new correctness regression on a lazy list with a visible continuation status. That result remains in the first report. B5 adds only scoped status continuation and loading observations. It was frozen against another independent six-page set before collector exposure. No B5 changes followed those outputs.

## Measured results

The B4 study contains 570 primary calls and nine separate diagnostic calls. B4 matches 21 of 24 previously opened cases, and 12 of 14 new cases, with five repetitions per case. B2 matches 13 of the old 24 and six of the new 14. These are synthetic case counts, not independent website accuracy estimates. Ambiguous cases remain reference comparisons.

On the original mixed-loading case, both B3 and B4 collect all 18 records in all five repetitions. Their collect-RPC medians are 5840ms and 616ms. B4's range is 604..720ms. This is a tool measurement, not an agent latency result.

The B5 follow-up contains 200 primary calls. On the opened 14 cases, B4 matches 12 and B5 matches 13. The repaired lazy-marker case matches in five of five B5 calls. On six further unseen cases, B4 matches two and B5 matches three. B5 correctly waits for a second loading stage, while B4 stops after the first partial insertion. No per-case data regression against B4 occurs in this follow-up.

The performance constraint is still open. On the correctly completed recycled-ledger case, B4's median is 140ms and B5's is 156ms. The observed ranges are 136..148ms and 148..160ms. These small samples do not justify declaring zero-margin latency non-regression. Do not hide this increase behind larger gains elsewhere.

Nineteen checks pass across the main and follow-up verification commands. The rerunnable archive verifier checks 779 raw measured rows, including diagnostics, source snapshots, full record multisets and public answers. Seventy development pilot calls remain separate. One failed preflight before any collector call is also preserved.

## Failures that remain

- `quiet-lazy` provides a continuation status whose wording is not recognized. The needed information exists; this is a policy limitation, not an impossible observation problem.
- `busy-ledger` places pagination outside the selected section. The ownership relation is too narrow, so only the first page is read.
- `local-positions` contains three named sublists. The selected region covers one sublist rather than their enclosing collection.
- The earlier localized-price parser, desired scope among independent lists, and identity-free virtual multiplicity remain unsolved. B5 was not measured again on all older cases, so no new claim about those cases follows.

No model task or independent real-site run was performed. More returned data and partial reports can change model token usage and recovery behavior. Zero model calls in this direct study are not evidence of unchanged application token costs.

## Next design boundary

The next ownership model must distinguish the presentation section from the requested collection and its controls. It needs a supported way to connect enclosing collections, nested record groups and adjacent pagination. Expanding a keyword list alone does not solve that relation.

Before another effectiveness claim, define that contract, freeze the next candidate, use the opened stress pages as development data and obtain a new independent set. A competent programmatic-agent baseline remains necessary for an end-to-end token and latency comparison.

Model the Domain shaped the observation and occurrence state. Attack the Premise removed discovery-before-loading. Build the Lever produced rerunnable drivers and source capsules. Explain the Number kept failures and unequal-work timings separate. Prove It Works required exact record and public-answer checks.
