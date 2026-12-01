# Architecture

Ewer Browser is one Rust program and one Chrome extension. The product page is a static site.

## How a request travels

```
MCP client ── stdio ──> ewer-browser mcp ── 127.0.0.1:47831 ──> ewer-browser (native host)
                                                                      │ Native Messaging
                                                                      v
                                              extension service worker ── chrome.debugger ──> tab
```

- Chrome starts the native host when you click **Connect this profile**.
- `ewer-browser mcp` is a thin client. It authenticates to the host with a key owned by your user,
  then forwards JSON-RPC messages.
- The side panel talks to the service worker. For a chat turn the host starts the agent CLI,
  which runs `ewer-browser mcp` and so drives the same browser. Events stream back to the panel.

## Where code lives

| Folder | Contents |
| --- | --- |
| `apps/host/src/main.rs` | The `mcp` client, the native host and message routing |
| `apps/host/src/mcp/` | The browser tools offered to MCP clients |
| `apps/host/src/bridge/` | Native Messaging with Chrome, message framing, local authentication |
| `apps/host/src/agents/` | Agent CLI adapters, the Agent Client Protocol and Cursor |
| `apps/host/src/chat/` | Side panel chat turns, local MCP servers and skills, server checks |
| `apps/host/src/workspace/` | Choosing and checking project folders, per system |
| `crates/kernel/` | Component lifecycle: declared services, ordered start and cleanup |
| `apps/extension/src/background/` | Service worker: sessions, chat state, page actions, overlay |
| `apps/extension/src/panel/` | Side panel |
| `apps/extension/src/popup/` | Toolbar popup |
| `apps/extension/src/shared/` | Theme and fonts used by the panel and popup |
| `apps/site/` | Product page, deployed as it is |
| `skills/` | Instructions for agents that use the browser tools |
| `packaging/` | Installers, uninstallers and release builders, per system |
| `tools/` | Previews, product page checks, release preparation, benchmark |
| `tests/e2e/` | Checks that run the host, extension and agents together |

## Dependencies between parts

- `apps/host` depends on `crates/kernel`. The kernel knows nothing about browsers or chats.
- The host registers two components: `browser` (the bridge to Chrome), and `chat`, which
  requires it.
- The host and the extension share only the Native Messaging protocol. They ship in one release
  and carry the same version.
- A release archive is flat: the program, README, installer scripts and `extension/`.

## Values that must stay stable

Changing one of these breaks existing installations:

- the extension key in `apps/extension/src/manifest.json`, which fixes the extension ID;
- the native host name `dev.hackid.ewer_browser`;
- the install folders `%LOCALAPPDATA%\EwerBrowser` and `~/.local/share/ewer-browser`.
