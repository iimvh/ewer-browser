# Rust desktop app (branch `master`)

`main` is archived: it keeps the Chrome extension release (v0.3.1) and receives no new work.
`master` replaces the extension with one Rust desktop program. No JavaScript ships to users.

## Why

The extension is about 3,500 lines of readable JavaScript in every release archive. A release
of one signed Rust binary exposes machine code only. See the discussion of protection levels:
anything on a user's machine can be reverse engineered, so this raises the cost, and the
license and download control do the rest.

## Decisions (the author's calls, open to correction)

- **Browser control moves from `chrome.debugger` to the Chrome DevTools Protocol over a
  WebSocket,** spoken by Rust. The app starts Chrome with `--remote-debugging-port` and its own
  profile folder. Chrome 136 and later refuse that flag on the default profile, so the app
  profile is separate from the user's daily one. This is the cost of removing the extension.
- **The side panel becomes a native window** (egui, via `eframe`). The same chat features, in
  Rust. No web view, so no HTML or JS in the product.
- **Agents are unchanged.** `ewer-browser mcp` stays the stdio client that agent CLIs launch.
  The agent adapters, chat library and workspace code in `apps/host` are reused.
- **Dependencies stay few and pinned,** as in `apps/host/Cargo.toml`. Synchronous
  `tungstenite` for WebSocket, no async runtime.

## Milestones

Each ends with a build, tests and a commit.

1. **CDP engine** (`crates/cdp`). Launch Chrome, discover targets, send commands, receive
   events, per-tab sessions, command deadlines. Tested against a real Chrome.
2. **Browser tools in Rust.** Port `actions.js`, `collect.js` and `cursor.js` to Rust: the 14
   tools in `apps/host/src/mcp/tools.rs`. Same results and error messages. Tested by the
   existing `tests/e2e` expectations.
3. **Host rewired.** The MCP bridge calls the engine directly. `bridge/` (Native Messaging) is
   removed. Tab groups become a tracked set of targets per chat.
4. **Desktop window.** Chat panel, agent and model choice, workspace picker, Stop and New
   chat, Markdown rendering. Replaces `apps/extension/src/panel`, `popup` and `chat.js`.
5. **Packaging.** Windows installer and Linux archive without `extension/`. Authenticode and
   checksum signing, build provenance in CI, release profile with `lto`.
6. **Protection and release.** License file, download gate on the site, `release.json` fixed.
7. **Remove the extension from `master`** and update README and `docs/architecture.md`.

## Progress

- 1 CDP engine: done (`crates/cdp`).
- 2 Browser tools: done except `collect`, which is a spike and stays out until it is wanted.
- 3 Host rewired: done. `ewer-browser` opens the window, `ewer-browser mcp` is the agents' client,
  `ewer-browser ui` is the same backend over stdio for tests.
- 4 Window: done. Chat, steps, questions, folders, agent settings, history, the `/` menu, the Skills
  and MCP servers pages (switches kept per agent and folder, checked four at a time), and the
  window icon (drawn in code). The icon of the `.exe` file itself comes with packaging (5).
  Debug builds read `EWER_BROWSER_PREVIEW=slash|skills|mcp` to open on a screen for screenshots.
- 5 Packaging: done except what needs the author's accounts. MSVC release with the C runtime built in
  and `lto` (9.5 MB, no `vcruntime` DLL). The `.exe` has its icon and version details (`build.rs`,
  `packaging/windows/ewer.ico`, redrawn by `EWER_WRITE_ICON=1 cargo test icon`) and is a window
  program, so no console opens; `mcp`, `ui` and `--version` still work over pipes and from a terminal.
  `ewer-browser install` and `uninstall [--purge]` replace the old installer scripts: they copy the
  program to the user's folders, add the Start menu entry and the Installed apps line (Windows) or a
  desktop entry and icon (Linux), and write `mcp-config.json`. `packaging/windows/package.ps1` and
  `packaging/linux/package.sh` make the archives with checksums; the Windows script signs with
  `EWER_SIGN_PFX` or `EWER_SIGN_THUMBPRINT` (the signing step ran against a throwaway certificate).
  `.github/workflows/ci.yml` tests and packages both systems, attests provenance on tags and drafts a
  release. Still needs the author: a code signing certificate (repository secrets
  `WINDOWS_CERTIFICATE_BASE64` and `WINDOWS_CERTIFICATE_PASSWORD`), and a first CI run on Linux, which
  only compiles on this machine.
- 6 to 7: not started.

## Risks to watch

- Chrome's remote debugging port is reachable by any local process. The app binds it to
  loopback and uses `--remote-debugging-pipe` where it can, which avoids a port.
- Features that depended on the user's real profile (existing logins) now need a login inside
  the app profile once.
