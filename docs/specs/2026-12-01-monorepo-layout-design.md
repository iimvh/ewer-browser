# Monorepo layout

Date: 2026-12-01. Status: approved.

## Intent

Group the flat repository into a layout like large product teams use, so that each product, the
shared library, the installers and the developer tools each have one obvious home.

## Goals

- Programs that ship live in `apps/`; reusable Rust code lives in `crates/`.
- Files are grouped by feature. Tests sit beside what they test; end-to-end checks sit together.
- The repository root holds configuration and the README only.
- `package.json` is the one place to start tests, checks and packaging.
- `docs/architecture.md` and `docs/development.md` explain the project to a new contributor.

## Non-goals

- Behaviour changes. The only edits to program code are paths and module names.
- Bazel, Nx, Turborepo, rustfmt or clippy in CI, `CONTRIBUTING.md`, `CODEOWNERS`, a license.
- Changing the layout inside the product page, whose file names are public URLs.

## Anti-goals

- A release archive whose install steps differ from before.
- A release that names this computer's account or project folder.

## Layout

```
apps/
  host/                 Cargo.toml (package ewer-browser)
    src/                main.rs, agents/ bridge/ chat/ mcp/ workspace/
    tests/
  extension/
    src/                manifest.json, background/ panel/ popup/ shared/
    tests/
  site/                 unchanged inside
crates/kernel/          Cargo.toml (package ewer-kernel), src/ tests/ examples/
packaging/
  windows/              install, uninstall, deployment, package (.ps1), mcp-config.example.json, tests/
  linux/                install, uninstall, deployment, package (.sh), tests/
tools/                  lib/ release/ verify/ preview/ bench/
tests/e2e/              verify-chat, verify-e2e, verify-linux, verify-product, fixtures/
docs/                   architecture.md, development.md, adr/ specs/ plans/
Cargo.toml (workspace)  Cargo.lock  package.json  README.md  .gitignore
```

## Rules

- A release archive keeps its flat layout: program, README, installer scripts and `extension/`
  side by side. Inside `extension/` the new subfolders appear.
- The installers run from an extracted release and from `packaging/<system>/` in the source tree.
- `target/` stays at the repository root, so build outputs keep their paths.
- The version stays on one `version = "x.y.z"` line in the root `Cargo.toml`, under
  `[workspace.package]`.
- The extension ID, native host name and install folders do not change. Installing the new
  release over the old one works.

## Approaches

| Approach | Trade-off |
| --- | --- |
| Group root scripts only | Least risk; sources stay flat |
| Group root and inside existing folders | Moderate churn; products stay mixed at the top level |
| Monorepo with `apps/`, `crates/`, `packaging/`, `tools/` | Most paths change; each product has one home |

Chosen: the monorepo, because the goal is the organisation used by large product teams. No single
standard exists, so only the parts that pay off at this size are taken.

## Consequences

- Someone who loaded the unpacked extension from the source tree selects `apps/extension/src`.
- Linux-only checks cannot run on a Windows computer; CI runs them.
