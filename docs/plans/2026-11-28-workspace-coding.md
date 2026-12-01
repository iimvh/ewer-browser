# Workspace coding implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user select a Windows workspace, give Codex a coding task, and follow file edits, test runs and Chrome tab checks in one turn.

**Architecture:** The Rust host selects and validates the folder, launches the existing CLI and forwards events over Native Messaging. The service worker owns the chat, workspaces and the shared lock per profile. The panel supplies the sending window so the worker can pin the tab by handle. Implement the tasks in order: host contract, then worker, then panel.

**Tech stack:** Rust 2021, Win32 COM, Chrome Manifest V3, JavaScript, Codex CLI JSONL, Native Messaging and the Ewer Browser MCP server.

**Spec:** [2026-11-28-workspace-coding-design.md](../specs/2026-11-28-workspace-coding-design.md)

## Global constraints

- "The MVP supports Codex on Windows." Keep `minimum_chrome_version: "125"` from the current manifest.
- "The existing browser chat mode keeps working when no workspace is selected, including Claude Code with browser tools." An old native host still serves this mode.
- "The CLI's effective permissions are those of the Windows account that runs the host". The panel label is **Toàn quyền CLI · Không hỏi duyệt** (full CLI access, no approval prompts). The host and the CLI run under the current account.
- "Keep the list of all workspaces and one open chat per Chrome profile." Old chats load with `workspaceId = null`.
- "Open only one picker per profile at a time." The picker uses `IFileDialog`, `FOS_PICKFOLDERS` and `FOS_FORCEFILESYSTEM`.
- "Only a user request in the panel starts a coding turn." Page content and command output are data. Keep the explicit MCP configuration and the existing tab ownership.
- Keep the internal configuration and `mcp.json` in the Ewer Browser folder. The host's working directory stays unchanged.
- The scope is chat, the activity log and tab integration with a dev server that is already running. A code editor, a file tree, an interactive terminal, per-workspace history and long-running dev server management are outside the MVP.
- The panel uses a navy charcoal background, a cool blue accent, vector icons, Geist for the interface, and IBM Plex Mono for paths, commands and output. Controls have a corner radius of 11 to 14 px, menus and dialogs 16 px, and borders are 0.75 px.

## Review focus

- The sending tab closes while the worker is still building context. Coding still runs and keeps the closed tab state, even if another tab has the same URL (Task 4).
- An old turn sends `end` or calls MCP after the next turn started. The new turn keeps its lock and tab (Tasks 3 and 4).
- A different folder replaces the workspace folder at the same path. The host asks for reselection before it runs in the replacement project (Task 2).
- Saving a workspace fails while a chat snapshot is queued. Panels keep the old workspace and receive the error (Task 3).
- Two folders differ only in casing on a case-sensitive filesystem. The list keeps both (Task 1).

---

## File map

| File | Responsibility |
| --- | --- |
| `src/workspace.rs`, `Cargo.toml`, `Cargo.lock` | Validate Win32 folder identity, open the STA picker, add a Windows-only dependency. |
| `src/main.rs`, `src/bridge.rs` | Route Native Messaging and pass turn metadata from MCP to Chrome. |
| `src/chat.rs`, `src/agents.rs` | Choose the CLI mode, check before spawn, stop the process tree and forward events. |
| `extension/chat.js` | Store and publish state, coordinate the picker, chat switches and turns. |
| `extension/worker.js` | Connect to the host, pin the tab by window and check access by handle. |
| `extension/panel.html`, `extension/panel.css`, `extension/panel.js`, `extension/fonts/` | Workspace UI, target tab, log details and the panel theme. |
| `tests/native.rs`, `tests/chat.rs`, `tests/workspace-worker.test.mjs`, `verify-chat.mjs`, `README.md` | Host and worker tests, Windows acceptance and run instructions. |

Run commands at the workspace root in PowerShell with the GNU toolchain, as in `package.ps1`. Do the commit steps in a checkout that has Git. The checkout used to write this plan has no `.git`.

