# Mono Gloss UI and local library Implementation Plan

> **For agentic workers:** you are given ONE task id (T1 to T4). Read "Global constraints", the contracts your task names, and your task. Do not work on other tasks.

**Goal:** Rebuild the popup and side panel to the Mono Gloss design, and add chat history, local MCP servers and local skills.

**Architecture:** The Rust native host discovers MCP servers and skills on this computer, probes enabled stdio servers and passes the chosen ones to the agent CLI. The service worker (`chat.js`) owns history, enabled servers and library state. The panel only renders state and sends requests.

**Design reference:** `docs/superpowers/specs/2026-11-30-mono-gloss/`
- `boards/*.png` is authoritative for appearance.
- `drawing-code.js` is the Penpot script that drew the boards (exact colors, sizes, gradients). It is chronological: later code overrides earlier code, and early parts contain pre-translation Vietnamese text. Search it, do not read it top to bottom.

## Global constraints

- Windows. Plain HTML/CSS/JS extension (Manifest V3), no build step, no new JS dependencies. No new Rust crates beyond the ones in `Cargo.toml` (`toml` is already added; you may adjust only its feature list).
- Every user-visible string is English. Replace the Vietnamese strings in the files you own, and update the tests that assert them. Keep Vietnamese/Unicode *test data* (paths, messages) that tests use on purpose.
- Edit only the files your task owns. Other tasks run at the same time in the same working tree.
- Do not run `git commit`, `git checkout`, `git stash`, `git reset` or anything else that changes git state. No network access.
- Existing behavior and existing tests must keep working. Add tests for new behavior.
- Rust: `cargo +stable-x86_64-pc-windows-gnu test --offline --target x86_64-pc-windows-gnu` (the MSVC linker is not available).
- JS: `node --test tests/<file>.test.mjs`.
- Match the surrounding code style (compact, few comments, comments explain why).
- Final reply: at most 30 lines: what changed, test results with counts, anything unfinished or uncertain. Never claim a check you did not run.

## Security rules (all tasks)

- MCP servers are OFF by default. Only an explicit panel toggle enables one. Consent is tied to a fingerprint of the server definition; a changed definition counts as off until toggled again.
- The extension never receives environment values, header values, or other secrets. It never sends commands to the host: only server ids and fingerprints. The host re-reads definitions from disk.
- Discovery never executes anything. Only `probe` and an agent turn start a server, and both require a matching fingerprint.
- No `innerHTML` with any data from disk, web pages or agents. Build DOM nodes.

## Contract A: host messages (T1 produces, T2 consumes)

`ready.capabilities` gains `"library": 1` on every platform (keep `workspace` fields as today).

List:
```
-> {"type":"library","action":"list","requestId":str<=64,"agent":"claude"|"codex","workspace":null|{"path":str,"identity":str}}
<- {"type":"library_result","requestId":str,"status":"ok","library":Library}
<- {"type":"library_result","requestId":str,"status":"error","error":{"code":str,"message":str}}
```
```
Library = {"agent":str,
  "workspace":{"status":"none"|"ok"|"error","error"?:{"code","message"}},
  "sources":{"mcp":{"workspace":str|null,"global":str},"skills":{"workspace":str|null,"global":str}},  // display paths; home shown as ~
  "mcp":[Server], "skills":[Skill],
  "problems":[{"scope","kind":"mcp"|"skills","path","message"}]}
Server = {"id":"workspace:<name>"|"global:<name>","scope":"workspace"|"global","name":str,
  "transport":"stdio"|"http"|"sse","summary":str,"detail":str,"fingerprint":hex64,
  "supported":bool,"reason":str|null,"source":str}
Skill = {"id":"<scope>:<name>","scope":str,"name":str,"description":str,"path":str}
```
An invalid or inaccessible workspace still returns global entries, with `workspace.status="error"`.

Probe:
```
-> {"type":"library","action":"probe","requestId","agent","workspace","id","fingerprint"}
<- {"type":"library_result","requestId","status":"ok","probe":{"id","fingerprint","state":"connected"|"failed"|"unchecked","tools":[str],"message":str}}
```
Error codes: `invalid_request`, `not_found`, `changed` (fingerprint mismatch), `unsupported`, plus workspace error codes.

Turn: the existing `{"type":"chat","action":"send",...}` gains optional `"mcp":[{"id","fingerprint"}]` (max 16) and `"skill":{"id"}`. `text` stays what the user typed (for a skill: `/name rest`). Neither applies to `command:"compact"`.

## Contract B: worker and panel (T2 produces, T4 consumes)

