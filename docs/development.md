# Development

Run commands from the repository root. [Architecture](architecture.md) describes the folders.

## Requirements

- Rust, stable. On Windows use the `stable-x86_64-pc-windows-gnu` toolchain. If it is not your
  default, set `$env:RUSTUP_TOOLCHAIN = 'stable-x86_64-pc-windows-gnu'` first.
- Node 24, for tests and scripts. There is nothing to `npm install`.
- Chromium from `npx playwright@1.64.0 install chromium`, or `EWER_BROWSER_TEST_CHROMIUM`.

To try the extension from source, load `apps/extension/src` with **Load unpacked**. To install
the host from source, run `packaging\windows\install.ps1` or `bash packaging/linux/install.sh`.

## Commands

| Command | What it does |
| --- | --- |
| `npm test` | Rust, worker and browser tests |
| `npm run preview` | Renders the popup and panel with fixture data and saves screenshots |
| `npm run verify:e2e` | Windows: host, extension and fake agents together |
| `npm run verify:linux` | Linux: installed product with a stand-in Cursor CLI |
| `npm run package:windows`, `npm run package:linux` | Builds the release archive |
| `npm run site:release` | Copies the newest archives into the product page |
| `npm run verify:site`, `npm run site:preview` | Checks or previews the product page |
| `npm run bench` | Time and token count of each step on Wikipedia, GitHub and docs.rs, with the installed host |

`npm run verify:site` expects `apps/site/release.json` to match the extension version, so run
`npm run site:release` first after a version change. It needs both archives.

## Checks

- `node --test apps/extension/tests/workspace-worker.test.mjs` tests worker coordination.
- `node --test apps/extension/tests/library-worker.test.mjs` tests chat history, MCP consent and skill commands.
- `node --test apps/extension/tests/cursor-worker.test.mjs` tests the panel's side of a Cursor chat.
- `node --test apps/extension/tests/markdown.test.mjs` tests how replies are formatted.
- `npm run preview` renders the popup and panel in headless Chromium with fixture data, checks layout and behavior, and saves screenshots to `target/verification`.
- `npm run test:browser` runs the extension in headless Chromium against local pages.
- `npm run verify:linux` (Linux) installs into a temporary home and runs headless Chromium, the installed extension and host, and a fake Cursor CLI that uses the browser tools.
- `npm run verify:e2e` (Windows) runs headless Chromium, a copy of the extension, the built host and fake Claude and Codex CLIs together. It registers a temporary native host name under `HKCU\Software\Chromium` and removes it afterwards.
- `node tests/e2e/verify-chat.mjs --workspace-ui` tests the panel in Chromium with fixture data. Set `EWER_BROWSER_TEST_EXTENSION` to the `apps/extension/src` folder first.
- `npm run verify:chat` runs the browser flow against the installed host and calls Claude and Codex. Set `EWER_BROWSER_TEST_CODEX_MODEL` to choose the Codex model.

## Windows acceptance tests

Install the native host and the extension from the same version. Run `codex login status` and check that Codex has a model list. Open a test copy of a `storefront` project, start its dev server, then open `http://localhost:3000/login` in Chrome.

| Scenario | Expected result |
| --- | --- |
| Select `storefront`, ask the agent to fix the sign-in button, run tests and check the tab | Files change in the workspace. The panel lists test results and MCP actions in order. The next turn continues the same session. |
| Open two panels in two windows, select two tabs with the same URL, then send from both at once | Both panels show the same chat and progress, each with its own target preview. Only one turn starts, and it keeps the sending window's tab even if you switch tabs. |
| Add a folder, cancel the picker, reselect through a junction, add two folders with the same name, then remove one | Only one picker opens. Aliases of one folder share an entry, and same-named projects stay separate. Canceling the confirmation keeps the newly added entry. |
| Rename a folder, replace a folder at the same path, disconnect an SMB share, or deny directory listing with an ACL | The panel shows the reason, keeps the saved entry and blocks sending for that workspace. Selecting a valid folder again restores the chat. |
| Run the `.exe` and `.cmd` launchers with paths that contain Unicode and spaces, and with UNC paths. Stop a command that has child processes | Commands and test files stay in the correct workspace. **Stop** ends the process tree, and you can send a new turn. |
| Use a profile with no workspace, and use an old host | Claude and Codex browser chat still works. The old host asks for an update before it allows workspaces. The panel shows an error if Codex is missing, not ready or incompatible. |

## Build and package

On Linux, `npm run package:linux` builds the release and writes the `.tar.gz` and its SHA-256 file to `target/dist`. `cargo test --locked` runs the Rust tests, and `packaging/linux/tests/installer.test.sh` runs the installer under temporary home folders. Several older host tests in `apps/host/tests/chat.rs` and `apps/host/tests/reliability.rs` run only on Windows.

On Windows, run `npm run package:windows` to build the Rust release with the GNU Windows x64 toolchain. It writes the ZIP and its SHA-256 file to `target\dist`. Run `cargo +stable-x86_64-pc-windows-gnu test --locked --target x86_64-pc-windows-gnu` to run the Rust tests. `packaging\windows\tests\installer.test.ps1` runs the installer and uninstaller under a temporary profile. It writes the native host registry key, so run it only on an account without Ewer Browser installed.

After you install a fresh build, run `npm run verify:product` from the repository. The check uses a temporary Chromium profile, GitHub and docs.rs. Set `EWER_BROWSER_TEST_CHROMIUM` if Chromium is not in the default Playwright location. Add `-- --haiku` to also run the Claude CLI. Only the scripts and tests need Node. See Chrome's documentation on [Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) and [the debugger permission](https://developer.chrome.com/docs/extensions/reference/api/debugger).

## Release through GitHub

`.github/workflows/ci.yml` tests and packages both systems on every push to `main` and every pull request. A tag `v<version>` that matches `apps/extension/src/manifest.json` also creates a GitHub release with both archives and deploys the product page in `apps/site/` to Vercel production.

Before the first release, create the Vercel project and add three repository secrets under **Settings** > **Secrets and variables** > **Actions**:

| Secret | Value |
| --- | --- |
| `VERCEL_TOKEN` | A token from your Vercel account settings |
| `VERCEL_ORG_ID` | `orgId` from `apps/site/.vercel/project.json` after `npx vercel link` in `apps/site/` |
| `VERCEL_PROJECT_ID` | `projectId` from the same file |

Leave the Vercel project without a Git connection, so that only the workflow deploys it: the downloads are not in the repository. To release, set the new version in the root `Cargo.toml` and `apps/extension/src/manifest.json`, run `cargo build` to update `Cargo.lock`, commit, then push the tag:

```sh
git tag v0.3.0
git push origin v0.3.0
```
