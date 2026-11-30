# Workspace coding in Ewer Browser

## Goal

The user picks a project folder in the side panel, gives the agent a task and follows the results in Chrome. One turn can read and edit code, run build or test commands, and then operate a Chrome tab the user chose. The repository and the CLI run on the user's Windows machine.

The main acceptance scenario is to open the `storefront` repository, switch to the `localhost:3000/login` tab, then ask the agent to fix the sign-in button, run the tests and check the page again. The panel shows the edited files, test results and browser actions in one log.

## Approach

1. **Use the CLI's built-in coding tools together with the Ewer Browser MCP server.** The Rust host sets the working directory for Codex. Codex keeps using the current MCP server to interact with Chrome and streams events through the existing adapter. The MVP uses this approach because it reuses the current CLI launch, session resume, turn stop and tab control.
2. **Add coding tools to the Rust host through MCP.** The host would provide file operations, patching and command execution to each CLI. This gives all adapters one tool interface, but the project would have to build and maintain command execution, file operations and process management.

The MVP supports Codex on Windows. The existing browser chat mode keeps working when no workspace is selected, including Claude Code with browser tools. When a workspace is selected for coding, the panel uses Codex and explains the problem if the CLI is not installed or not ready. The MVP covers chat, the activity log and tab integration. A code editor, a file tree, an interactive terminal, per-workspace chat history and long-running dev server management are out of scope. The browser acceptance scenario uses a dev server tab that is already running.

## Panel interface

The reference prototype is the **Browser Kernel · Workspace Coding** page in the Penpot file **New File 2**. It uses a dark enterprise theme with a navy charcoal background, a cool blue accent, one set of vector icons, Geist for the interface and IBM Plex Mono for paths, commands and terminal output. Controls have a corner radius of 11 to 14 px, menus and dialogs 16 px, and borders are 0.75 px.

- The **Workspace** row sits below **Agent / Model / Thinking**. With no folder selected, the panel shows that state and the **Thêm thư mục** (add folder) button. The message box stays enabled for browser chat when the host is connected. The **Chưa chọn workspace** (no workspace selected) board needs this update, because the prototype shows a locked message box there. After a selection, the row shows the workspace name and the label **Toàn quyền CLI · Không hỏi duyệt** (full CLI access, no approval prompts).
- The workspace list shows each name, path, the active entry and any error state. **Bỏ khỏi danh sách** (remove from list) removes only the saved entry. Paths tell apart entries with the same name. Icon buttons have accessible labels, states have text, and the list works from the keyboard.
- **Tab đích** (target tab) sits directly above the message box. The panel shows the URL of the selected HTTP or HTTPS tab in the panel's window. The user changes the target by switching Chrome tabs before sending. If the tab cannot be operated, is closed or belongs to another session, the panel reports the state and still sends the coding request. A sent turn keeps the target tab from the moment of sending and prefers that tab when the request concerns the page. Tabs already granted to the chat, and tabs opened at the user's request, keep following the Ewer Browser ownership rules.
- The log shows events in the order received: edited files, commands and results, browser activity, errors and agent replies. The user can open the details of a step. The **Dừng** (stop) button works while the agent runs. Selecting, adding and removing workspaces is locked while a turn or a dialog is in progress, so panels cannot overlap actions. In a coding chat, the **Mới** (new) button is also locked until the turn ends or is stopped.

## Workspace selection and chat switching

1. The panel sends the **Thêm thư mục** event to the service worker over the chat port, which already checks the sender. The worker sends a request with an ID over Native Messaging. Open only one picker per profile at a time.
2. The host opens a Windows `IFileDialog` with `FOS_PICKFOLDERS` and `FOS_FORCEFILESYSTEM` on a separate UI thread, so the Native Messaging read loop keeps running. The host returns `selected`, `cancelled` or `error` with the request ID. Canceling the picker leaves the state unchanged. A disconnect clears the waiting state, and the panel lets the user reconnect and try again.
3. The host validates the folder and returns a display path and a normalized identity. The worker merges duplicate entries. If the chat is empty, the new valid workspace applies at once. If the chat has content, the panel asks the user to choose **Mở chat mới** (open new chat) in that workspace before changing context. A successful add stays in the list even if the user cancels the switch.
4. When the workspace changes, the worker creates a new chat ID, drops the previous chat's CLI session ID and ends the previous chat's tab control with `endChat`. The **Mới** button also opens a new chat but keeps the selected workspace. Removing the active workspace first switches the chat to browser mode in the same way, then removes the entry.

