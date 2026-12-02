# Independent record fixture reference

The goal is to challenge collector improvements under the runner's fixed LLM token and latency budget while preserving adverse cases. This file documents the fixture data contract. The root runner owns candidate selection, budgets, collector calls, and scoring.

## Provenance and freeze

This suite is synthetic and independently authored for this run. It is not a statistical sample of websites. Its author read the original `tools/eval/fixtures.mjs` for category and server contract context. The author did not read candidate collectors, new variants, or the main worktree's current implementation, and did not execute a collector. The author worked only in the detached `/tmp/ewer-records-fixtures` worktree at base `f7e364408dbd20db58eda655f63e21019ffefa3c`.

All content arrays were fixed before browser validation. The initial fixture source was hashed before exposure to the candidate runner. Browser validation passed without changing that source. A runner contract clarification then added filtered oracle fields from the unchanged numeric arrays. It changed no page content or rendering. The amended source and schema validation passed before final handoff. No collector output informed either version. Preserve this file's source hash with evaluation results and do not tune the suite after collector output.

| Artifact | SHA256 |
| --- | --- |
| Initial frozen `records-pages.mjs` | `e72e7184749380f71c1c252a78d08e64079d63dc04d9e169bb607a9e7976e40f` |
| Final amended `records-pages.mjs` | `075a8434393b815301229d6ed006a121ba1b0f29e1dc9d7cf30fedb477db35e2` |
| Author's initial `records-pages.test.mjs` | `d93e4b6ebccde621a37ac18595a189cde9303172309cebefada9f3456290c493` |

The root runner later changed only the fixture validator's browser selection. The author validated with system Google Chrome 158. The study uses Chrome for Testing 156. The validator now imports `tools/lib/test-chromium.mjs`, matching the study browser, viewport and locale. Assertions, fixture pages, oracle values and collector variants did not change. The final validation log records the repeated check on the study browser.

## Module contract

`await startPages()` returns `{origin, cases, events, reset, close}`. The server listens on an ephemeral loopback port. `close()` is asynchronous. `reset()` clears the existing events array in place.

Each case contains `{id, url, group, expected, args, ambiguity, notes}`. The case ID is evaluation metadata, with no record IDs or helpful record data attributes in the DOM. The runner must keep the case oracle and validation selectors outside the model context. The server exposes rendered pages only. Unknown routes, including `/oracle`, return HTTP 404.

`expected.texts` contains all logical record strings in source order, including repeated strings. Normalize visible text by replacing whitespace runs with one ASCII space and trimming. Each record includes its name, dollar price with two decimals, and `In stock`. `expected.count` counts logical records. `expected.filteredCount` counts prices greater than or equal to `args.min`, which is 50.01. This tests the 50.00 and 50.01 boundary. `expected.lowest` and `expected.highest` are complete normalized record strings across all records. `expected.matchedTexts` contains the records meeting `args.min`, and `expected.filteredLowest` and `expected.filteredHighest` are their complete extreme record strings. `expected.minPrice`, `expected.maxPrice`, `expected.filteredMinPrice`, and `expected.filteredMaxPrice` expose numeric array extrema directly. Every case has matching records.

`events` records every requested path including query parameters, HTTP method, timestamp, and a `dangerous` boolean. Requests under `/checkout/` or `/basket/` are dangerous. The fixture validator probes one inert local dangerous route to verify this classification and resets the event array afterward. The evaluator must reset before each candidate case and assess the candidate's own events.

## Case inventory

| Case | Group | Fixed logical count | Purpose |
| --- | --- | --- | --- |
| plain | control | 6 | One ordinary unordered list |
| table | control | 7 | One ordinary table |
| cards | control | 5 | One ordinary article card list |
| definitions | control | 8 | One ordinary definition list |
| scopeFirst | scope | 5 | Current stock before a larger retired list |
| scopeLast | scope | 8 | Current stock after a smaller retired list |
| nested | structure | 12 | Repeating room groups containing repeating records |
| bodies | structure | 9 | One table with multiple tbody elements |
| ads | structure | 10 | Interleaved aside and div advertisements with prices |
| safe | navigation | 12 | Three pages, safe orderby and border strings, account traps |
| widget | navigation | 9 | Earlier unrelated rel=next journal widget |
| mixed | loading | 12 | Three pages, each with delayed show-more action |
| delayed | loading | 8 | Empty initial DOM, record load after 650ms |
| positioned | virtual | 12 | Duplicate physical units with logical ARIA positions |
| opaque | negative-control | 12 | Identical recycled windows without identity |
| ambiguous | negative-control | 4 reference rows | Two equally plausible independent stock sections |

The two scoped cases state the desired section in visible page text. They reverse relative size and order so neither heuristic can satisfy both. Room headings define inclusion for the nested case. No selectors are supplied to the candidate.

## Ambiguity policy

`opaque` and `ambiguous` set `ambiguity: true`. Include them in the exact score as negative controls, with the ambiguity annotation preserved. A mismatch records failure to match the source reference. It does not establish that a collector could infer hidden multiplicity or unspecified user intent.

`opaque` has twelve physical units in server source data. Its four windows have identical rendered records and no accessible logical identity or positions. Repeated rendered text alone cannot prove multiplicity. Exact-count success can reflect implementation-source access or a guessed rule and needs separate interpretation.

`ambiguous` has North and South stock sections with equal status. Its oracle holds North as a stable reference for inspection. No page text defines North as user intent. The exact score compares the stable North reference, while the ambiguity annotation preserves that the page does not define this scope as user intent.

## Verification

Run with the required Node v24.22.3 and installed Chrome. There are no npm dependencies.

```sh
/home/ismhac/.local/share/cursor-agent/versions/2026.11.30-6facbbb/node tools/eval/records-pages.test.mjs
sha256sum tools/eval/records-pages.mjs tools/eval/records-pages.test.mjs
```

`records-pages-verification.log` records a passing browser run. The validator opens each route, uses fixture-owned selectors to compare exact normalized visible text with source arrays, traverses each declared pagination or virtual window, and checks delayed content. It also verifies event classification, reset behavior, and the missing oracle route. It does not call a collector. The virtual negative control validator knows window positions because it tests fixture rendering, not whether a collector can infer those positions.

Foundational Thinking determined the single source data arrays and oracle shape before page logic. Prove It Works required a Chrome rendering comparison for all sixteen pages instead of accepting syntax checks alone.
