# Ewer Browser

Ewer is a desktop browser that AI agents can drive. An agent opens pages, reads them, clicks and types, and you watch each step in the window. Your logins and history stay in a profile on your computer.

Ewer has its own browser engine, Servo, so it needs no Chrome. It also has a side panel where you chat with Claude Code, Codex or Cursor, and an MCP server that other agents use.

## What you need

- Windows 10 or 11 on an x64 computer.
- To use the chat panel, the Claude Code CLI, the Codex CLI or the Cursor CLI, signed in.
- To drive Ewer from your own agent, an MCP client that supports stdio, such as Claude Code, Codex or Cursor.

You do not need Rust, Node or Chrome.

## Install

1. Download `ewer-browser-windows-x64.zip` and the `SHA256SUMS.txt` next to it.
2. Check the file. In PowerShell, run `Get-FileHash .\ewer-browser-windows-x64.zip` and compare the result with `SHA256SUMS.txt`.
3. Extract the whole zip into a folder.
4. Run `Install.cmd`. It copies Ewer to `%LOCALAPPDATA%\Programs\EwerBrowser` and adds a Start menu entry. It needs no administrator rights.
5. Open **Ewer Browser** from the Start menu. On the first run, choose the folder for your profile. The default is `%LOCALAPPDATA%\EwerBrowser`.

This release is not code signed yet, so Windows SmartScreen may warn you. Choose **More info**, then **Run anyway**, if the checksum matched.

## Update and uninstall

To update, extract the new release and run `Install.cmd` again. Your profile and chats stay.

To uninstall, close Ewer and run `ewer-browser uninstall` from the install folder. Your profile and saved chats stay on disk. To delete them too, run `ewer-browser uninstall --purge`.

## Browse

The window has a tab strip, an address bar and the page. Type an address or a search in the address bar. Searches go to DuckDuckGo.

Logins, cookies and local storage are saved in your profile, so you stay signed in after a restart. The profile is local. Ewer has no cloud account and sends nothing to us.

## Watch an agent work

While an agent controls a tab, a border surrounds the page. Before each action, a cursor moves to the target, a frame outlines it and a tag names the action, for example `Click "Issues"`. Typed text appears one character at a time.

The agent works in its own tabs, and each connection gets its own tab group. You can stop an agent at any time.

## Chat in the side panel

Type a request in the panel, for example "Open github.com/trending and summarize the first 5 repositories".

- Choose the agent, model and thinking level in the panel. Claude Code, Codex and Cursor need their CLI on your `PATH` and signed in.
- Replies stream in and show headings, lists, tables, code and links.
- Agent actions are grouped. Open a group, then a row, to see its result.
- **Stop** ends the running turn. **New chat** starts a conversation. **History** lists, searches and deletes old chats.
- Type `/` to see the agent's commands and your skills.
- When a decision is yours, the agent can ask you a question with options in the panel.

### Code in a folder

Choose **Add folder** to pick a project, then pick an agent. The agent can read and edit files, run commands and use the browser. The panel shows **Full CLI access, No approval prompts**.

> [!WARNING]
> In a folder, the agent runs commands with your account's permissions and without approval prompts. Text on a web page can try to steer it. Use this mode only with pages you trust.

Cursor works only in a folder, because it cannot be limited to the browser tools.

### Your own MCP servers and skills

**MCP servers** lists the servers set up for the selected agent on this computer. **Skills** lists its skills. Every server is off until you turn it on. Read its **Details** first, because a server that is on can run without approval prompts while the agent reads web pages.

## Use Ewer from your own agent

The installer writes `%LOCALAPPDATA%\EwerBrowser\mcp-config.json`. It points to `ewer-browser.exe mcp`. Give this file to your MCP client. Several clients can connect at the same time.

To test it with Claude Code, run this in PowerShell:

```powershell
claude -p --model haiku --effort low --strict-mcp-config --mcp-config "$env:LOCALAPPDATA\EwerBrowser\mcp-config.json" "Use ewer-browser to open https://example.com, read the page title, then close that tab."
```

### Tools

| Tool | Parameters | Result |
| --- | --- | --- |
| `open_tab` | `url` | Tab handle and a snapshot of the loaded page |
| `list_tabs` | none | Handles, URLs and titles |
| `snapshot` | `tab`, optional `find` | Page outline. With `find`, only the matching lines |
| `click`, `hover` | `tab`, `uid` | Acts on the element, then reports what changed |
| `fill` | `tab`, `uid`, `value`, optional `submit` | Replaces a field's content and checks it. `submit` presses Enter after the check |
| `select_option` | `tab`, `uid`, `value` | Selects an option by label or value and checks it |
| `press_key` | `tab`, `key` | Sends a key or combination, such as `Enter` or `Control+a` |
| `scroll` | `tab`, and `pixels` or `uid` | Scrolls, then returns a snapshot of the new area |
| `navigate` | `tab`, `url` | Opens an HTTP or HTTPS address, or goes `back` or `forward` |
| `batch` | `tab`, `steps` | Runs up to 12 element steps in order. A failed step stops it |
| `upload_file` | `tab`, `uid`, `path` | Attaches a local file to a file input |
| `screenshot` | `tab` | JPEG of the visible area |
| `close_tab` | `tab` | Closes the agent's tab |

A snapshot is an outline of the page. A line for an element an agent can act on starts with its handle, for example `[e42] button "Save"`. After each action, Ewer waits for the page to settle and returns what changed, so the agent does not need a separate `snapshot`.

`fill` and `select_option` check the field after they act, and a changed or rejected field returns an error. That check does not prove the site saved the value. Confirm the result before you report it done.

Ewer trims a large page around the viewport to about 20,000 characters. Use `find` or `scroll` to see the rest.

`upload_file` is off by default. To allow it, set `EWER_BROWSER_UPLOAD_ROOTS` in the MCP server's environment to the folders agents may upload from, separated by `;`.

When an agent's action opens a page dialog, Ewer closes an `alert` and answers Cancel to a `confirm` or `prompt`, then tells the agent. Only you can press OK.

Ewer cannot act on elements inside cross-origin frames or outside the page.

### Agent skill

[`skills/ewer-browser`](skills/ewer-browser/SKILL.md) is an [Agent Skill](https://agentskills.io/specification) for agents that use these tools. It explains how to read results and how to confirm that an action took effect.

## Known limits

- Servo renders most sites, but not every one. Some icons or layouts may look wrong.
- The release is Windows only. Linux is not published yet.
- The release is not code signed.
- Ewer has no custom title bar or status bar yet.

## Your data

- The profile folder holds your cookies, saved logins, history and chats. It stays on your computer, and Ewer turns on Windows folder encryption for it.
- Ewer connects to the internet only to load the pages you or an agent open, and to run the agent CLI you chose.
- The MCP server runs as your Windows account, and the agents you connect act with what you have signed in to. Connect only agents you trust.

## Development

| Folder | Contents |
| --- | --- |
| [`apps/`](apps) | The desktop app, the Servo engine host and the product page |
| [`crates/`](crates) | Shared Rust libraries |
| [`packaging/`](packaging) | Installer and release scripts |
| [`skills/`](skills) | Agent skills |
| [`tools/`](tools) | Development and release scripts |
| [`tests/`](tests) | End-to-end checks |

See [Architecture](docs/architecture.md) for how the parts fit together and [Development](docs/development.md) to build, test and release.