### Task 1: Validate folders and open the Windows picker

**Files:** Create `src/workspace.rs`. Modify `Cargo.toml`, `Cargo.lock`, `src/main.rs` (`host`) and `tests/native.rs`.

**Interfaces**

- `validate_dir(path: &Path) -> Result<Directory, WorkspaceError>`, with `Directory { path: PathBuf, identity: String }`. `WorkspaceError { code: &'static str, message: String }` uses `not_found`, `not_directory`, `access_denied`, `unavailable` or `workspace_error`.
- `pick_directory() -> Result<Option<Directory>, WorkspaceError>` returns `None` when the user cancels.
- `WorkspaceRequests::handle(&self, message: &Value)` receives `{type:"workspace", action:"pick"|"validate", requestId, path?}`. `ready.capabilities.workspace = 1` on Windows. The response is `{type:"workspace_result", requestId, status:"selected", directory:{path,identity}}`, `{...,status:"cancelled"}` or `{...,status:"error",error:{code,message}}`. `validate` uses the same response shape and requires an absolute `path`.

- [ ] **Write failing tests.** Add unit tests in `src/workspace.rs` for identity, errors and a fake picker, and the integration test `workspace_validation_does_not_block_native_chat` in `tests/native.rs`. Create a temporary directory named `Dự án có dấu` (a Vietnamese name with diacritics), a file and a missing path. On NTFS, add a junction and a case-sensitive fixture when the environment supports them, and record the reason for any skip. In the unit test, use a fake picker blocked on a channel to control when it returns.

```rust
assert_eq!(validate_dir(&dir).unwrap().identity, validate_dir(&junction).unwrap().identity);
assert_ne!(validate_dir(&upper).unwrap().identity, validate_dir(&lower).unwrap().identity);
assert_eq!(validate_dir(&file).unwrap_err().code, "not_directory");
assert_eq!(validate_dir(&missing).unwrap_err().code, "not_found");
assert_eq!(duplicate_response["error"]["code"], "picker_busy");
assert_eq!(cancelled_response["status"], "cancelled");
assert_eq!(ready["capabilities"]["workspace"], 1);
assert_eq!(response["requestId"], "v1");
assert_eq!(agents_event["event"]["type"], "agents");
```

