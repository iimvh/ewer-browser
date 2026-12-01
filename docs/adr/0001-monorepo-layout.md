# 1. Monorepo layout

Date: 2026-12-01. Status: accepted.

## Context

The host, extension, product page, installers and scripts sat in a nearly flat tree. It was hard
to tell which files ship, which are tools, and which belong together.

## Decision

One repository, grouped by product:

- `apps/` for what ships, `crates/` for reusable Rust libraries;
- `packaging/` per system, `tools/` per job, `tests/e2e/` for checks that span apps;
- tests beside the part they test;
- `package.json` as the single list of commands, without npm dependencies.

Build systems such as Bazel, Nx or Turborepo are not used. Cargo and Node cover this size.

## Consequences

- A new app or library has an obvious folder.
- Release archives keep their flat layout, so installers also recognise the source tree.
- Anyone who loaded the unpacked extension from source selects `apps/extension/src`.

The design is in [`docs/specs/2026-12-01-monorepo-layout-design.md`](../specs/2026-12-01-monorepo-layout-design.md).
