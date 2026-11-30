# Ewer Browser for Windows

Ewer Browser lets MCP agents operate Chrome in a profile you choose. Each agent gets its own tab group. You watch the agent work in the page. A cursor glides to the target element, a frame outlines it, and a tag names the action, for example `Bấm “Issues”` ("Click Issues"). Typed text appears character by character, and a teal border surrounds the page while the agent controls it. Ewer Browser brings the agent's tab to the front unless you are on one of your own tabs. The tab group shows ▶ while the agent is running, and the extension popup shows the current action. You can disconnect all agents from the extension icon.

The extension interface is in Vietnamese. This guide quotes each label as it appears and adds the English meaning.

## Requirements

- Windows 10 or 11, x64.
- Google Chrome 125 or later.
- An agent: any MCP client that supports stdio. The side panel chat needs the Claude Code CLI or the Codex CLI, signed in.

The release ZIP needs no Rust and no Node.

## Install on Windows x64

1. Extract the whole release into a folder.
2. In that folder, run `powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1`. The `ExecutionPolicy` parameter applies to this run only. The installer installs for the current Windows account.
3. Open `chrome://extensions` in the profile you want to use. Turn on **Developer mode**, choose **Load unpacked**, and select the folder `%LOCALAPPDATA%\EwerBrowser\app\extension`.
4. Open the **Ewer Browser** extension and click **Kết nối profile này** (connect this profile). Agents can open tabs once it shows **Đã kết nối** (connected). Chrome may show a debugger banner while an agent reads or operates a tab.
5. In an agent that supports MCP over stdio, use the configuration in `%LOCALAPPDATA%\EwerBrowser\mcp-config.json`. It points to `ewer-browser.exe mcp`. Several clients can run at the same time.

To try it with Claude Code from PowerShell after you connect a profile:

```powershell
claude -p --model haiku --effort low --strict-mcp-config --mcp-config "$env:LOCALAPPDATA\EwerBrowser\mcp-config.json" "Use ewer-browser to open https://github.com/cordiverse/cordis, read the page title, then close that tab."
```

## Upgrade from Browser Kernel

This project was named Browser Kernel. The new installer uses a different install folder and native host name, so it does not replace an old installation.

1. Disconnect the old extension and exit running MCP clients.
2. In `%LOCALAPPDATA%\BrowserKernel`, delete the `chat` folder and any folder whose name starts with `.previous-`, `.stage-` or `.uninstall-`. The old uninstaller stops when it finds them.
3. From a folder outside the installation, run `powershell -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\BrowserKernel\app\uninstall.ps1"`.
4. Remove **Browser Kernel** in `chrome://extensions`. Also disable the trial extension **Browser Kernel tab groups** if you have it.
5. Install Ewer Browser with the steps above and update your MCP client configuration to the `ewer-browser` server.

## Chat in Chrome

Click the Ewer Browser icon and choose **Mở chat với agent** (open agent chat) to open the side panel. Type a request, for example "Open github.com/trending and summarize the first 5 repositories". The reply streams in. Each agent action is one row in the panel, and you click a row to see its result. The action happens in a tab in the agent's group. **Dừng** (stop) ends the running turn and **Mới** (new) starts a new conversation. Follow-up questions continue the same conversation, and closing the panel keeps its content.

Each time you send a message, Ewer Browser shares the tab you are viewing in that window with the chat. The agent can then act on the page you have open, for example "find tokio on this page". Your tab stays outside the agent's group. Tabs the agent opens go into a single **Chat** group. Tabs, tab handles and element handles stay valid across turns of the same chat. **Mới** releases the tabs from the agent and removes the group. The tabs stay open.

The panel uses the Claude Code CLI (`claude`) or the Codex CLI (`codex`). The CLI must be signed in and on `PATH`. You choose the agent, model and Thinking level in the panel. The Codex model list comes from `~/.codex/models_cache.json`, or from `CODEX_HOME` if you set it. The **Mặc định** (default) Thinking option uses the CLI's own level.

Type `/` at the start of the chat box to see the selected agent's commands. Pick one with the Up, Down and Enter keys, or click it. Both agents have `/model`. Codex has `/status` and `/new`. Claude has `/effort`, `/clear` and `/compact`. `/compact` acts on the current Claude session. `/new` and `/clear` start a new chat in the same workspace.

Without a selected workspace, the host runs the CLI in `%LOCALAPPDATA%\EwerBrowser\chat` with the Ewer Browser tools. This mode turns off the shell and gives Codex read permissions. In both modes, Codex gets an explicit MCP configuration and `--ignore-user-config`. **Dừng** ends the turn's process tree, including a CLI started through an npm `.cmd` launcher.

