# Evidence-directed collection

Goal: reduce extraction errors and avoid unconditional waiting while retaining uncertainty. B4 is a research implementation in temporary extension copies. Production sources remain unchanged.

## Data ownership

`observeCollection(lock)` runs inside the page's isolated world. It returns an observation with records, a refreshed collection lock, controls, busy state and unresolved conditions. It reads rendered DOM and accessible attributes. It does not read backing scripts, future network responses or fixture oracles.

Each record contains text, optional table cells, optional logical position and optional stated size. The controller owns the occurrence ledger. It uses positions only when the current observation supplies a unique position for every record. Duplicate or changing position bases retain text multiplicity and add uncertainty. Text multiplicity is not a proof of identity across virtual windows.

The isolated world owns weak node identities and active handles. The serialized lock contains structural paths, region heading, document token and node handles. Same-document replacement fails the node check. Navigation refreshes the token and handles after locating compatible paths and heading. This is not a proof of semantic identity across documents.

## Discovery

An explicit loader can be observed before a record set exists. One- and two-record groups remain provisional. Structural candidates whose members contain more atomic record groups are removed. Compatible nested groups share their region; tbody groups share their table. A high score still chooses one collection. Other independent collections remain ambiguity, not inferred user intent.

These rules are heuristics for selecting supported candidates. They do not enumerate all possible worlds from the mathematical model. Pairwise candidate pruning and merging can have quadratic cost. No linear-time DOM extraction or stable-snapshot guarantee is claimed.

## Actions

`advanceCollection(observation, kind, milliseconds)` captures root references and registers a MutationObserver before acting. It observes the selected region and filters progress through the root's text, logical positions and explicit busy indicators. An unrelated clock is not progress.

| Result | Meaning |
| --- | --- |
| `changed` | Relevant text or position changed while explicit busy was clear, or an explicitly observed initial loader cleared |
| `moved` | Scrolling changed geometry and two animation frames elapsed without explicit busy; data growth is not established |
| `boundary` | The scroll position could not advance and no explicit busy was active |
| `timeout` | The action budget elapsed without supported progress |
| `lost` | A required root or target disappeared |

Load more precedes Next when its owned control is visible. Scrolling requires logical coverage gaps, a supported visible range, explicit scroll text, or an internal scrolling container. The controller does not add default quiet-scroll pairs before every Next.

A page can load asynchronously without those signals. Such continuation remains unknown. A quiet DOM, a scroll boundary and a matching declared total do not establish completeness.

## Background control

The controller reads, merges and chooses the next supported action. It refreshes locks, retains page-local occurrence ledgers, detects cycles, and restores the starting URL after pagination. The original summary and numeric parser remain in use. The public result reports partial completeness; detailed unresolved reasons are retained in the raw trace.

The 36-second loop budget limits admission to another step. It does not cancel every awaited browser command or guarantee restoration before the host deadline. Production use requires stronger lifecycle and deadline handling.

## Verification

Run the contract checks with Node 24:

```sh
node --test tools/eval/records-observe.test.mjs tools/eval/records-controller.test.mjs tools/eval/records-study.test.mjs tools/eval/records-answer.test.mjs
```

The observer check runs in Chromium and covers short lists, initially empty loading, sibling progress indicators, unrelated mutations, scoped navigation, malformed URL handling, table bodies, nested records and root replacement. The controller checks occurrence multiplicity, identity transitions and refreshed navigation locks.

The [protocol](records-next-protocol.md) fixes the experiment before new-page exposure. The study driver archives generated sources. The reporter verifies those hashes and regrades full record multisets and public output. Token costs and agent recovery behavior require an actual model comparison.