The `state` message gains:
```
history: [{id,title,agent,model,workspaceId,workspaceName,updatedAt:ms,current:bool}]  // newest first; current chat listed only once it has a user message
librarySupported: bool
library: null | {status:"idle"|"loading"|"ready"|"error", agent, workspaceId, error:str|null,
  workspaceStatus:{status,error?}, sources, problems,
  mcp:[Server + {enabled:bool, changed:bool, probe:null|{state:"checking"|"connected"|"failed"|"unchecked",tools:[str],message:str}}],
  skills:[Skill]}
```
`library` is null until requested. After the agent, workspace or host connection changes, it is null or `status:"idle"` and an open sheet must request it again.

Panel requests (over the existing port):
```
{action:"library.refresh"}                         // list, then probe enabled servers
{action:"mcp.toggle", id, fingerprint, enabled}
{action:"mcp.retry", id}
{action:"history.open", id}
{action:"history.delete", id}
```
Inserting a skill is panel-local: it puts `/name ` at the start of the composer. `send` is unchanged.

---

### Task T1: host library (Rust)

**Owns:** `src/**`, `tests/*.rs`, `Cargo.toml` (toml features only).

**Files:** create `src/library.rs` (discovery, redaction, fingerprint), `src/probe.rs` (stdio probe) or similar; modify `src/main.rs`, `src/chat.rs`, `src/agents.rs`, `src/workspace.rs` (strings).

Implements Contract A.

Discovery locations (`~` = `USERPROFILE`; honor `CLAUDE_CONFIG_DIR` and `CODEX_HOME`):

| agent | scope | MCP | skills (`<dir>/<name>/SKILL.md`) |
|---|---|---|---|
| claude | workspace | `<ws>/.mcp.json` `mcpServers`, plus `projects[<ws>].mcpServers` in `~/.claude.json` (match path ignoring slash direction and case) | `<ws>/.claude/skills` |
| claude | global | `~/.claude.json` top-level `mcpServers` (`$CLAUDE_CONFIG_DIR/.claude.json` when set) | `~/.claude/skills` |
| codex | workspace | `<ws>/.codex/config.toml` `[mcp_servers.*]` | `<ws>/.agents/skills`, `<ws>/.codex/skills` |
| codex | global | `$CODEX_HOME/config.toml` | `$CODEX_HOME/skills`, `~/.agents/skills` |

- A missing file is not a problem; an unreadable or unparsable one becomes a `problems` entry and the rest still loads. Cap config files at 4 MB, 100 servers, 200 skills, SKILL.md at 64 KB. Skip hidden directories. Follow directory links. Duplicate skill name in a scope: first wins.
- Skill `name` is the directory name matching `[A-Za-z0-9][A-Za-z0-9_.-]{0,63}`; `description` from YAML frontmatter (plain, quoted, `|` and `>` forms), clipped to 300.
- Server `name` must match `[A-Za-z0-9_-]{1,64}` to be supported. `ewer-browser` is omitted. Disabled entries in Codex config (`enabled=false`) are listed as unsupported with a reason.
- `summary` is short, like `stdio · npx server-postgres` or `http · api.githubcopilot.com`. `detail` is the command line or URL with secrets masked: values of args/flags that look like keys, tokens, secrets, passwords, auth or headers; URL userinfo and query. Probe messages must not echo env or header values.
- Fingerprint: SHA-256 over a canonical form of the full definition (sorted keys), including scope and name.
- Probe: only stdio. HTTP/SSE returns `unchecked` with message `Checked by the agent when it runs.`. Resolve bare commands like the existing `agents::locate` (`npx` -> `npx.cmd`). cwd = workspace for workspace scope, else the Ewer chat directory. Send `initialize`, `notifications/initialized`, `tools/list`; 30 s deadline; bounded output; always kill the whole process tree; at most 4 probes at once; never block the native read loop. Probes still running at host shutdown are killed.
- Turn, Claude: keep `--strict-mcp-config`. When servers are selected, write a per-turn config file (Ewer server plus the selected definitions) in the Ewer chat directory, delete it when the turn ends (also on errors and stop), and add `mcp__<name>` to `--allowedTools`. A selected server must never replace the `ewer-browser` entry.
- Turn, Codex: keep `--ignore-user-config`. Add `-c mcp_servers.<name>.*` settings and `default_tools_approval_mode="approve"`. Secrets must not appear on the command line: forward `env` through `env_vars` and static `http_headers` through `env_http_headers`, setting the values on the child process. If a server's env name collides with a differing value (from another selected server or the host's own environment), or is reserved (`PATH`, `PATHEXT`, `SYSTEMROOT`, `COMSPEC`, `HOME`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `TEMP`, `TMP`, `CODEX_*`, `OPENAI_*`, `EWER_BROWSER_*`), skip that server with a notice. Check the installed `codex --help` / existing behavior for key names; report anything you could not confirm.
- A selected server that is missing, changed or unsupported is skipped; emit `{"type":"notice","text":"MCP server \"x\" changed since you turned it on. Review it in MCP servers."}` (or a fitting reason). The turn continues.
- Skill turn: both agents. Re-resolve the id; read SKILL.md; prompt = `[Skill: <name>]\nSkill folder: <path>\n<content>\n\n` then the existing `[Browser]`/`[User]` blocks, where the user part is the text after `/name` (or `Run this skill.` if empty). Missing skill: error code `skill_missing`. Do not change `--setting-sources` or `--tools`.

