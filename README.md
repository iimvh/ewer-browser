# Ewer Browser

Ewer Browser lets MCP agents operate Chrome in a profile you choose. It consists of a Chrome extension and a local host program written in Rust. Agents connect to the host over MCP, and the extension also provides a side panel for chatting with a local agent CLI.

## Contents

- [Requirements](#requirements)
- [Install on Windows x64](#install-on-windows-x64)
- [Install on Linux x64](#install-on-linux-x64)
- [Update and uninstall](#update-and-uninstall)
- [Browser control](#browser-control)
- [MCP tools](#mcp-tools)
- [Agent skill](#agent-skill)
- [Chat in Chrome](#chat-in-chrome)
- [Permissions and data](#permissions-and-data)
- [Development](#development)

## Requirements

- An x64 computer with Windows 10 or 11, or with a Linux desktop and glibc 2.35 or later.
- Google Chrome 125 or later. On Linux, Chromium also works.
- An MCP client that supports stdio. The side panel chat needs the Claude Code CLI or the Codex CLI, signed in. [Cursor CLI](#cursor-cli) works in a workspace.

The releases need neither Rust nor Node.

## Install on Windows x64

1. Extract the whole release into a folder.
2. In that folder, run `powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1`. The `ExecutionPolicy` parameter applies to this run only. The installer installs for the current Windows account.
3. Open `chrome://extensions` in the profile you want to use. Turn on **Developer mode**, choose **Load unpacked**, and select the folder `%LOCALAPPDATA%\EwerBrowser\app\extension`.
4. Open the **Ewer Browser** extension and click **Connect this profile**. Agents can open tabs once it shows **Connected**. Chrome may show a debugger banner while an agent reads or operates a tab.
5. In an agent that supports MCP over stdio, use the configuration in `%LOCALAPPDATA%\EwerBrowser\mcp-config.json`. It points to `ewer-browser.exe mcp`. Several clients can run at the same time.

To test the installation with Claude Code, connect a profile and run this command in PowerShell:

```powershell
claude -p --model haiku --effort low --strict-mcp-config --mcp-config "$env:LOCALAPPDATA\EwerBrowser\mcp-config.json" "Use ewer-browser to open https://github.com/cordiverse/cordis, read the page title, then close that tab."
```

## Install on Linux x64

1. Extract the whole release into a folder, for example with `tar -xzf ewer-browser-linux-x64.tar.gz`.
2. In that folder, run `bash install.sh`. The installer installs for your user and registers with Chrome and Chromium.
3. Open `chrome://extensions` in the profile you want to use. Turn on **Developer mode**, choose **Load unpacked**, and select the folder `~/.local/share/ewer-browser/app/extension`.
4. Open the **Ewer Browser** extension and click **Connect this profile**. Agents can open tabs once it shows **Connected**.
5. In an agent that supports MCP over stdio, use the configuration in `~/.local/share/ewer-browser/mcp-config.json`.

If `XDG_DATA_HOME` is set, the `ewer-browser` folder is created there instead of in `~/.local/share`.

Chrome started from the desktop does not read your shell profile. The installer therefore records the `PATH` of the shell that runs it. Run `bash install.sh` again after you move an agent CLI or change your Node version.

The installer registers with the standard Chrome and Chromium profile folders. Snap and Flatpak browsers, other Chromium-based browsers and browsers started with `--user-data-dir` read native hosts from other folders. To use one of them, copy `NativeMessagingHosts/dev.hackid.ewer_browser.json` into the folder it reads.

## Update and uninstall

### Update

1. Disconnect the extension and exit your MCP clients.
2. Extract the new release and run the installer in its folder. The installer keeps the key.
3. Click **Reload** on the extension in Chrome.

On Windows:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

On Linux, run `bash install.sh`.

### Uninstall

1. Disconnect the extension and exit your MCP clients.
2. Run the uninstaller in the extracted release folder.
3. Remove the extension in Chrome.

On Windows:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1
```

On Linux, run `bash uninstall.sh`.

The uninstaller also deletes the `chat` folder and any folders left by unfinished updates. It stops if the install folder contains any other file or folder that it does not manage. Move those first.

### Upgrade from Browser Kernel

Ewer Browser was previously named Browser Kernel. It uses a different install folder and native host name, so its installer does not replace a Browser Kernel installation. The following steps apply to Windows.

1. Disconnect the old extension and exit running MCP clients.
2. In `%LOCALAPPDATA%\BrowserKernel`, delete the `chat` folder and any folder whose name starts with `.previous-`, `.stage-` or `.uninstall-`. The old uninstaller stops when it finds them.
3. From a folder outside the installation, run `powershell -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\BrowserKernel\app\uninstall.ps1"`.
4. Remove **Browser Kernel** in `chrome://extensions`. Also disable the trial extension **Browser Kernel tab groups** if you have it.
5. Install Ewer Browser with the steps above and change your MCP client configuration to the `ewer-browser` server.

## Browser control

### Visual feedback

While an agent controls a page, a black and white border surrounds it. Before an action, a pointer moves to the target element, a frame outlines the element and a label names the action, for example `Click “Issues”`. Typed text appears one character at a time.

Ewer Browser opens its tabs in the background and does not select a tab before operating it. Native links targeting `_blank` use the browser's background-tab gesture. The tab group shows ▶ while the agent is running, and the extension popup shows the current action. You can disconnect all agents from the extension popup.

While the debugger controls a tab, Ewer emulates page focus so the page can render and process input as active. This does not select its Chrome tab. Disconnecting or releasing the tab ends the emulation.

Page scripts can still open and select popups, including delayed `window.open()` calls. Background operation does not isolate the browser from arbitrary page scripts or guarantee operating-system window focus.

### Sessions

Each MCP connection gets its own tab group, labeled with its tab count. When the client exits, the group is labeled **Finished**. A tab handle is valid only in the connection that created it. To run several actions in a row, keep the agent's MCP process running. Dragging a tab out of the group revokes the agent's control of that tab.

Click **Disconnect** to stop control and release the debugger. The tabs stay open. Click **Connect this profile** to allow a new session. If you close Chrome while connected, the extension tries to reconnect when the profile starts.

On the default port 47831, only one profile per Windows account can be connected at a time. Disconnect the old profile before you switch.

## MCP tools

| Tool | Parameters | Result |
| --- | --- | --- |
| `open_tab` | `url` | Tab handle, group name and a snapshot of the loaded page |
| `list_tabs` | None | Handles, URLs and titles; `active` marks the agent's current task tab, independently of Chrome's selected tab |
| `snapshot` | `tab`, optional `find` | Page outline. With `find`, only the matching lines and their context |
| `click`, `hover` | `tab`, `uid` | Clicks or hovers over the element, then reports what changed |
| `fill` | `tab`, `uid`, `value`, optional `submit` | Replaces and verifies field content. `submit: true` presses Enter only after verification |
| `select_option` | `tab`, `uid`, `value` | Selects a `<select>` option by label or value and verifies the selection |
| `press_key` | `tab`, `key` | Sends a key or key combination, for example `Enter` or `Control+a` |
| `scroll` | `tab`, and `pixels` or `uid` | Scrolls by a signed pixel count or to an element, then returns a snapshot of the new area |
| `navigate` | `tab`, `url` | Opens an HTTP or HTTPS URL, or goes `back` or `forward`, then returns a snapshot |
| `batch` | `tab`, `steps` | Runs up to 12 `click`, `hover`, `fill`, `select_option` and `press_key` steps in order, then reports the page once. A failed step, or one that loads a new document, stops the batch |
| `upload_file` | `tab`, `uid`, `path` | Attaches a local file through a file input or the button that opens one, then reports what changed |
| `screenshot` | `tab` | JPEG image of the visible area |
| `close_tab` | `tab` | Closes the agent's tab |

### Snapshots

A snapshot is an outline of the page in document order, indented by structure. A line for an actionable element starts with its handle, for example `[e42] button "Save"`. A link inside a paragraph stays inline, as in `[Mozilla](e16)`. Handles identify nodes in the current document. Navigation or element replacement can invalidate them. Read the page again after a stale-element error.

After each action, the tool waits until navigation finishes, new fetch and XHR requests stop, and the DOM stops changing. It returns the full outline if the URL changed, and only the changed lines otherwise. The agent does not need a separate `snapshot` call.

`fill` and `select_option` check the observed field state after that wait. A rejected, replaced, or changed field returns an error. A failed fill never sends its optional Enter. Textarea and editable-text line endings are normalized to LF before typing. The checks observe the field at that point; later page scripts can change it again.

Field verification does not prove that the application saved the value. Verify the requested application state before reporting completion. An unchanged outline or uncertain response is not a reason to repeat an approval, submission, payment, or deletion.

Ewer Browser trims a large page around the viewport to about 20,000 characters, roughly 5,500 tokens. Outside the viewport, it keeps actionable elements first. Use `find` or `scroll` to see the rest.

### File uploads

`upload_file` is off by default. To turn it on, set `EWER_BROWSER_UPLOAD_ROOTS` in the MCP server's environment to the folders that agents may upload from. Separate several folders with `;` on Windows or `:` on Linux. This example is for an MCP client configuration on Windows:

```json
"env": { "EWER_BROWSER_UPLOAD_ROOTS": "C:\\Users\\you\\uploads" }
```

### Dialogs and limitations

- When an agent's action opens a page dialog, Ewer Browser closes an `alert`, answers Cancel to a `confirm`, a `prompt` or a leave-page warning, and tells the agent. Only you can press OK. To do so, repeat that step yourself in the tab.
- A dialog that appears between actions stays open for you.
- `close_tab` discards unsaved input in a tab that the agent opened. It keeps your own shared tab open if the page warns about unsaved changes.
- Reading a page with tens of thousands of elements can take more than 30 seconds. The tool then reports that the page is too large. `screenshot` still works on that tab.
- A tab that a page opens with `target=_blank` joins the agent's group, and the action result includes its handle.
- Ewer Browser cannot act on elements in cross-origin iframes, in the Chrome interface or outside the accessibility tree.

## Agent skill

[`skills/ewer-browser`](skills/ewer-browser/SKILL.md) is an [Agent Skill](https://agentskills.io/specification) for agents that use the MCP tools. It describes how to read results, how to confirm that an action took effect and what to report when the agent cannot confirm it. To install it, copy the `ewer-browser` folder into your agent's skill folder, for example `~/.claude/skills` for Claude Code or `~/.codex/skills` for Codex. The folder is in the source repository, not in the release archives.

## Chat in Chrome

Click the Ewer Browser icon and choose **Open agent chat** to open the side panel. Type a request, for example "Open github.com/trending and summarize the first 5 repositories".

- The reply streams into the panel and renders Markdown headings, lists, tables, quotes, code and links. Images show as links, and HTML shows as text.
- The panel groups consecutive agent actions. Expand a group, then click a row to see its result.
- **Stop** ends the running turn. **New chat** starts a new conversation.
- Follow-up questions continue the same conversation. Closing the panel keeps its content.

### Shared tabs

Each time you send a message, Ewer Browser shares the tab you are viewing in that window with the chat. The agent can then act on that page, for example "find tokio on this page". Browser actions happen in the shared tab or in a tab in the agent's group.

Your tab stays outside the agent's group. Tabs that the agent opens go into a single **Chat** group. Tabs, tab handles and element handles stay valid across turns of the same chat. **New chat** releases the tabs from the agent and removes the group. The tabs stay open.

### Agents and commands

The panel uses the Claude Code CLI (`claude`), the Codex CLI (`codex`) or, in a workspace, the [Cursor CLI](#cursor-cli) (`cursor-agent`). The CLI must be signed in and on `PATH`.

You choose the agent, model and Thinking level in the panel. The **Default** Thinking option uses the CLI's own level. The Codex model list comes from `~/.codex/models_cache.json`, or from the folder in `CODEX_HOME` if you set it.

Type `/` at the start of the chat box to see the selected agent's commands, followed by your [local skills](#local-skills). Select one with the Up, Down and Enter keys, or click it.

| Agent | Commands |
| --- | --- |
| Claude Code | `/model`, `/effort`, `/clear`, `/compact` |
| Codex | `/model`, `/status`, `/new` |

`/compact` acts on the current Claude session. `/new` and `/clear` start a new chat in the same workspace. Cursor commands are listed under [Cursor CLI](#cursor-cli).

### Browser chat

Without a selected workspace, the host runs Claude Code or Codex in `%LOCALAPPDATA%\EwerBrowser\chat`, or in `~/.local/share/ewer-browser/chat` on Linux. The agent gets the Ewer Browser tools and the [local MCP servers](#local-mcp-servers) you turned on. This mode turns off the shell and gives Codex read permissions.

In browser chat and in a workspace, Codex gets an explicit MCP configuration and `--ignore-user-config`. **Stop** ends the turn's process tree, including a CLI started through an npm `.cmd` launcher.

### Questions

In a panel chat, the agent also has the `ask_user` tool. It can call this tool when a decision is yours. The panel shows the question and its options. Select one or more options and choose **Send answer**, or choose **Skip**. The turn waits up to 30 minutes.

The model decides whether to ask, and you can tell it to. Other MCP clients do not get this tool.

### Code in a workspace

Click **Add folder** to select a project, then choose **Codex**, **Claude Code** or **Cursor** in the agent menu. Each agent can read and edit files, run commands and operate Chrome tabs. The panel shows **Full CLI access · No approval prompts**.

On Linux, **Add folder** opens `zenity`, `kdialog` or `yad`, whichever is installed. You can also open the folder menu and type a path, such as `~/work/project`.

The CLI runs in the validated folder with the permissions of the account that runs the host. Those permissions may allow reads and writes outside the workspace. The MCP configuration stays in the Ewer Browser folder. The host allows coding only on a file system that provides a stable folder identifier.

On Windows, a UNC network path needs a CLI with an `.exe` launcher, except for Codex. If Claude Code or Cursor runs through a `.cmd` file, select the workspace through a mapped network drive.

The panel stores the folder list, the current chat and the chat history for each Chrome profile. You can switch agents between turns. The panel keeps the workspace and visible messages, and the new agent starts its own CLI session. If you switch workspaces after sending messages, choose **Start new chat** to start a chat in the new folder.

- **Choose folder again** restores a project path.
- **Remove from list** removes the saved entry and keeps the folder on disk. Removing the current workspace opens a browser chat.
- **Target tab** shows the open tab in the sending window. The turn keeps that tab.

Open a step in the log to see file edits, commands, output, exit codes and browser results.

### Cursor CLI

Cursor works only in a workspace because it has no option that limits it to the browser tools. It runs with `--force` and without Cursor's sandbox.

> [!WARNING]
> While the agent reads web pages, it can use Cursor's shell tool, file tools and every enabled Cursor MCP server without approval prompts. Text on a page can try to direct these tools (prompt injection). Use Cursor only with pages you trust.

**Process.** Ewer Browser keeps one Cursor process for each workspace, using the Agent Client Protocol server of Cursor CLI, `cursor-agent acp`. Cursor's help does not list this command, so a Cursor update could change it. The process starts while you are typing and closes after 10 minutes without a message. Only the first message after a pause may have to wait for Cursor to start. **Stop** ends the process and its child processes. The next message starts Cursor again and reopens the conversation.

**Configuration.** Cursor keeps its own setup and reads your MCP servers, rules, commands, skills, plugins and permission settings. Each chat session receives the browser tools, which work only while a turn of that chat runs. Cursor has no option for system instructions, so the first message of a chat includes them. A chat started with an earlier version of Ewer Browser begins a new Cursor conversation.

**Models.** The model list comes from Cursor, and the thinking level is under **Thinking**. Other model settings, such as fast mode and context size, keep Cursor's defaults. Your choice also becomes the default model of Cursor CLI. The available models depend on your Cursor plan.

**Plans and permissions.** When Cursor proposes a plan or asks for a permission, the panel shows a card. In our tests, Cursor CLI 2026.11.30 did not offer its own question tool to the model. Questions use [`ask_user`](#questions).

**MCP servers.** The panel shows the servers in `.cursor/mcp.json` of the workspace and of your home folder, with the state that Cursor reports.

- A switch runs `cursor-agent mcp enable` or `disable`. It changes Cursor's setting for this folder, which also applies in the terminal.
- A switch restarts Cursor, so the change applies to your next message.
- Listing the states starts the servers that are on.
- Servers from Cursor plugins are used but not listed.
- Remove any server named `ewer-browser` from Cursor's configuration, or turn it off, so the agent keeps a single browser session.

**Commands and skills.** Commands and skills from the `.cursor`, `.claude`, `.agents` and `.codex` folders appear in the `/` menu.

- A command must be at the start of the message. Ewer Browser fills in its `$ARGUMENTS` and sends its text. Cursor expands skills itself.
- A `/name` in a tab title or page address has no effect.
- `/model`, `/effort`, `/new`, `/clear`, `/resume` (chat history) and `/mcp` work in the panel.
- The panel refuses commands that exist only in Cursor's terminal, such as `/summarize` and `/plan`.

### Chat history

The panel saves the current chat, if it has a message from you, when you click **New chat**, switch or remove the current workspace, or open an older chat.

**History** lists chats, searches their titles and deletes them. Opening a chat restores its messages, agent, model, Thinking level, CLI session and workspace, and releases tabs as **New chat** does. The panel replaces a model or level that the CLI no longer offers. If the saved folder is unavailable, coding stays blocked until you choose it again. You cannot open or delete chats while a turn is running.

History keeps up to 50 older chats and about 4 MB in total, and drops the oldest first. Each chat keeps its last 300 messages, or fewer if the chat alone exceeds 4 MB.

### Local MCP servers

**MCP servers** lists the servers configured on this computer for the selected agent. **Skills** lists its skills.

| Agent and scope | MCP servers | Skill folders |
| --- | --- | --- |
| Claude Code, workspace | `.mcp.json`, and this project's `mcpServers` in `~/.claude.json`, which takes precedence for a duplicate name | `.claude\skills` |
| Claude Code, global | Top-level `mcpServers` in `~/.claude.json` | `~/.claude/skills` |
| Codex, workspace | `.codex\config.toml` | `.agents\skills`, `.codex\skills` |
| Codex, global | `~/.codex/config.toml` | `~/.codex/skills`, `~/.agents/skills` |

Workspace paths are relative to the selected folder, and `~` is your user profile or home folder. On Linux the same paths use `/`. Cursor's sources are listed under [Cursor CLI](#cursor-cli). `CLAUDE_CONFIG_DIR` moves Claude's `.claude.json` and global skills into that folder. `CODEX_HOME` replaces `~/.codex`.

> [!WARNING]
> A server that is on can be used **without approval prompts** while the agent reads web pages. Hostile text on a page can trick the agent into calling its tools, for example to read private data and send it elsewhere. Turn on only the servers you need, and turn them off afterwards.

#### Turning a server on

For Claude Code and Codex, every server is off until you turn on its switch. Check **Details** first.

- For a stdio server, it lists the command line, the names of its environment variables and the folder it starts in.
- For an HTTP or SSE server, it lists the URL and header names.
- It also shows the values of variables that affect which code is loaded. These include `NODE_OPTIONS`, `PATH`, `PYTHONPATH` and similar variables, and names starting with `LD_`, `DYLD_`, `DOTNET_`, `CORECLR_`, `COR_`, `NPM_CONFIG_`, `PIP_` or `UV_`.

Your consent covers one server definition. If the definition changes, the server stays off until you turn it on again. Consent does not cover changes inside the program or script that the command starts.

After you turn a server on, Ewer Browser starts a stdio server to list its tools, and does so again when the panel reloads the list. The agent can use the server's tools from your next message. A stdio server runs with your user account's permissions, even in browser chat.

The panel shows the reason when a server cannot be turned on. This happens in the following cases:

- A part that would be hidden as a secret contains spaces, shell or code syntax, or names a script or program.
- The command line repeats a value that is hidden elsewhere, such as an `env` secret.
- The review text is longer than 2,000 bytes.
- A Claude Code server sets `headersHelper`.
- A global server's command is a relative path, such as `.\server.exe`. Codex accepts it with an absolute `cwd`.

#### Working folder

Claude Code starts every server in the selected folder, or in the `chat` folder when no workspace is selected. It does not use a `cwd` setting. A global server can therefore load files from the selected folder. For example, `npx` prefers that folder's `node_modules`.

Codex starts workspace servers in the selected folder and global servers in the `chat` folder, unless `cwd` specifies another folder. The server check uses the same folder as the agent.

#### Secrets

The panel never receives header values or `env` values, except for the code loading variables listed above. For Claude, the host writes the selected definitions, including secrets, to a temporary file in its `chat` folder. It deletes the file after the turn, or at the next host start if the host was killed. For Codex, the host sets `env` values on the Codex process.

Replies and tool results hide header values, and `env` values whose name or format identifies them as credentials. Other `env` values, such as `LOG_LEVEL=info`, stay readable.

Secret detection is heuristic. It uses names such as `token` or `pass`, known token prefixes, `user:password` forms, URL credentials and queries, and long random-looking URL path parts. A secret in another form can appear in the panel or, with Codex, on its command line. Keep secrets in `env` or headers. A plain word after a flag that looks like a secret flag is hidden even if it is not a secret. In `npx --token name`, the review does not show `name`.

#### Known limitations

- HTTP and SSE servers are not checked in advance. They show **On · checked by the agent**.
- For Claude Code, the stdio check expands `${VAR}` and `${VAR:-default}` from the host's environment, which comes from Chrome. It does not expand `EWER_BROWSER_TOKEN`. A failed check does not turn the server off.
- A message uses at most 16 servers. If you turn on the same name in both scopes, the workspace server is used.
- Codex receives servers on its command line and skips servers that do not fit. A `codex.cmd` launcher allows about 8,000 characters for the whole command, and `codex.exe` about 32,000.
- Codex does not support SSE here. It skips a server whose command, arguments or URL contain a detected secret.
- Codex skips a server that sets `PATH`, `PATHEXT`, `SYSTEMROOT`, `COMSPEC`, `HOME`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `TEMP` or `TMP`.
- Codex also skips a server that sets or reads a variable starting with `CODEX_`, `OPENAI_`, `EWER_BROWSER_` or `EWER_MCP_`, or that needs an environment value that conflicts with this computer's or another selected server's. The chat shows the reason.

### Local skills

A skill is a folder that contains `SKILL.md`, in one of the skill folders listed above. Insert it from **Skills** or the `/` menu, then send `/name` followed by your request. The agent receives the file's content and folder path.

Built-in commands take precedence over skills with the same name, and a workspace skill takes precedence over a global one. Skills have no switch, so read a workspace skill before you use it. Browser chat has no shell to run a skill's scripts.

Ewer Browser reads configuration files up to 4 MB and `SKILL.md` files up to 64 KB. It lists at most 100 servers and 200 skills. It skips a server whose name is longer than 256 bytes and reports it.

## Permissions and data

- Chrome starts the host program through Native Messaging.
- The extension uses `chrome.debugger` on tabs that the agent opens or receives from a chat. You do not need to turn on remote debugging in `chrome://inspect`. The **Cancel** button on Chrome's debugger banner stops control.
- The installer registers a native host for a single extension ID, in `HKCU` on Windows and in the Chrome and Chromium profile folders on Linux.
- The host authenticates localhost clients with a key owned by your user. Programs that run under the same account with that user's permissions can read the key.
- Connect only agents you trust to a profile with signed-in accounts. The MCP client decides which content it sends to the model.
- The ZIP release is unsigned and uses an unpacked extension.

## Development

| Folder | Contents |
| --- | --- |
| [`apps/`](apps) | Host program, Chrome extension and product page |
| [`crates/`](crates) | Shared Rust library |
| [`packaging/`](packaging) | Installers and release scripts |
| [`skills/`](skills) | Agent skills |
| [`tools/`](tools) | Development scripts |
| [`tests/`](tests) | End-to-end checks |

See [Architecture](docs/architecture.md) for how the parts fit together and [Development](docs/development.md) to build, test and release. The component and service lifecycle in the Rust library follows ideas from [Cordis](https://github.com/cordiverse/cordis).