- [ ] **Run the failing tests.** `cargo +stable-x86_64-pc-windows-gnu test --bin ewer-browser workspace` and `cargo +stable-x86_64-pc-windows-gnu test --test native workspace_validation_does_not_block_native_chat`. Expect a missing workspace module or contract, or a test that never receives `workspace_result`.
- [ ] **Implement `validate_dir` and `pick_directory`.** Use the `windows` crate under `cfg(windows)` and enable only the COM, Shell and filesystem features you need. Open the directory handle through junctions with `FILE_FLAG_BACKUP_SEMANTICS`, verify the type and list permission, and read the volume serial and file ID with `FileIdInfo`. If the filesystem reports that the ID API is unsupported, use the normalized target path that Windows returns from the handle as the identity, with its own prefix. Keep the casing the filesystem returns. Keep the display path separate from the identity. For ambiguous errors such as `ERROR_PATH_NOT_FOUND`, check the drive or share root separately to detect an unavailable root. The STA thread uses `FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR`, reads `SIGDN_FILESYSPATH`, releases COM on the correct thread and maps `ERROR_CANCELLED` to `None`. [Common Item Dialog](https://learn.microsoft.com/en-us/windows/win32/shell/common-file-dialog) · [FILE_ID_INFO](https://learn.microsoft.com/windows/win32/api/winbase/ns-winbase-file_id_info)
- [ ] **Wire up `WorkspaceRequests::handle`.** The dispatcher routes `type:"workspace"` to a service that uses `Chrome::notify`. Use a guard that releases the picker lock after every outcome, return `picker_busy` for a duplicate request, and handle pick and validate outside the reader loop. A host without workspace support omits the capability. Test that Win32 errors map to both access denied and network unavailable.
- [ ] **Run the passing tests.** `cargo +stable-x86_64-pc-windows-gnu test --locked --bin ewer-browser workspace` and `cargo +stable-x86_64-pc-windows-gnu test --locked --test native`. Expect every test that ran to pass.
- [ ] **Commit.** Stage the Task 1 files and run `git commit -m "feat: add Windows workspace picker and validation"`.

### Task 2: Run and stop Codex in a workspace

**Files:** Modify `src/chat.rs` (`Run`, `Chats::handle`, `Chats::send`), `src/agents.rs` (`Turn`, `Codex::command`, `Codex::parse`), `tests/chat.rs`.

**Interfaces**

- `Turn<'a>` gains `workspace: Option<&'a Path>` and `turn_id: Option<&'a str>`. Send receives `workspace?: {path,identity}` and `turnId?: string`. Stop receives `turnId?: string`. `chat_event` returns `turnId` when the request has it. `agents` remains an event outside any turn.
- Errors carry `event.code` with a Task 1 code or `identity_changed`, `codex_missing`, `codex_not_ready`, `codex_incompatible`. Errors before spawn still emit `error` and then `end`.
- Coding emits the same `tool` and `tool_result` schema as before. A command uses `name:"command_execution",input:{command}` and its result has `ok,text,exitCode`. A file change uses `name:"file_change",input:{changes:[{path,kind}]}`. The coding CLI passes `EWER_BROWSER_TURN` into the MCP environment for Task 4.

- [ ] **Write failing tests.** Use a Codex `.cmd` fixture like the Claude fixture, and build an `.exe` fixture with `rustc` from a small test source in a temporary directory. The fixture prints its cwd, the filtered argv and a fake JSONL stream. Provide a minimal model cache in the test's `CODEX_HOME`. Test a new turn, a resume in the same workspace, a replaced workspace (rename the old folder before creating the new one) and stopping a turn that has a child process sharing the pipe.

```rust
assert_eq!(fixture_cwd, workspace_path); // folder name with diacritics, for both .exe and .cmd
assert!(coding_argv.iter().any(|arg| arg == "approval_policy=\"never\""));
assert!(coding_argv.iter().any(|arg| arg == "sandbox_mode=\"danger-full-access\""));
assert!(!coding_argv.iter().any(|arg| arg == "features.shell_tool=false"));
assert!(resume_argv.iter().any(|arg| arg == "s-1"));
assert_eq!(replacement_events[0]["code"], "identity_changed");
assert_eq!(failed_command["exitCode"], 7);
assert_eq!(failed_command["ok"], false);
assert_eq!(file_step["input"]["changes"][0], json!({"path":"src/login.js","kind":"update"}));
assert_eq!(stopped_events.last().unwrap()["type"], "end");
assert!(!descendant_is_alive);
```

- [ ] **Run the failing tests.** `cargo +stable-x86_64-pc-windows-gnu test --test chat codex_workspace` and `cargo +stable-x86_64-pc-windows-gnu test --bin ewer-browser codex_workspace`. Prefix new tests with `codex_workspace`. Expect a wrong cwd, a missing coding event or a missing coded error.
- [ ] **Update `Chats::send(&self, chat: &str, message: &Value) -> Result<(), TurnError>`.** Use `TurnError { code: Option<&'static str>, message: String }` to send workspace codes and keep browser errors message-only. Reserve the run by chat and turn before asynchronous validation, so the reader still receives Stop when a network drive is slow. Cancel the reservation before spawn if Stop or a disconnect arrived. Use only the `codex` adapter when there is a workspace, compare the Task 1 identity right before spawn, and call `Command::current_dir` with the validated path. Keep the internal cwd for browser mode and resolve the program to an absolute path before changing the child's cwd. Keep the configuration in the existing `mcp_config()`. While waiting for the child, poll `try_wait()` without holding the lock for long, so `Run::stop` can call `taskkill /T /F` even after the CLI closed stdout. Send exactly one `end` for an accepted turn.
- [ ] **Update `Codex::command(&self, program: &Path, turn: &Turn) -> Command`.** With a workspace, use `-c sandbox_mode="danger-full-access"`, `-c approval_policy="never"` and enable the shell. Keep `--ignore-user-config`, model and effort, the explicit MCP configuration and the session from the worker. In coding mode, add `--cd <DIR>` before the `resume` subcommand to set the Codex working root even when `.cmd` runs from a UNC path. Pass each argument separately through `Command`. The prompt still goes through stdin. Verify `.cmd` and `.exe` with fixtures, and UNC with the real CLI in Task 5. If the CLI reports a missing flag or rejects a required setting, show `codex_incompatible`. If the CLI is missing, the model cache is empty or the CLI asks for sign-in, return the matching code. Never fall back to another permission mode or to Claude for a coding turn. [Codex CLI reference](https://developers.openai.com/codex/cli/reference)
- [ ] **Update `Codex::parse(&self, line: &str, state: &mut Parse) -> Vec<Value>`.** Emit a step on `item.started` and update the same ID on `item.completed`. Map `aggregated_output` to `text` and `exit_code` to `exitCode`. A command succeeds only when its status is `completed` and its exit code is 0. If a file change has only `item.completed`, emit `tool` right before `tool_result`. Use `clip` to limit output to 400 bytes and paths and commands to 300 bytes per field, with at most 32 paths per event. Check Unicode at the cut boundary and keep the current MCP conversion. [Codex event types](https://github.com/openai/codex/blob/main/codex-rs/exec/src/exec_events.rs)
- [ ] **Run the passing tests.** `cargo +stable-x86_64-pc-windows-gnu test --locked --test chat` and `cargo +stable-x86_64-pc-windows-gnu test --locked --bin ewer-browser`. Expect both the coding fixtures and the Claude chat tests to pass.
- [ ] **Commit.** Stage the Task 2 files and run `git commit -m "feat: run Codex turns in validated workspaces"`.

### Task 3: Synchronize workspaces, chat and the lock across panels

**Files:** Modify `extension/chat.js` (`load`, `save`, `act`, `chatStatus`, `chatEvent`, the chat port handler), `extension/worker.js` (`setupChat`, `start`, `setStatus`). Create `tests/workspace-worker.test.mjs`.

**Interfaces**

- `chrome.storage.local` holds `workspaces: Workspace[]` with `Workspace = {id, name, path, identity}`. `chat.workspaceId` is an ID or `null`. The `state` snapshot adds `{workspaces, workspaceSupported, workspaceError, workspaceIssue, workspacePending}`. `workspaceError` is the blocking error of the active workspace. `workspaceIssue` is the latest action error message. Both fields are `{code,message} | null`. `workspacePending` is `null | "pick" | "validate" | "switch" | "confirm"`.
- The chat port accepts `{action:"workspace.pick", replaceId?}`, `{action:"workspace.select"|"workspace.remove", id}` and `{action:"workspace.confirm", token, accept}`. The panel that started the action receives `{type:"workspace_confirmation",token,workspaceId,action:"switch"|"remove"}`. `workspaceId:null` means browser mode. Closing the panel while a confirmation waits counts as cancel. `new`, `send`, `stop`, `settings` and `connect` use their current paths.
- `chatStatus(connected, capabilities = {}, detail = "")`, `chatEvent(id, event, turnId)`, `workspaceResult(packet)`, `isActiveTurn(chatId, turnId) -> boolean`. `setupChat` keeps receiving `context`, `end`, `connected`, `post`, `connect`. `post(packet) -> boolean` reports whether the packet reached the current native port.

- [ ] **Write failing tests.** With `node:test`, install a fake `globalThis.chrome` before importing the entry point. Each test uses a new worker and fake ports with `emit` for `onConnect`, `onMessage` and `onDisconnect`. The fake store records each `set`, and holds or rejects calls with a deferred Promise as the test needs. Reuse `setupChat` and `chatStatus` to test through the port, with `end` and `post` as spies. Prefix test names with `workspace state` and pin these cases with assertions.

```js
assert.equal(legacyState.chat.workspaceId, null);
assert.equal(oldHostSends[0].agent, 'claude');
assert.equal(oldHostState.workspaceSupported, false);
assert.equal(pickRequests.length, 1); // two panels pick at the same time
assert.deepEqual(afterCancel.workspaces, beforeCancel.workspaces);
assert.equal(afterAlias.workspaces.length, 1);
assert.equal(afterSameName.workspaces.filter(w => w.name === 'storefront').length, 2);
assert.equal(afterDecline.chat.id, beforeConfirm.chat.id);
assert.equal(afterDecline.workspaces.length, beforePick.workspaces.length + 1);
assert.notEqual(afterSwitch.chat.id, beforeConfirm.chat.id);
assert.equal(afterSwitch.chat.session, null);
assert.deepEqual(endedChats, [beforeConfirm.chat.id]);
assert.equal(afterFailedWrite.chat.workspaceId, savedWorkspaceId);
assert.equal(afterFailedWrite.workspaceIssue.code, 'storage');
assert.equal(durableChatAfterQueuedSave.workspaceId, savedWorkspaceId);
assert.equal(afterReload.chat.workspaceId, savedWorkspaceId);
assert.equal(afterDisconnect.workspacePending, null);
assert.equal(afterDisconnect.chat.messages.find(m => m.id === 'step1').state, 'error');
assert.equal(sendPackets.length, 1); // two panels send in the same turn
assert.equal(afterStaleEnd.chat.running, true);
assert.equal(afterActiveRemoval.chat.workspaceId, null);
```

- [ ] **Run the failing tests.** `node --test --test-name-pattern='workspace state' tests/workspace-worker.test.mjs`. Expect missing snapshot fields or actions, or wrong `set` and `send` counts.
- [ ] **Implement state loading and writing in `extension/chat.js`.** `load()` shares one Promise and loads `chat` and `workspaces`. Finalize any `running` step saved from the previous session. Use one write queue for the debounced chat save and workspace mutations. For a mutation, build the next snapshot when its turn in the queue comes, write `{workspaces, chat}` in one `set`, then apply it to the running state and broadcast. The debounced write reads the current snapshot when it executes and still trims to 300 messages. On a write error, keep the old selection, show `storage`, release the lock and keep the queue usable. Call `endChat` only after the storage commit succeeds, and finish it before releasing the chat switch lock.
- [ ] **Implement select, reselect, remove and chat switching in `act(request, port) -> Promise<void>`.** Reserve the lock synchronously before waiting on I/O. Merge by `identity`, assign `id` with `crypto.randomUUID()` and `name` from the last path segment (use the root when needed). Save a new entry once a valid folder is found. When selecting a saved entry, validate the path and identity before switching. Switch at once for an empty chat. For a chat with messages, send a confirmation keyed by port and token, and keep the saved entry if the user cancels. Reselecting the same identity updates the path of the same ID and keeps the session. Reselecting a different identity goes through a chat switch and keeps the old entry until the user removes it. Removing the active entry goes through a confirmation to browser mode and commits the removal and the switch together. In coding mode, `new` keeps the workspace, creates a new chat ID and sets the session to `null`. Block workspace mutations from every port during a turn, pick, validation or confirmation.
- [ ] **Implement connection and turn lifecycle.** `start()` routes `ready.capabilities`, `workspace_result` and `chat_event` before MCP dispatch and drops packets from an old native port. `workspaceResult` applies only when the request ID matches. On reconnect, validate the selected workspace, reload the agent list and check the capability before sending a workspace. In coding mode, lock the agent to `codex` and block sending when the CLI is not ready or the workspace has an error. `send` reserves the turn before any await, `stop` uses the same turn ID, and `chatEvent` checks the chat and turn before editing the log. Stay compatible with old hosts by making `turnId` optional in browser mode, because an old host returns only the chat ID. On disconnect, release pending state and finalize tools the same way as `end`. A workspace error from the host blocks new turns until the user reselects, switches or removes the workspace. Save each step's terminal state and show host and storage errors in every panel.
- [ ] **Run the passing tests.** `node --test tests/workspace-worker.test.mjs`. Expect a pass that covers canceled confirmation, `new` keeping the workspace, save errors, reconnect, stop, stale packets and both identity branches of reselection.
- [ ] **Commit.** Stage the Task 3 files and run `git commit -m "feat: coordinate workspace chat state in the worker"`.

### Task 4: Pin the tab by sending window and limit it per turn

**Files:** Modify `extension/worker.js` (`chatContext`, `dispatch`, `run`, tab listeners), `extension/chat.js` (send and port target), `src/main.rs` (`client`, `mcp`, `dispatch`), `src/bridge.rs`, `tests/workspace-worker.test.mjs` and `tests/native.rs`.

**Interfaces**

- `Target = {tabId: number | null, url: string | null, status: "ready"|"unsupported"|"closed"|"owned"|"unavailable"}`. `resolveChatTarget(chatId, windowId) -> Promise<Target>` uses the active tab of that window. `chatContext(chatId, target) -> Promise<{context:string,target:Target}>` checks the captured tab again by ID and builds context with the owned handle. Coding requires a valid `windowId`. Browser chat keeps the focused-window fallback for an old caller that omits `windowId`.
- A port sends `{action:"target.watch",windowId}` and receives `{type:"target", target}` for its own window. The worker adds `chat.turnTarget: Target | null` to the snapshot during a turn. `mcp()` sends `params.turnId` when the environment has `EWER_BROWSER_TURN`. `Chrome::call_for_turn(&self, session: &str, turn_id: Option<&str>, name: &str, args: &Value) -> wire::Result<Value>` adds `turnId` to the native call when present. `Chrome::call` forwards with `None`.

- [ ] **Write failing tests.** Add a `workspace target` group that runs the real worker against a fake Chrome with two windows and tabs with the same URL. Hold `tabs.get` with a deferred Promise to change the active tab or close it after the worker chose the ID. Add `workspace_mcp_forwards_turn_id` to `tests/native.rs`, based on the existing test that connects an MCP client to a chat.

```js
assert.equal(panelA.lastTarget.tabId, 11);
assert.equal(panelB.lastTarget.tabId, 22);
assert.equal(sentTurnTarget.tabId, 22);
assert.match(sentContext, /handle-22.*the user's current tab/);
assert.equal(closedTurnTarget.status, 'closed');
assert.equal(closedTurnPackets.length, 1);
assert.equal(ownedTarget.status, 'owned');
assert.equal(unsupportedTarget.status, 'unsupported');
assert.equal(staleToolResult.isError, true);
assert.equal(browserActionsForStaleTurn.length, 0);
```

```rust
assert_eq!(native_call["session"], "chat-c1");
assert_eq!(native_call["turnId"], "turn1");
```

- [ ] **Run the failing tests.** `node --test --test-name-pattern='workspace target' tests/workspace-worker.test.mjs` and `cargo +stable-x86_64-pc-windows-gnu test --test native workspace_mcp_forwards_turn_id`. Expect the wrong target for a window or a missing turn ID.
- [ ] **Implement per-window targets.** When a send arrives, start reading the sending window's active tab and keep that result for the same request. Do not read the active tab again after later awaits. In `chatContext`, call `tabs.get` with the captured ID, check window, protocol and ownership, and use the existing `adopt` when allowed. Scope the `the user's current tab` marker to the ID captured at send time. When the tab is closed, owned by another session or unsupported, return the status and still send the coding request. Never grant a replacement tab by URL. Update each panel's preview when the active tab, URL, window, ownership or tab existence changes. During a turn, the panel reads `turnTarget` so it keeps showing the turn's target.
- [ ] **Pass `turnId` through MCP.** Keep the `ewer/chat` handshake and the current token and port. `client` validates the optional ID and `dispatch` uses `call_for_turn`. The worker checks `isActiveTurn` for packets with a turn ID both on receipt and when they leave the queue. It rejects an old tool call before the call can rebuild a browser session. After `endChat`, old handles are invalid. In `run`, check that the current owner is the requesting session and handle before acting, and keep the existing abort and release behavior.
- [ ] **Run the passing tests.** `node --test tests/workspace-worker.test.mjs` and `cargo +stable-x86_64-pc-windows-gnu test --locked --test native`. Expect passes for standalone MCP, the old chat MCP and the tab switch and tab loss cases.
- [ ] **Commit.** Stage the Task 4 files and run `git commit -m "feat: pin coding turns to their Chrome target"`.

### Task 5: Finish the UI and run Windows acceptance

**Files:** Modify `extension/panel.html`, `extension/panel.css`, `extension/panel.js`, `verify-chat.mjs`, `README.md`. Add `extension/fonts/Geist.woff2` and `extension/fonts/IBMPlexMono-Regular.woff2` with `extension/fonts/Geist-OFL.txt` and `extension/fonts/IBM-Plex-OFL.txt`. `deployment.ps1` already copies the whole `extension/` tree.

**Interfaces**

- `renderWorkspace(state) -> void` builds `#workspace`, `#workspace-list`, `#workspace-status` and `#workspace-confirm`. `renderTarget(target) -> void` builds `#target-tab`. `renderStep(tool) -> HTMLDetailsElement` keeps the old template and supports the Task 2 `command_execution` and `file_change` steps. `verify-chat.mjs` keeps its current browser chat run and adds `--workspace-ui` to drive the UI with fixture state through the panel handlers.

- [ ] **Write failing tests.** Use the existing CDP harness with `--workspace-ui`. Load the panel directly from the extension under a temporary profile, deliver snapshots and confirmations through `onMessage`, and send real keys over CDP to open the list and dialog. Use two `storefront` entries with different paths, a running turn and a finalized error, then check the DOM.

```js
assert.equal(await evaluate(panel, 'document.querySelector("#input").disabled'), false);
assert.equal(await evaluate(panel, 'document.querySelector("#workspace-status").textContent'), 'Toàn quyền CLI · Không hỏi duyệt');
assert.equal(await evaluate(panel, 'document.querySelector("#new").disabled'), true); // coding is running
assert.match(await evaluate(panel, 'document.querySelector("#target-tab").innerText'), /localhost:3000\/login/);
assert.match(await text(), /src\/login\.js/);
assert.match(await text(), /npm test/);
assert.match(await text(), /7/); // exit code when the command details are open
assert.equal(await evaluate(panel, 'document.querySelector("#workspace-confirm").open'), false); // Escape
```

- [ ] **Run the failing tests.** Point `EWER_BROWSER_TEST_EXTENSION` at the checkout's `extension` and run `node verify-chat.mjs --workspace-ui` with the harness's Chromium fixture. Expect missing selectors or new states.
- [ ] **Implement `renderWorkspace` and `renderTarget`.** Put the **Workspace** row after settings and **Tab đích** (target tab) right above the composer. Use `chrome.windows.getCurrent()` to register `target.watch` again on each new port. With no selection, the row shows **Thêm thư mục** (add folder). The composer stays usable while the host is connected on the **Chưa chọn workspace** (no workspace selected) board. The list uses native buttons with name, path, active or error state, icons with accessible names and keyboard navigation. The native dialog has initial focus, closes on Escape and returns focus. Show **Chọn lại thư mục** (select folder again), **Bỏ khỏi danh sách** (remove from list) and **Mở chat mới** (open new chat) in the matching flows. Display old host, Codex missing, not ready or incompatible, workspace errors and save errors. `submit()` and `renderControls()` use the same lock conditions, including Enter and chips. In coding mode, lock **Mới** (new) while a turn or workspace action runs, and keep **Dừng** (stop) available during a turn.
- [ ] **Implement `renderStep` and the look.** Reuse the `details` list, keep receive order, show each command and exit code with its output, show paths and change kinds, and keep MCP, agent and error events on the same timeline. Use `textContent` for paths, commands and output. Put the dark tokens in `panel.css`, use one SVG icon set and `@font-face` with local assets and fallbacks, and keep the spec's radius and border sizes. Compare the layout with Penpot **New File 2** / **Browser Kernel · Workspace Coding**. Follow the spec's theme and composer states where a local image export differs in color or locks the composer. Check the panel at 376 px and at a narrow 320 px with long paths, visible focus and no horizontal overflow. [Geist](https://github.com/vercel/geist-font) · [IBM Plex](https://github.com/IBM/plex)
- [ ] **Write acceptance instructions in `README.md`.** Update the description of permissions and cwd for both modes, and explain how to prepare a signed-in Codex, the current host and a test `storefront` with a running dev server. Record the steps and expected results from the acceptance table below.
- [ ] **Run the passing tests.** `node --test tests/workspace-worker.test.mjs`, `node verify-chat.mjs --workspace-ui`, `cargo +stable-x86_64-pc-windows-gnu test --locked`, `cargo +stable-x86_64-pc-windows-gnu build --release --locked --target x86_64-pc-windows-gnu`. Expect passing tests, exit code 0 and a release `ewer-browser.exe`. With the release host installed and Claude signed in, also run `node verify-chat.mjs` to check the real browser chat path.
- [ ] **Run the acceptance below.** Record host and CLI versions, launcher type, results, and panel screenshots or test logs in the implementation report. Use the real CLI for the read, edit, test, MCP and Stop flows. Fixtures confirm only the contract.
- [ ] **Commit.** Stage the Task 5 files and run `git commit -m "feat: add workspace controls and coding activity in the panel"`.

## Windows acceptance

| Scenario | Pass condition |
| --- | --- |
| `storefront` with `http://localhost:3000/login` | Open the running dev server tab, then select the workspace. Ask the agent to fix the sign-in button, run the test suite and check the page. Files change in `storefront`, tests report results and MCP acts on the correct tab. Log details open in receive order. No per-command approval prompt appears. Send one more turn to confirm resume in the same chat. |
| Two panels in two windows | Same chat, list and progress. Separate tab previews even with the same URL. Switching tabs after sending keeps the old target. Only one turn is accepted when both send at once. Closing and reopening a panel and restarting the worker load the correct chat and workspace. |
| Picker and chat switching | Add, cancel, reselect an alias or junction, save two folders with the same name and remove an entry. One picker per profile. With messages present, **Mở chat mới** asks for confirmation. Canceling the confirmation keeps the new entry in the list. Switching or removing the active entry creates a new ID, sets the session to `null` and returns control of the old tabs. The folder stays on disk after removal. |
| Error recovery | Move a folder, replace it with a folder of the same name, disconnect SMB or use an ACL fixture that denies listing. The correct reason appears. The workspace stays in the list, send is blocked while the error is known and reselection recovers. Canceling the picker or disconnecting the host during a request or turn releases the action and finalizes running steps. |
| Launcher and Stop | Try the Codex `.exe` and `.cmd` with a folder that has spaces and Unicode. Try UNC with both, and check the cwd inside the CLI command and the location of edited files. Click **Dừng** during a command with child processes, confirm the whole tree stops and the next turn sends. |
| Backward compatibility | A profile with no workspace sends Claude and Codex browser chat. An old host shows an update message for workspaces while browser chat still runs. A missing, signed-out or incompatible Codex shows a specific message. |
