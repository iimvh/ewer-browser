# Monorepo Layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the repository to the monorepo layout without changing behaviour.

**Architecture:** `git mv` first, then fix only the paths and module names each move breaks. Every task ends with its checks passing and one commit.

**Tech Stack:** Rust (Cargo workspace), Chrome MV3 extension, Node 24 scripts, PowerShell 5.1, bash.

**Spec:** `docs/specs/2026-12-01-monorepo-layout-design.md`

## Global Constraints

- No behaviour changes; no new dependencies.
- Release archives stay flat, with `extension/` beside the installer scripts.
- Extension ID, native host name `dev.hackid.ewer_browser` and install folders unchanged.
- Version line `version = "0.3.0"` stays in the root `Cargo.toml`.
- Shell scripts keep their executable bit.
- Rust commands on this computer use `+stable-x86_64-pc-windows-gnu --target x86_64-pc-windows-gnu`.

## Review Focus

- A release is built from the new tree: it must hold the same files as before and name no local account or folder.
- A user installs the new release over an installed old one: the update succeeds and old extension files are gone.
- A developer runs `install.ps1` or `install.sh` from `packaging/` in the source tree: it builds and installs.
- A release folder extracted inside the repository: it is treated as a release, not as the source tree.
- Ignored local outputs (`site/downloads/*.zip`) are not left behind or committed.

---

### Task 1: Tools, end-to-end checks, docs

**Files:**
- Move: `test-chromium.mjs` → `tools/lib/`; `site-release.mjs` → `tools/release/`; `verify-site.mjs` → `tools/verify/`; `preview-*.mjs` → `tools/preview/`; `bench.mjs` → `tools/bench/`
- Move: `verify-{chat,e2e,linux,product}.mjs` → `tests/e2e/`; `tests/fixtures/` → `tests/e2e/fixtures/`
- Move: `docs/superpowers/{specs,plans}` → `docs/{specs,plans}`
- Modify: `.github/workflows/ci.yml`, `.gitignore` comment

- [ ] **Step 1:** Move the files. Each script resolves the repository root two folders up (`new URL('../../', import.meta.url)`); imports of the Chromium helper use `tools/lib/test-chromium.mjs`.
- [ ] **Step 2:** Update usage comments, error messages naming scripts, CI commands.
- [ ] **Step 3:** Run `node tools/preview/preview-popup.mjs`, `node tools/preview/preview-panel.mjs`, `node tools/verify/verify-site.mjs`, `node tests/e2e/verify-e2e.mjs`. Expected: same result as the baseline.
- [ ] **Step 4:** Commit `refactor: group developer tools, end-to-end checks and docs`.

### Task 2: Cargo workspace

**Files:**
- Move: `src/lib.rs` → `crates/kernel/src/`; `tests/lifecycle.rs` → `crates/kernel/tests/`; `examples/` → `crates/kernel/examples/`
- Move: `src/{agents.rs→agents/mod.rs, acp, cursor→agents/}`, `src/{bridge.rs→bridge/mod.rs, wire, auth→bridge/}`, `src/{chat.rs→chat/mod.rs, library, probe→chat/}`, `src/tools.rs→mcp/tools.rs`, `src/{main.rs,workspace/}` under `apps/host/src/`; remaining `tests/*.rs` → `apps/host/tests/`
- Create: `crates/kernel/Cargo.toml`, `apps/host/Cargo.toml`, `apps/host/src/mcp/mod.rs`
- Modify: root `Cargo.toml`, `Cargo.lock`

**Interfaces:**
- Produces: library `ewer_kernel` with `Component`, `Context`, `Kernel`, `Scope`, `Service`; binary `ewer-browser` still at `target/<triple>/<profile>/`.