## State, errors and panel synchronization

- Only the service worker updates the workspace list and the open chat. It uses `chrome.storage.local` with a separate key for the list. Each entry has `id`, `name`, `path` and a folder identity validated by the host. The chat stores `workspaceId` or `null`, along with the agent, session and history as before. Save related list and chat changes in one write before broadcasting. Coordinate this write with the periodic chat save, so an old snapshot cannot overwrite a workspace that just changed. Keep the list of all workspaces and one open chat per Chrome profile.
- All panels in a profile receive the same workspace, chat and progress. Before sending, each panel takes the target tab from its own window. Two panels that send at the same time start only one turn. When a panel reopens or the worker restarts, the worker loads the saved state and publishes a new snapshot. Late events from an old turn, chat or connection are ignored. Chats created before this feature load with `workspaceId = null`.
- The host checks the folder when it is added and again right before it spawns the CLI. It distinguishes a missing folder, a path that points to a file, denied access and an unavailable drive or share. It normalizes paths the way Windows identifies folders, to merge differences in separators, filesystem casing and junction paths. The display path stays readable. Paths and process arguments are passed separately to support spaces, Unicode and network paths.
- If the current workspace becomes inaccessible, keep the entry so the user can choose **Chọn lại thư mục** (select folder again) or **Bỏ khỏi danh sách**, and block coding turns. If the new path points to a different project, open a new chat. The host announces workspace support when it connects. With an old host, the panel says coding needs an update, and browser chat stays connected. State save errors and disconnects must appear in the panel, so the user knows the choice was not applied.

## Codex execution and Chrome tabs

- `src/chat.rs` keeps owning the CLI process lifecycle. When a turn with a workspace is sent, the host validates the path again and passes it to `Command::current_dir`. The internal configuration folder and `mcp.json` stay in the Ewer Browser location. The host's own working directory does not change. Verify CLI launches through both `.exe` and `.cmd` on Windows.
- For a coding session, the adapter runs Codex with full CLI permissions and skips per-action approval by default. The panel shows no approval dialog for commands, file reads or file writes. The workspace sets the working directory and the chat context. **The CLI's effective permissions are those of the Windows account that runs the host**, so the CLI can access files outside the workspace within those permissions. The host and the CLI run under the current account.
- An explicit MCP configuration keeps routing browser commands to the correct chat and profile. Web content and command output are treated as data. Only a user request in the panel starts a coding turn. Tabs are bound to the current browser session and resolved by tab handle, never guessed from the URL.
- `src/agents.rs` turns Codex command and file change events into steps the user can open in the panel. Limit the output added to the chat with the existing truncation. When the CLI exits, the host fails, the connection drops or the user stops the turn, finalize step states and release the lock so the user can send again. Stopping uses the existing process tree termination.

## Acceptance

- Add a folder with the picker, cancel the picker, select the same folder again, select two folders with the same name, switch and remove workspaces. Also check paths with spaces or Unicode and folders opened through a Windows alias.
- Open two panels in one profile. Both show the same chat, workspace and progress. The target tab reflects the sending window. Closing and reopening a panel, and restarting the worker, load the correct state. Switching workspaces creates a new chat ID and does not reuse the old Codex session ID.
- After saving a workspace, move the folder, disconnect a network drive or revoke access. The panel reports the state, blocks coding turns and allows reselection. Canceling a dialog or disconnecting the host during a request leaves the panel usable.
- On Windows, complete the main scenario with the real CLI and an open dev server tab. Confirm that reads, writes and test runs need no per-command approval. The log shows file changes, test results and actions on the tab that was sent. **Dừng** ends the turn and its child processes.
- Browser chat still sends without a workspace. An old host or an incompatible CLI shows a specific message. During implementation, build on the existing native and chat tests and add focused checks for new flows the tests do not cover.