### Code in a workspace

On Windows, click **Thêm thư mục** (add folder) to pick a project, then choose **Codex** or **Claude Code** in the **Agent** field. Both can read and edit files, run commands and operate Chrome tabs. The panel shows **Toàn quyền CLI · Không hỏi duyệt** (full CLI access, no approval prompts).

The CLI runs in the validated folder with the permissions of the Windows account that runs the host. Those permissions may allow reads and writes outside the workspace. The MCP configuration stays in the Ewer Browser folder. The host allows coding only on a filesystem that provides a stable folder identifier.

For a UNC network path, use the `claude.exe` launcher. If Claude Code runs through `claude.cmd`, select the workspace through a mapped network drive.

The panel stores the folder list and one chat per Chrome profile. You can switch agents between turns. The panel keeps the workspace and visible history, and the new agent starts its own CLI session. If you switch workspaces after sending messages, choose **Mở chat mới** (open new chat) to start a chat in the new folder.

- **Chọn lại thư mục** (select folder again) restores a project path.
- **Bỏ khỏi danh sách** (remove from list) removes only the saved entry.
- **Tab đích** (target tab) shows the open tab in the sending window. The turn keeps that tab.

Open a step in the log to see file edits, commands, output, exit codes and browser results.

### Windows acceptance tests

Install the native host and the extension from the same version. Run `codex login status` and check that Codex has a model list. Open a test copy of a `storefront` project, start its dev server, then open `http://localhost:3000/login` in Chrome.

| Scenario | Expected result |
| --- | --- |
| Select `storefront`, ask the agent to fix the sign-in button, run tests and check the tab | Files change in the workspace. The panel lists test results and MCP actions in order. The next turn continues the same session. |
| Open two panels in two windows, select two tabs with the same URL, then send from both at once | Both panels show the same chat and progress, each with its own target preview. Only one turn starts, and it keeps the sending window's tab even if you switch tabs. |
| Add a folder, cancel the picker, reselect through a junction, add two folders with the same name, then remove one | Only one picker opens. Aliases of one folder share an entry, and same-named projects stay separate. Canceling the confirmation keeps the newly added entry. |
| Rename a folder, replace a folder at the same path, disconnect an SMB share, or deny directory listing with an ACL | The panel shows the reason, keeps the saved entry and blocks sending for that workspace. Selecting a valid folder again restores the chat. |
| Run the `.exe` and `.cmd` launchers with paths that contain Unicode and spaces, and with UNC paths. Stop a command that has child processes | Commands and test files stay in the correct workspace. **Dừng** ends the process tree, and you can send a new turn. |
| Use a profile with no workspace, and use an old host | Claude and Codex browser chat still works. The old host asks for an update before it allows workspaces. The panel shows an error if Codex is missing, not ready or incompatible. |

Run these checks from the repository:

- `node --test tests/workspace-worker.test.mjs` tests worker coordination.
- `node --test tests/browser.test.mjs` runs the extension in headless Chromium against local pages.
- `node verify-chat.mjs --workspace-ui` tests the panel in Chromium with fixture data. Set `EWER_BROWSER_TEST_EXTENSION` to the `extension` folder first.
- `node verify-chat.mjs` runs the browser flow against the installed host and calls Claude and Codex. Set `EWER_BROWSER_TEST_CODEX_MODEL` to choose the Codex model.

## Manage sessions

Click **Ngắt kết nối** (disconnect) to stop control and release the debugger. The tabs stay open. Click **Kết nối profile này** to allow a new session. If you close Chrome while connected, the extension tries to reconnect when the profile starts. On the default port 47831, one profile per Windows account can be connected at a time. Disconnect the old profile before you switch.

Each MCP connection gets its own group with a tab count in the label. When the client exits, the group is labeled **Finished**. A tab handle is valid only in the connection that created it. To run several actions in a row, keep the agent's MCP process running. Dragging a tab out of the group revokes the agent's control of that tab.

## MCP tools