- [ ] **Step 1:** Root manifest: `[workspace] members = ["apps/host", "crates/kernel"]`, `resolver = "2"`, `[workspace.package] version, edition, publish`, `[profile.release] strip = true`. Members inherit them; host takes today's dependencies plus `ewer-kernel = { path = "../../crates/kernel" }`.
- [ ] **Step 2:** Replace module paths: `crate::agents::{acp, cursor}`, `crate::bridge::{wire, auth}`, `crate::chat::{library, probe}`, `crate::mcp::tools`; `ewer_browser::` library imports become `ewer_kernel::`.
- [ ] **Step 3:** Run `cargo +stable-x86_64-pc-windows-gnu test --offline --no-fail-fast --target x86_64-pc-windows-gnu`. Expected: same test count and result as the baseline. `git diff Cargo.lock` adds only `ewer-kernel`.
- [ ] **Step 4:** Commit `refactor: split the Rust code into a host app and a kernel crate`.

### Task 3: Extension and site

**Files:**
- Move: `extension/{worker,chat,actions,cursor}.js` → `apps/extension/src/background/`; `panel.*`, `sheets.js`, `markdown.js` → `.../panel/`; `popup.*` → `.../popup/`; `theme.css`, `fonts/` → `.../shared/`; `manifest.json` → `apps/extension/src/`
- Move: `tests/*.mjs` → `apps/extension/tests/`; `site/` → `apps/site/` with its ignored files
- Modify: manifest paths, HTML stylesheet links, `getURL` calls, every script and test that names these files, `ci.yml`, `.gitignore`

- [ ] **Step 1:** Manifest: `popup/popup.html`, `background/worker.js`, `panel/panel.html`. `chat.js` accepts `getURL('panel/panel.html')`, `worker.js` accepts `getURL('popup/popup.html')`. Tests mock the same URLs.
- [ ] **Step 2:** Update paths in scripts, tests and CI. Installers still read `extension/` until Task 4.
- [ ] **Step 3:** Run the worker tests, browser test, both previews, `verify-site`, `verify-e2e`. Expected: baseline results.
- [ ] **Step 4:** Commit `refactor: move the extension and product page into apps`.

### Task 4: Packaging

**Files:**
- Move: `{deployment,install,uninstall,package}.ps1`, `mcp-config.example.json`, `tests/installer.test.ps1` → `packaging/windows/` (test in `tests/`); the `.sh` set likewise → `packaging/linux/`
- Modify: those scripts, `tests/e2e/verify-linux.mjs`, `ci.yml`

**Interfaces:**
- Produces: `Get-Layout($ScriptDirectory)` → `@{IsSource; Root; Readme; Extension}`; `Copy-Payload($Scripts, $Layout, $Destination, $Binary)`; bash `find_layout <script dir>` setting `in_source`, `root_dir`, `readme`, `extension_dir`.

- [ ] **Step 1:** Source tree means: no program beside the script, and `../../Cargo.toml` and `../../apps/extension/src/manifest.json` exist.
- [ ] **Step 2:** Package scripts build from the root, remap the root (not the script folder) to `ewer-browser`, and write to `target/dist`.
- [ ] **Step 3:** Installer tests build the release folder from the new paths. Add the case "source install without Rust" with a real source layout, and "release folder without the program" expects `Extract the complete release`.
- [ ] **Step 4:** Run the Windows installer test, package, `node tools/release/site-release.mjs --scan <zip>`, compare the payload file list with the baseline, update an old installation with the new one under a temporary profile. `bash -n` every shell script.
- [ ] **Step 5:** Commit `refactor: group the installers and packaging by system`.

### Task 5: Commands and documentation

**Files:**
- Create: `package.json`, `docs/architecture.md`, `docs/development.md`, `docs/adr/0001-monorepo-layout.md`
- Modify: `README.md` (move test, build and release sections to `docs/development.md`)

- [ ] **Step 1:** `package.json`, private, no dependencies, no `type`: `test`, `test:rust`, `test:extension`, `test:browser`, `preview`, `verify:*`, `bench`, `site:release`, `site:preview`, `package:windows`, `package:linux`.
- [ ] **Step 2:** Write the docs; keep the README install steps word for word.
- [ ] **Step 3:** Run every check again through the new commands; search for stale old paths. Expected: none outside `docs/plans` and `docs/specs`.
- [ ] **Step 4:** Commit `docs: describe the layout and add one entry point for commands`.