Tests required (use temp directories, never the real home): discovery per agent and scope; broken JSON/TOML reported; redaction hides secrets in summary, detail and probe message; fingerprint changes with the definition; probe rejects wrong fingerprint and reports connected/failed against a fake MCP server (see how `tests/` fake CLIs); a turn passes only selected servers; stale fingerprint skipped with notice; Codex arguments contain no secret values; per-turn Claude config is removed; skill content reaches stdin.

### Task T2: worker state (history, library, English)

**Owns:** `extension/chat.js`, `extension/worker.js`, `extension/actions.js`, `extension/cursor.js` (strings only in the last two), `tests/workspace-worker.test.mjs`, new `tests/library-worker.test.mjs`.

Implements Contract B on top of Contract A. `worker.js` forwards `library_result` packets.

History:
- Storage: `chat` stays the current chat. `history` holds an index; each archived chat body is under `history:<id>` with its workspace `{id,name,path,identity}`.
- A chat with at least one user message is archived when it is replaced (new, workspace switch or removal, history open). Title = first user message, one line, max 80.
- Keep at most 50 archived chats and about 4 MB of serialized bodies; evict oldest. A quota or storage error shows through the existing storage issue and never loses the current chat. Writes go through the existing write queue.
- `history.open` is refused while running or during a workspace operation. It restores agent, model, effort, session, messages and workspace, and ends the previous chat's browser session like `commit` does today. A saved workspace is matched by id, then by identity; if neither exists, the chat opens with its workspace unavailable (coding blocked, no silent fallback to another folder or to browser mode with the old session). A restored workspace is revalidated.
- `history.delete` removes entry and body. Deleting the current chat starts a fresh one (same workspace), refused while running.
- Existing profiles without `history` load unchanged.

Library:
- `librarySupported = connected && capabilities.library === 1`. Requests have ids; late or mismatched replies are ignored; list times out after 20 s and probe after 45 s with an error state; disconnect clears waiting state.
- Enabled servers persist under `mcpEnabled`: key `agent|<workspace identity or "">|<server id>` (identity only for workspace scope) -> fingerprint.
- `mcp.toggle` on is accepted only when id and fingerprint match a supported server in the current ready library. Toggle on probes it; off clears its probe result. Only enabled servers are ever probed. At most 4 probes at once.
- `enabled` is true only when the stored fingerprint equals the current one; otherwise `changed:true`.
- `send` includes `mcp` refs enabled for the current agent and workspace (not for compact). Toggles are refused while a turn runs.
- Skills: leading `/name` where name matches `[A-Za-z0-9][A-Za-z0-9_.-]*`. Built-in commands win. Otherwise, if it matches a skill for the current agent and workspace (workspace scope first), send a normal turn with `skill:{id}`; load the library first if it is not ready; unknown names keep today's error.

Tests required: migration; archive/open/delete/eviction; open with a removed workspace; stale library replies; toggle consent and changed fingerprint; probes only for enabled; send packet contains the right refs; skill command routing; unsupported host.

### Task T3: theme and popup

**Owns:** `extension/theme.css`, `extension/popup.html`, `extension/popup.css`, `extension/popup.js`, `extension/fonts/**`, `extension/manifest.json` (only if needed), new `preview-popup.mjs`.

Boards: `popup-*`, `foundation-tokens`, `motion-light-sweep`. Popup is 360 px wide, height follows content. Connecting has no board image: same layout as the others with title `Connecting`, text `Starting Ewer Browser on this computer…`, an indeterminate light bar, buttons `Open agent chat` (secondary) and `Disconnect` (ghost).

