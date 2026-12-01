# Ewer Browser

Ewer Browser lets MCP agents operate Chrome in a profile you choose. Each agent gets its own tab group. You watch the agent work in the page. A cursor glides to the target element, a frame outlines it, and a tag names the action, for example `Click “Issues”`. Typed text appears character by character, and a black and white border surrounds the page while the agent controls it. Ewer Browser brings the agent's tab to the front unless you are on one of your own tabs. The tab group shows ▶ while the agent is running, and the extension popup shows the current action. You can disconnect all agents from the extension icon.

## Requirements

- Windows 10 or 11, or a Linux desktop with glibc 2.35 or later, x64.
- Google Chrome 125 or later. On Linux, Chromium also works.
- An agent: any MCP client that supports stdio. The side panel chat needs the Claude Code CLI or the Codex CLI, signed in. [Cursor CLI](#cursor-cli) works in a workspace.

The releases need no Rust and no Node.

## Install on Windows x64

1. Extract the whole release into a folder.
2. In that folder, run `powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1`. The `ExecutionPolicy` parameter applies to this run only. The installer installs for the current Windows account.
3. Open `chrome://extensions` in the profile you want to use. Turn on **Developer mode**, choose **Load unpacked**, and select the folder `%LOCALAPPDATA%\EwerBrowser\app\extension`.
4. Open the **Ewer Browser** extension and click **Connect this profile**. Agents can open tabs once it shows **Connected**. Chrome may show a debugger banner while an agent reads or operates a tab.
5. In an agent that supports MCP over stdio, use the configuration in `%LOCALAPPDATA%\EwerBrowser\mcp-config.json`. It points to `ewer-browser.exe mcp`. Several clients can run at the same time.

To try it with Claude Code from PowerShell after you connect a profile:

```powershell
claude -p --model haiku --effort low --strict-mcp-config --mcp-config "$env:LOCALAPPDATA\EwerBrowser\mcp-config.json" "Use ewer-browser to open https://github.com/cordiverse/cordis, read the page title, then close that tab."
```

## Install on Linux x64

1. Extract the whole release into a folder, for example with `tar -xzf ewer-browser-linux-x64.tar.gz`.
2. In that folder, run `bash install.sh`. The installer installs for your user and registers with Chrome and Chromium.
3. Open `chrome://extensions` in the profile you want to use. Turn on **Developer mode**, choose **Load unpacked**, and select the folder `~/.local/share/ewer-browser/app/extension`.
4. Open the **Ewer Browser** extension and click **Connect this profile**. Agents can open tabs once it shows **Connected**.
5. In an agent that supports MCP over stdio, use the configuration in `~/.local/share/ewer-browser/mcp-config.json`.

`XDG_DATA_HOME` moves the `ewer-browser` folder. Chrome started from the desktop does not read your shell profile, so the installer records the `PATH` of the shell you run it from. Run `bash install.sh` again after you move an agent CLI or change your Node version.

The installer registers with the standard Chrome and Chromium profile folders. Snap and Flatpak browsers, other Chromium-based browsers and browsers started with `--user-data-dir` look elsewhere for native hosts. To use one, copy `NativeMessagingHosts/dev.hackid.ewer_browser.json` into the folder it reads.

## Upgrade from Browser Kernel

This project was named Browser Kernel. The new installer uses a different install folder and native host name, so it does not replace an old installation.

1. Disconnect the old extension and exit running MCP clients.
2. In `%LOCALAPPDATA%\BrowserKernel`, delete the `chat` folder and any folder whose name starts with `.previous-`, `.stage-` or `.uninstall-`. The old uninstaller stops when it finds them.
3. From a folder outside the installation, run `powershell -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\BrowserKernel\app\uninstall.ps1"`.
4. Remove **Browser Kernel** in `chrome://extensions`. Also disable the trial extension **Browser Kernel tab groups** if you have it.
5. Install Ewer Browser with the steps above and update your MCP client configuration to the `ewer-browser` server.

## Chat in Chrome

Click the Ewer Browser icon and choose **Open agent chat** to open the side panel. Type a request, for example "Open github.com/trending and summarize the first 5 repositories". The reply streams in, formatted from Markdown: headings, lists, tables, quotes, code and links. Images show as links and HTML shows as text. The panel groups consecutive agent actions. Expand a group, then click a row to see its result. Browser actions happen in the tab you share or in a tab in the agent's group. **Stop** ends the running turn and **New chat** starts a new conversation. Follow-up questions continue the same conversation, and closing the panel keeps its content.

Each time you send a message, Ewer Browser shares the tab you are viewing in that window with the chat. The agent can then act on the page you have open, for example "find tokio on this page". Your tab stays outside the agent's group. Tabs the agent opens go into a single **Chat** group. Tabs, tab handles and element handles stay valid across turns of the same chat. **New chat** releases the tabs from the agent and removes the group. The tabs stay open.

The panel uses the Claude Code CLI (`claude`), the Codex CLI (`codex`) or, in a workspace, the [Cursor CLI](#cursor-cli) (`cursor-agent`). The CLI must be signed in and on `PATH`. You choose the agent, model and Thinking level in the panel. The Codex model list comes from `~/.codex/models_cache.json`, or from `CODEX_HOME` if you set it. The **Default** Thinking option uses the CLI's own level.

Type `/` at the start of the chat box to see the selected agent's commands, followed by your [local skills](#local-skills). Pick one with the Up, Down and Enter keys, or click it. Claude and Codex have `/model`. Codex has `/status` and `/new`. Claude has `/effort`, `/clear` and `/compact`. `/compact` acts on the current Claude session. `/new` and `/clear` start a new chat in the same workspace.

Without a selected workspace, the host runs Claude Code or Codex in `%LOCALAPPDATA%\EwerBrowser\chat` (`~/.local/share/ewer-browser/chat` on Linux) with the Ewer Browser tools and the [local MCP servers](#local-mcp-servers) you turned on. This mode turns off the shell and gives Codex read permissions. In both modes, Codex gets an explicit MCP configuration and `--ignore-user-config`. **Stop** ends the turn's process tree, including a CLI started through an npm `.cmd` launcher.

### Questions

In a panel chat, the agent has one more tool, `ask_user`. When a choice is yours, the agent calls it and the panel shows the question with its options: pick one or several and choose **Send answer**, or **Skip**. The turn waits up to 30 minutes. Whether an agent asks is the model's decision; you can tell it to. Other MCP clients are not offered the tool.

### Code in a workspace

Click **Add folder** to pick a project, then choose **Codex**, **Claude Code** or **Cursor** in the agent menu. Each can read and edit files, run commands and operate Chrome tabs. The panel shows **Full CLI access · No approval prompts**.

On Linux, **Add folder** opens `zenity`, `kdialog` or `yad`, whichever is installed. You can also open the folder menu and type a path, such as `~/work/project`.

The CLI runs in the validated folder with the permissions of the account that runs the host. Those permissions may allow reads and writes outside the workspace. The MCP configuration stays in the Ewer Browser folder. The host allows coding only on a filesystem that provides a stable folder identifier.

On Windows, a UNC network path needs a CLI with an `.exe` launcher, except for Codex. If Claude Code or Cursor runs through a `.cmd` file, select the workspace through a mapped network drive.

The panel stores the folder list, the current chat and the chat history per Chrome profile. You can switch agents between turns. The panel keeps the workspace and visible messages, and the new agent starts its own CLI session. If you switch workspaces after sending messages, choose **Start new chat** to start a chat in the new folder.

- **Choose folder again** restores a project path.
- **Remove from list** removes the saved entry and keeps the folder on disk. Removing the current workspace opens a browser chat.
- **Target tab** shows the open tab in the sending window. The turn keeps that tab.

Open a step in the log to see file edits, commands, output, exit codes and browser results.

### Cursor CLI

Cursor works only in a workspace: it has no option that limits it to the browser tools. It runs with `--force` and without Cursor's sandbox.

Ewer Browser keeps one Cursor process per workspace, using the Agent Client Protocol server of Cursor CLI (`cursor-agent acp`, a command its help does not list, so an update of Cursor could change it). It starts while you are still typing and closes after 10 minutes without a message, so only the first message after a pause can wait for Cursor to start. **Stop** ends the process and everything it started; the next message starts it again and reopens the conversation.

Cursor keeps its own setup. It reads your MCP servers, rules, commands, skills, plugins and permission settings. Each chat's session receives the browser tools, which work only while a turn of that chat runs. Cursor has no option for system instructions, so the first message of a chat carries them. A chat started with an earlier version of Ewer Browser begins a new Cursor conversation.

- **Models** come from Cursor, with the thinking level under **Thinking**. Other model settings, such as fast mode and context size, keep Cursor's defaults. Your choice also becomes Cursor CLI's default model. Which models you can use depends on your Cursor plan.
- **Plans and permissions.** When Cursor proposes a plan or asks for a permission, the panel shows a card. Cursor CLI 2026.11.30 did not offer its own question tool to the model in our checks; questions come through [`ask_user`](#questions).
- **MCP servers** shows the servers in `.cursor/mcp.json` of the folder and of your home, with the state Cursor reports. A switch runs `cursor-agent mcp enable` or `disable`, so it changes Cursor's setting for this folder, also in its terminal. Listing the states starts the servers that are on. Servers that come from Cursor plugins are used but not listed. A switch restarts Cursor, so it applies to your next message. Remove any server named `ewer-browser` from Cursor's configuration, or turn it off, so the agent keeps one browser session.
- **Commands and skills** from the `.cursor`, `.claude`, `.agents` and `.codex` folders appear in the `/` menu. A command must start the message; Ewer Browser fills in its `$ARGUMENTS` and sends its text. Cursor expands skills itself. A `/name` in a tab title or page address is neutralised and starts nothing.
- `/model`, `/effort`, `/new`, `/clear`, `/resume` (chat history) and `/mcp` work in the panel. Commands that only exist in Cursor's terminal, such as `/summarize` and `/plan`, are refused.

**Prompt injection risk:** every server that is on in Cursor, and Cursor's shell and file tools, can be used without approval prompts while the agent reads web pages. Use Cursor with pages you trust.

### Chat history

**New chat**, switching or removing the current workspace, and opening an older chat save the current chat if it has a message from you. **History** lists chats, searches their titles and deletes them. Opening one restores its messages, agent, model, Thinking level, CLI session and workspace. A model or level the CLI no longer offers is replaced. Tabs are released as with **New chat**. If the saved folder is unavailable, coding stays blocked until you choose it again. You cannot open or delete chats while a turn is running.

History keeps up to 50 older chats and about 4 MB in total, and drops the oldest first. Each chat keeps its last 300 messages, fewer if it alone exceeds 4 MB.

### Local MCP servers

**MCP servers** lists the servers configured on this computer for the selected agent. **Skills** lists its skills.

| Agent and scope | MCP servers | Skill folders |
| --- | --- | --- |
| Claude Code, workspace | `.mcp.json`, and this project's `mcpServers` in `~/.claude.json`, which wins for a duplicate name | `.claude\skills` |
| Claude Code, global | Top-level `mcpServers` in `~/.claude.json` | `~/.claude/skills` |
| Codex, workspace | `.codex\config.toml` | `.agents\skills`, `.codex\skills` |
| Codex, global | `~/.codex/config.toml` | `~/.codex/skills`, `~/.agents/skills` |

Workspace paths are relative to the selected folder, and `~` is your user profile or home folder. On Linux the same paths use `/`. Cursor's sources are under [Cursor CLI](#cursor-cli). `CLAUDE_CONFIG_DIR` moves Claude's `.claude.json` and global skills into that folder. `CODEX_HOME` replaces `~/.codex`.

For Claude Code and Codex, every server is off until you turn on its switch. Check **Details** first. For a stdio server it lists the command line, the names of its environment variables and the folder it starts in. For an HTTP or SSE server it lists the URL and header names. Variables that decide what code loads also show their values: `NODE_OPTIONS`, `PATH`, `PYTHONPATH` and similar, and names starting with `LD_`, `DYLD_`, `DOTNET_`, `CORECLR_`, `COR_`, `NPM_CONFIG_`, `PIP_` or `UV_`. Your consent covers one definition: if it changes, the server stays off until you turn it on again. It does not cover changes inside the program or script that the command starts.

A server cannot be turned on in these cases, and the panel shows the reason:

- A part that would be hidden as a secret contains spaces, shell or code syntax, or names a script or program.
- The command line repeats a value that is hidden elsewhere, such as an `env` secret.
- The review text is longer than 2,000 bytes.
- A Claude Code server sets `headersHelper`.
- A global server's command is a relative path, such as `.\server.exe`. Codex accepts it with an absolute `cwd`.

Claude Code starts every server in the selected folder, or in `%LOCALAPPDATA%\EwerBrowser\chat` without one, and does not use a `cwd` setting. A global server can therefore load files from the selected folder: `npx`, for example, prefers that folder's `node_modules`. Codex starts workspace servers in the folder and global servers in the chat folder, unless `cwd` says otherwise. The check uses the same folder.

Turning a server on lets Ewer Browser start a stdio server to list its tools, again when the panel reloads the list, and lets the agent use its tools from your next message **without approval prompts**. A stdio server runs with your Windows account's permissions, even in browser chat.

**Prompt injection risk:** enabled servers remain available while the agent reads web pages. Hostile text on a page can trick the agent into calling their tools, for example to read private data and send it elsewhere. Turn on only the servers you need, and turn them off afterwards.

Known limits:

- HTTP and SSE servers are not checked in advance. They show **On · checked by the agent**.
- For Claude Code, the stdio check expands `${VAR}` and `${VAR:-default}` from the host's environment, which comes from Chrome. It does not expand `EWER_BROWSER_TOKEN`. A failed check does not turn the server off.
- A message uses at most 16 servers. If you turn on the same name in both scopes, the workspace server is used.
- Codex takes servers on its command line. It skips servers that do not fit. A `codex.cmd` launcher allows about 8,000 characters for the whole command, `codex.exe` about 32,000.
- Codex does not support SSE here. It skips a server whose command, arguments or URL contain a detected secret, or that sets `PATH`, `PATHEXT`, `SYSTEMROOT`, `COMSPEC`, `HOME`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `TEMP` or `TMP`. It also skips one that sets or reads a variable starting with `CODEX_`, `OPENAI_`, `EWER_BROWSER_` or `EWER_MCP_`, or needs an environment value that conflicts with this computer's or another selected server's. The chat shows the reason.
- Secret detection is heuristic. It uses names such as `token` or `pass`, known token prefixes, `user:password` forms, URL credentials and queries, and long random-looking URL path parts. A secret in another form can appear in the panel or, with Codex, on its command line. Keep secrets in `env` or headers.
- A plain word after a secret-looking flag is hidden even if it is not a secret. In `npx --token name`, the review does not show `name`.
- Replies and tool results hide header values, and `env` values whose name or shape marks them as credentials. Other `env` values, such as `LOG_LEVEL=info`, stay readable.

The panel never receives header values or `env` values, except the loading variables listed above. For Claude, the host writes the selected definitions, secrets included, to a temporary file in its `chat` folder and deletes it after the turn, or at the next host start if the host was killed. For Codex, `env` values are set on the Codex process.

### Local skills

A skill is a folder containing `SKILL.md`, in one of the folders above. Insert it from **Skills** or the `/` menu, then send `/name` followed by your request. The agent receives the file's content and folder path. Built-in commands win over skills with the same name, and a workspace skill wins over a global one. Skills have no switch, so read a workspace skill before you use it. Browser chat has no shell for a skill's scripts.

Ewer Browser reads configuration files up to 4 MB and `SKILL.md` files up to 64 KB, and lists at most 100 servers and 200 skills. It skips a server whose name is longer than 256 bytes and reports it.

### Windows acceptance tests

Install the native host and the extension from the same version. Run `codex login status` and check that Codex has a model list. Open a test copy of a `storefront` project, start its dev server, then open `http://localhost:3000/login` in Chrome.

| Scenario | Expected result |
| --- | --- |
| Select `storefront`, ask the agent to fix the sign-in button, run tests and check the tab | Files change in the workspace. The panel lists test results and MCP actions in order. The next turn continues the same session. |
| Open two panels in two windows, select two tabs with the same URL, then send from both at once | Both panels show the same chat and progress, each with its own target preview. Only one turn starts, and it keeps the sending window's tab even if you switch tabs. |
| Add a folder, cancel the picker, reselect through a junction, add two folders with the same name, then remove one | Only one picker opens. Aliases of one folder share an entry, and same-named projects stay separate. Canceling the confirmation keeps the newly added entry. |
| Rename a folder, replace a folder at the same path, disconnect an SMB share, or deny directory listing with an ACL | The panel shows the reason, keeps the saved entry and blocks sending for that workspace. Selecting a valid folder again restores the chat. |
| Run the `.exe` and `.cmd` launchers with paths that contain Unicode and spaces, and with UNC paths. Stop a command that has child processes | Commands and test files stay in the correct workspace. **Stop** ends the process tree, and you can send a new turn. |
| Use a profile with no workspace, and use an old host | Claude and Codex browser chat still works. The old host asks for an update before it allows workspaces. The panel shows an error if Codex is missing, not ready or incompatible. |

Run these checks from the repository:

- `node --test tests/workspace-worker.test.mjs` tests worker coordination.
- `node --test tests/library-worker.test.mjs` tests chat history, MCP consent and skill commands.
- `node --test tests/cursor-worker.test.mjs` tests the panel's side of a Cursor chat.
- `node --test tests/markdown.test.mjs` tests how replies are formatted.
- `node preview-popup.mjs` and `node preview-panel.mjs` render the popup and panel in headless Chromium with fixture data, check layout and behavior, and save screenshots to `target/verification`.
- `node --test tests/browser.test.mjs` runs the extension in headless Chromium against local pages.
- `node verify-linux.mjs` (Linux, after `cargo build`) installs into a temporary home and runs headless Chromium, the installed extension and host, and a fake Cursor CLI that uses the browser tools.
- `node verify-e2e.mjs` (Windows) runs headless Chromium, a copy of the extension, the built host and fake Claude and Codex CLIs together. It registers a temporary native host name under `HKCU\Software\Chromium` and removes it afterwards.
- `node verify-chat.mjs --workspace-ui` tests the panel in Chromium with fixture data. Set `EWER_BROWSER_TEST_EXTENSION` to the `extension` folder first.
- `node verify-chat.mjs` runs the browser flow against the installed host and calls Claude and Codex. Set `EWER_BROWSER_TEST_CODEX_MODEL` to choose the Codex model.

## Manage sessions

Click **Disconnect** to stop control and release the debugger. The tabs stay open. Click **Connect this profile** to allow a new session. If you close Chrome while connected, the extension tries to reconnect when the profile starts. On the default port 47831, one profile per Windows account can be connected at a time. Disconnect the old profile before you switch.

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

Chrome starts the Rust program through Native Messaging. The extension uses `chrome.debugger` on tabs the agent opens or receives from a chat. The installer registers a native host for the one extension ID: in `HKCU` on Windows, and in the Chrome and Chromium profile folders on Linux. The host authenticates localhost clients with a key owned by your user. Programs that run under the same account and have that user's permissions can read the key. Connect only agents you trust to a profile with signed-in accounts. The MCP client decides which content it sends to the model.

You do not need to turn on remote debugging in `chrome://inspect`. The **Cancel** button on Chrome's debugger banner stops control. The ZIP release is unsigned and uses an unpacked extension.

## Update and uninstall

To update, disconnect and exit your MCP clients. Extract the new release, run this command in its folder, then click **Reload** on the extension in Chrome. The installer keeps the key.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

On Linux, run `bash install.sh` in the new folder.

To uninstall, disconnect and exit your MCP clients. Run this command in the extracted folder, then remove the extension in Chrome.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1
```

On Linux, run `bash uninstall.sh`.

The uninstaller also deletes the `chat` folder and folders left by unfinished updates. It stops when the install folder contains any other file or folder it does not manage. Move those first.

## Build and verify from source

On Linux, `./package.sh` builds the release and writes the `.tar.gz` and its SHA-256 file to `target/dist`. `cargo test --locked` runs the Rust tests, and `tests/installer.test.sh` runs the installer under temporary home folders. Several older host tests in `tests/chat.rs` and `tests/reliability.rs` run only on Windows.

Run `powershell -NoProfile -ExecutionPolicy Bypass -File .\package.ps1` to build the Rust release with the GNU Windows x64 toolchain. It writes the ZIP and its SHA-256 file to `target\dist`. Run `cargo +stable-x86_64-pc-windows-gnu test --locked --target x86_64-pc-windows-gnu` to run the Rust tests. `tests\installer.test.ps1` runs the installer and uninstaller under a temporary profile. It writes the native host registry key, so run it only on an account without Ewer Browser installed. The component and service lifecycle in the Rust library follows ideas from [Cordis](https://github.com/cordiverse/cordis).

After you install a fresh build, run `node verify-product.mjs` from the repository. The check uses a temporary Chromium profile, GitHub and docs.rs. Set `EWER_BROWSER_TEST_CHROMIUM` if Chromium is not in the default Playwright location. Add `--haiku` to also run the Claude CLI. Only these `.mjs` scripts and tests need Node. See Chrome's documentation on [Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) and [the debugger permission](https://developer.chrome.com/docs/extensions/reference/api/debugger).

## Release through GitHub

`.github/workflows/ci.yml` tests and packages both systems on every push to `main` and every pull request. A tag `v<version>` that matches `extension/manifest.json` also creates a GitHub release with both archives and deploys the product page in `site/` to Vercel production.

Before the first release, create the Vercel project and add three repository secrets under **Settings** > **Secrets and variables** > **Actions**:

| Secret | Value |
| --- | --- |
| `VERCEL_TOKEN` | A token from your Vercel account settings |
| `VERCEL_ORG_ID` | `orgId` from `site/.vercel/project.json` after `npx vercel link` in `site/` |
| `VERCEL_PROJECT_ID` | `projectId` from the same file |

Leave the Vercel project without a Git connection, so that only the workflow deploys it: the downloads are not in the repository. To release, set the new version in `Cargo.toml` and `extension/manifest.json`, run `cargo build` to update `Cargo.lock`, commit, then push the tag:

```sh
git tag v0.3.0
git push origin v0.3.0
```