| Tool | Parameters | Result |
|---|---|---|
| `open_tab` | `url` | Tab handle, group name and a snapshot of the loaded page |
| `list_tabs` | None | Handles, URLs and titles of the current connection's tabs |
| `snapshot` | `tab`, optional `find` | Page outline. With `find`, only the matching lines and their context |
| `click`, `hover` | `tab, uid` | Clicks or hovers the element, then reports what changed |
| `fill` | `tab, uid, value`, optional `submit` | Replaces the field content. `submit: true` presses Enter afterwards |
| `select_option` | `tab, uid, value` | Picks a `<select>` option by label or value |
| `press_key` | `tab, key` | Sends a key or key combination, for example `Enter` or `Control+a` |
| `scroll` | `tab`, `pixels` or `uid` | Scrolls by a signed pixel count or to an element, then returns a snapshot of the new area |
| `navigate` | `tab, url` | Opens an HTTP or HTTPS URL, or goes `back` or `forward`, then returns a snapshot |
| `upload_file` | `tab, uid, path` | Attaches a local file through a file input or the button that opens one, then reports what changed |
| `screenshot` | `tab` | JPEG image of the visible area |
| `close_tab` | `tab` | Closes the agent's tab |

`upload_file` is off by default. To turn it on, set `EWER_BROWSER_UPLOAD_ROOTS` in the MCP server's environment to the folders agents may upload from. Separate several folders with `;`. For example, in your MCP client configuration:

```json
"env": { "EWER_BROWSER_UPLOAD_ROOTS": "C:\\Users\\you\\uploads" }
```

A snapshot is an outline in document order, indented by structure. An actionable element starts its line with a handle, for example `[e42] button "Save"`. A link inside a paragraph stays inline as `[Mozilla](e16)`. Handles stay valid until the page navigates, so an agent can reuse them without taking another snapshot.

After each action, the tool waits for the page to settle: navigation finishes, new fetch and XHR requests stop, and the DOM stops changing. It returns the full outline if the URL changed, and only the changed lines otherwise. The agent reads this result and does not need a separate `snapshot` call. Ewer Browser trims a large page around the viewport to about 20,000 characters, roughly 5,500 tokens. Outside the viewport, it keeps actionable elements first. Use `find` or `scroll` to see the rest.

When an agent's action opens a page dialog, Ewer Browser closes an `alert` and answers Cancel to a `confirm`, a `prompt` or a leave-page warning, then tells the agent. Only you can press OK: repeat that step yourself in the tab. A dialog that appears between actions stays open for you. `close_tab` discards unsaved input in a tab the agent opened. It keeps your own shared tab open if the page warns about unsaved changes.

A page with tens of thousands of elements can take more than 30 seconds to read. The tool then says the page is too large. `screenshot` still works on that tab.

A tab that a page opens with `target=_blank` joins the agent's group, and the action result includes its new handle. This version cannot act on elements in cross-origin iframes, in the Chrome interface, or outside the accessibility tree.

Run `node bench.mjs` after installing to measure performance. It prints the time and token count of each step on Wikipedia, GitHub and docs.rs.

## Permissions and data

Chrome starts the Rust program through Native Messaging. The extension uses `chrome.debugger` on tabs the agent opens or receives from a chat. The installer registers a native host in `HKCU` for the one extension ID. The host authenticates localhost clients with a key owned by the Windows user. Programs that run under the same account and have that user's permissions can read the key. Connect only agents you trust to a profile with signed-in accounts. The MCP client decides which content it sends to the model.

You do not need to turn on remote debugging in `chrome://inspect`. The **Cancel** button on Chrome's debugger banner stops control. The ZIP release is unsigned and uses an unpacked extension.

## Update and uninstall

To update, disconnect and exit your MCP clients. Extract the new release, run this command in its folder, then click **Reload** on the extension in Chrome. The installer keeps the key.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

To uninstall, disconnect and exit your MCP clients. Run this command in the extracted folder, then remove the extension in Chrome.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1
```

The uninstaller also deletes the `chat` folder and folders left by unfinished updates. It stops when the install folder contains any other file or folder it does not manage. Move those first.

## Build and verify from source

Run `powershell -NoProfile -ExecutionPolicy Bypass -File .\package.ps1` to build the Rust release with the GNU Windows x64 toolchain. It writes the ZIP and its SHA-256 file to `target\dist`. Run `cargo +stable-x86_64-pc-windows-gnu test --locked` to run the Rust tests. `tests\installer.test.ps1` runs the installer and uninstaller under a temporary profile. It writes the native host registry key, so run it only on an account without Ewer Browser installed. The component and service lifecycle in the Rust library follows ideas from [Cordis](https://github.com/cordiverse/cordis).

After you install a fresh build, run `node verify-product.mjs` from the repository. The check uses a temporary Chromium profile, GitHub and docs.rs. Set `EWER_BROWSER_TEST_CHROMIUM` if Chromium is not in the default Playwright location. Add `--haiku` to also run the Claude CLI. Only these `.mjs` scripts and tests need Node. See Chrome's documentation on [Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) and [the debugger permission](https://developer.chrome.com/docs/extensions/reference/api/debugger).