- `theme.css` holds the shared tokens, fonts, gradients, button kinds (primary gloss with a hard step at 48%/52%, secondary, ghost, disabled), focus ring, scrollbar and the shared sweep/shimmer keyframes. The panel task builds on it: use clear CSS custom property names and list them in your reply. `panel.css` is rewritten later; you do not edit it.
- Geist is in `fonts/Geist.woff2`; Geist Mono is in `fonts/GeistMono.woff2` (variable). Delete the IBM Plex files.
- Monochrome only: no hue anywhere, errors use icon, text and a bright border.
- Light effects follow the motion board; animate only transform and opacity (background-position is allowed for text shimmer); under `prefers-reduced-motion: reduce` no loops or sweeps.
- Keep element ids `status`, `light`, `detail`, `sessions`, `chat`, `chat-error`, `toggle`. Session rows have a two-letter avatar from the label. A header pill shows Online/Offline/Connecting. Primary button: `Open agent chat` when connected, `Connect this profile` when offline.
- `preview-popup.mjs`: like `preview-panel.mjs`, renders the four states headlessly with a fake `chrome` into `target/verification/popup-<state>.png`, and fails on horizontal overflow.

### Task T4: side panel and sheets

**Owns:** `extension/panel.html`, `extension/panel.css`, `extension/panel.js`, new `extension/sheets.js`, `preview-panel.mjs`, `verify-chat.mjs`, `verify-product.mjs`. Read-only: `theme.css`, `chat.js` (to confirm Contract B).

Boards: all `panel-*`, plus tokens and motion. Panel must work at 320 to 600 px wide with no horizontal overflow; reference sizes 376x720 and 320x720.

- App bar (logo, `Ewer Chat`, connection status) with History, Skills, MCP and New chat icon buttons with accessible names. One workspace bar (48 px) with add button. Together about 117 px.
- Composer card: target tab row, divider (running light while busy), textarea, toolbar with agent, model and thinking as compact selects, and send/stop. Keep ids `agent`, `model`, `effort`, `input`, `send`, `stop`, `new`, `log`, `empty`, `status-text`, `target-tab`, `composer`, `slash-menu` and the `workspace-*` ids, so existing checks keep working.
- All states on the boards: new chat, running, results and errors, offline, workspace menu, confirm dialog (switch and remove variants), folder access lost, slash menu (built-ins, then skills from `state.library.skills`; request `library.refresh` when `/` is typed and the library is not loaded), narrow.
- States without a board, in the same style: CLI missing or not ready notice with retry, workspace operation pending, storage error with reload, empty saved-folder list.
- History, Skills and MCP are bottom sheets inside the panel (scrim, close button, Escape, focus moves in and returns, one at a time). History: search by title, groups Today / Yesterday / Earlier, `Current` tag, delete with inline confirm, open disabled while running, empty state, footer `Opening a chat restores its agent, model and workspace.` Skills and MCP: `For <agent> · read from this computer`, rescan button, Workspace/Global tabs with counts, source path, search for skills, loading, error, problems, empty, host-too-old (`Update Ewer Browser to see local skills and MCP servers.`) and no-workspace states.
- MCP rows: switch (disabled while running or unsupported, with reason), states `Off`, `Checking…`, `Connected · N tools` with `View tools`, `Failed to start` with message and `Retry`, `On · checked by the agent`, and `Changed since you turned it on`. Row detail shows the masked command or URL so the user can review before enabling. Footer: `Ewer Browser tools are always on. Switches apply to your next message. Turned-on servers can be used while the agent reads web pages. Edit servers in their config file, then rescan.`
- There are no install, add or edit forms.
- State updates arrive often while streaming: keep search text, focus, scroll and expanded rows in open sheets.
- Motion rules as in T3. `sheets.js` is a classic script loaded before `panel.js`.
- Extend `preview-panel.mjs` with fixtures for every board and no-board state, saving `target/verification/panel-<board number>-<name>.png` at 376x720 (and 320), asserting no horizontal overflow and basic behavior (sheet open/close, toggle sends `mcp.toggle`, history open sends `history.open`, skill insert fills the composer). If the headless browser cannot start in your sandbox, finish the code and say so.
- Update Vietnamese expectations in `verify-chat.mjs` and `verify-product.mjs` (they need real CLIs; only syntax-check them).

## Review focus

1. A workspace `.mcp.json` that changes after being enabled (git pull): must not run until re-enabled.
2. Secrets in env, headers, args or URLs: never in panel state, logs, probe messages or Codex command lines.
3. A probe or server that hangs, floods output or leaves child processes.
4. History restore pointing a CLI session at the wrong or a missing folder.
5. Narrow panel with long server names, paths and chat titles.
