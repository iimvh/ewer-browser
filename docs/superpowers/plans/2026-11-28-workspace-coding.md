# Workspace Coding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cho phép người dùng chọn workspace Windows, giao việc coding cho Codex và theo dõi sửa file, chạy test và kiểm tra tab Chrome trong cùng lượt.

**Architecture:** Rust host chọn và xác thực thư mục, khởi chạy CLI hiện có và chuyển sự kiện qua Native Messaging. Service worker sở hữu chat, workspace và khóa dùng chung theo profile, còn panel cung cấp cửa sổ gửi để worker chốt tab theo handle. Các task triển khai lần lượt theo contract host → worker → panel.

**Tech Stack:** Rust 2021, Win32 COM, Chrome Manifest V3, JavaScript, Codex CLI JSONL, Native Messaging và Browser Kernel MCP.

**Spec:** [2026-11-28-workspace-coding-design.md](../specs/2026-11-28-workspace-coding-design.md)

## Global Constraints

- “MVP hỗ trợ Codex trên Windows.” Giữ `minimum_chrome_version: "125"` theo manifest hiện tại.
- “Chế độ chat trình duyệt hiện tại vẫn dùng được khi chưa chọn workspace, bao gồm Claude Code với công cụ trình duyệt.” Native host cũ vẫn phục vụ chế độ này.
- “Quyền hiệu lực của CLI là quyền tài khoản Windows đang chạy host”. Nhãn panel là **Toàn quyền CLI · Không hỏi duyệt**. Host và CLI chạy dưới tài khoản hiện tại.
- “Giữ danh sách mọi workspace và một chat đang mở theo profile Chrome.” Chat cũ được nạp với `workspaceId = null`.
- “Chỉ mở một picker mỗi profile trong một thời điểm.” Picker dùng `IFileDialog`, `FOS_PICKFOLDERS` và `FOS_FORCEFILESYSTEM`.
- “Chỉ yêu cầu từ người dùng trong panel mới khởi chạy lượt coding.” Nội dung trang và đầu ra lệnh là dữ liệu. Giữ MCP tường minh và quyền sở hữu tab hiện có.
- Giữ cấu hình nội bộ và `mcp.json` trong thư mục Browser Kernel. Working directory của host giữ nguyên.
- Phạm vi gồm chat, nhật ký hoạt động và tích hợp tab với dev server chạy sẵn. Trình soạn thảo, cây file, terminal tương tác, lịch sử theo workspace và quản lý dev server dài hạn nằm ngoài MVP.
- Panel dùng nền xanh than, điểm nhấn xanh lạnh, icon vector, Geist cho giao diện và IBM Plex Mono cho đường dẫn, lệnh và đầu ra. Control bo 11–14 px, menu/dialog bo 16 px, viền 0,75 px.

## Review Focus

- Tab gửi đóng trong khi worker đang chờ dựng context. Vẫn chạy coding và giữ trạng thái tab đã đóng, kể cả khi có tab khác cùng URL (Task 4).
- Một lượt cũ gửi `end` hoặc gọi MCP sau khi lượt tiếp theo đã bắt đầu. Lượt mới giữ khóa và tab của mình (Tasks 3–4).
- Thư mục bị thay thế bằng thư mục khác ở cùng đường dẫn. Host báo cần chọn lại trước khi chạy trong dự án thay thế (Task 2).
- Ghi lưu workspace thất bại trong lúc một snapshot chat đã xếp hàng. Các panel giữ workspace cũ và nhận lỗi (Task 3).
- Hai thư mục khác nhau chỉ khác casing trên filesystem phân biệt hoa thường. Danh sách giữ cả hai (Task 1).

---

## Bản đồ tệp

| Tệp | Trách nhiệm |
| --- | --- |
| `src/workspace.rs`, `Cargo.toml`, `Cargo.lock` | Xác thực danh tính thư mục Win32, mở picker STA, thêm dependency Windows-only. |
| `src/main.rs`, `src/bridge.rs` | Phân tuyến Native Messaging và chuyển metadata lượt từ MCP đến Chrome. |
| `src/chat.rs`, `src/agents.rs` | Chọn chế độ CLI, kiểm tra trước spawn, dừng cây tiến trình và chuyển sự kiện. |
| `extension/chat.js` | Lưu và phát trạng thái, điều phối picker/chuyển chat/lượt. |
| `extension/worker.js` | Kết nối host, chốt tab theo cửa sổ và kiểm tra quyền truy cập bằng handle. |
| `extension/panel.html`, `extension/panel.css`, `extension/panel.js`, `extension/fonts/` | UI workspace, tab đích, chi tiết nhật ký và theme riêng của panel. |
| `tests/native.rs`, `tests/chat.rs`, `tests/workspace-worker.test.mjs`, `verify-chat.mjs`, `README.md` | Test host/worker, nghiệm thu Windows và hướng dẫn chạy. |

Chạy các lệnh tại gốc workspace bằng PowerShell với toolchain GNU như trong `package.ps1`. Thực hiện các bước commit trong checkout có Git. Checkout dùng để soạn plan hiện thiếu `.git`.

### Task 1 — Xác thực thư mục và mở picker Windows

**Files:** Tạo `src/workspace.rs`. Sửa `Cargo.toml`, `Cargo.lock`, `src/main.rs` (`host`) và `tests/native.rs`.

**Interfaces**

- `validate_dir(path: &Path) -> Result<Directory, WorkspaceError>`, với `Directory { path: PathBuf, identity: String }`. `WorkspaceError { code: &'static str, message: String }` dùng `not_found`, `not_directory`, `access_denied`, `unavailable` hoặc `workspace_error`.
- `pick_directory() -> Result<Option<Directory>, WorkspaceError>` dùng `None` cho người dùng hủy.
- `WorkspaceRequests::handle(&self, message: &Value)` nhận `{type:"workspace", action:"pick"|"validate", requestId, path?}`. `ready.capabilities.workspace = 1` trên Windows. Phản hồi `{type:"workspace_result", requestId, status:"selected", directory:{path,identity}}`, `{...,status:"cancelled"}` hoặc `{...,status:"error",error:{code,message}}`. `validate` dùng cùng cấu trúc phản hồi và yêu cầu `path` tuyệt đối.

- [ ] **Viết test đỏ.** Thêm unit test trong `src/workspace.rs` cho identity/lỗi/picker giả và integration test `workspace_validation_does_not_block_native_chat` trong `tests/native.rs`. Tạo thư mục tạm `Dự án có dấu`, file và đường dẫn thiếu. Với NTFS, thêm junction và fixture case-sensitive khi môi trường hỗ trợ, ghi rõ lý do skip nếu thiếu. Dùng picker giả chặn bằng channel trong unit test để điều khiển thời điểm trả về.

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

- [ ] **Chạy test đỏ.** `cargo +stable-x86_64-pc-windows-gnu test --bin browser-kernel workspace` và `cargo +stable-x86_64-pc-windows-gnu test --test native workspace_validation_does_not_block_native_chat`. Kỳ vọng thiếu module/contract workspace hoặc test không nhận được `workspace_result`.
- [ ] **Cài `validate_dir` và `pick_directory`.** Dùng crate `windows` trong target `cfg(windows)` và chỉ bật feature COM/Shell/filesystem cần dùng. Mở handle thư mục theo junction bằng `FILE_FLAG_BACKUP_SEMANTICS`, xác thực loại và quyền liệt kê, lấy volume serial + file ID bằng `FileIdInfo`. Nếu filesystem báo API ID không hỗ trợ, dùng đường dẫn đích chuẩn hóa do Windows trả về từ handle làm identity có prefix riêng. Giữ casing do filesystem trả về. Tách đường dẫn hiển thị khỏi identity. Đối với lỗi ambiguous như `ERROR_PATH_NOT_FOUND`, kiểm tra riêng root ổ đĩa/share để nhận diện root không khả dụng. STA dùng `FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR`, đọc `SIGDN_FILESYSPATH`, giải phóng COM đúng luồng và ánh xạ `ERROR_CANCELLED` sang `None`. [Common Item Dialog](https://learn.microsoft.com/en-us/windows/win32/shell/common-file-dialog) · [FILE_ID_INFO](https://learn.microsoft.com/windows/win32/api/winbase/ns-winbase-file_id_info)
- [ ] **Nối `WorkspaceRequests::handle`.** Dispatcher chuyển `type:"workspace"` tới service dùng `Chrome::notify`. Dùng guard giải phóng khóa picker sau mọi kết quả, trả `picker_busy` cho yêu cầu trùng và xử lý picker/validate ngoài reader loop. Host không hỗ trợ workspace bỏ capability. Test lỗi Win32 ánh xạ cả access denied và mạng không khả dụng.
- [ ] **Chạy test xanh.** `cargo +stable-x86_64-pc-windows-gnu test --locked --bin browser-kernel workspace` và `cargo +stable-x86_64-pc-windows-gnu test --locked --test native`. Kỳ vọng tất cả test đã chạy pass.
- [ ] **Commit.** Stage các tệp Task 1 và chạy `git commit -m "feat: add Windows workspace picker and validation"`.

### Task 2 — Chạy và dừng Codex trong workspace

**Files:** Sửa `src/chat.rs` (`Run`, `Chats::handle`, `Chats::send`), `src/agents.rs` (`Turn`, `Codex::command`, `Codex::parse`), `tests/chat.rs`.

**Interfaces**

- `Turn<'a>` thêm `workspace: Option<&'a Path>` và `turn_id: Option<&'a str>`. Send nhận `workspace?: {path,identity}` và `turnId?: string`. Stop nhận `turnId?: string`. `chat_event` trả `turnId` khi request có trường này. `agents` tiếp tục là sự kiện ngoài lượt.
- Lỗi có `event.code` thuộc mã Task 1 hoặc `identity_changed`, `codex_missing`, `codex_not_ready`, `codex_incompatible`. Các lỗi trước spawn vẫn phát `error` rồi `end`.
- Coding emit cùng schema `tool`/`tool_result` hiện có. Command dùng `name:"command_execution",input:{command}` và result có `ok,text,exitCode`. File dùng `name:"file_change",input:{changes:[{path,kind}]}`. Coding CLI truyền `BROWSER_KERNEL_TURN` vào MCP env cho Task 4.

- [ ] **Viết test đỏ.** Dùng fixture Codex `.cmd` như fixture Claude, thêm fixture `.exe` bằng `rustc` từ nguồn test nhỏ trong thư mục tạm. Cho fixture in cwd, argv đã lọc và stream JSONL giả. Cấp cache model tối thiểu trong env test `CODEX_HOME`. Kiểm thử lượt mới, resume trong cùng workspace, workspace bị thay thế (đổi tên thư mục cũ trước khi tạo thư mục mới) và dừng lượt có tiến trình con dùng chung pipe.

```rust
assert_eq!(fixture_cwd, workspace_path); // Dự án có dấu, cả .exe lẫn .cmd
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

- [ ] **Chạy test đỏ.** `cargo +stable-x86_64-pc-windows-gnu test --test chat codex_workspace` và `cargo +stable-x86_64-pc-windows-gnu test --bin browser-kernel codex_workspace`. Dùng prefix `codex_workspace` cho test mới. Kỳ vọng sai cwd, thiếu event coding hoặc thiếu lỗi có mã.
- [ ] **Cập nhật `Chats::send(&self, chat: &str, message: &Value) -> Result<(), TurnError>`.** Dùng `TurnError { code: Option<&'static str>, message: String }` để gửi mã workspace và giữ lỗi browser chỉ có message. Reserve run theo chat/turn trước validation bất đồng bộ để reader vẫn nhận Stop khi ổ mạng chậm. Hủy reservation trước spawn nếu đã Stop/disconnect. Chỉ dùng adapter `codex` khi có workspace, so identity Task 1 ngay trước spawn, dùng `Command::current_dir` với path đã xác thực. Giữ cwd nội bộ cho browser mode và resolve program thành đường dẫn tuyệt đối trước khi đổi cwd của child. Giữ cấu hình trong `mcp_config()` hiện có. Khi đợi child, poll `try_wait()` ngoài khoảng giữ lock dài để `Run::stop` gọi được `taskkill /T /F`, kể cả nếu CLI đã đóng stdout. Gửi đúng một `end` cho lượt đã nhận.
- [ ] **Cập nhật `Codex::command(&self, program: &Path, turn: &Turn) -> Command`.** Với workspace dùng `-c sandbox_mode="danger-full-access"`, `-c approval_policy="never"` và bật shell. Giữ `--ignore-user-config`, model/effort, MCP tường minh và session từ worker. Thêm `--cd <DIR>` trước subcommand `resume` trong coding mode để đặt working root của Codex cả khi `.cmd` chạy từ UNC. Mọi tham số được truyền riêng bằng `Command`; prompt vẫn đi qua stdin. Kiểm chứng `.cmd` và `.exe` bằng fixture, và UNC bằng CLI thật ở Task 5. Nếu CLI báo thiếu flag hoặc không hỗ trợ cấu hình bắt buộc, hiển thị `codex_incompatible`. Nếu CLI thiếu, cache model rỗng hoặc CLI báo cần đăng nhập, trả mã tương ứng. Không fallback sang chế độ quyền khác hoặc Claude cho lượt coding. [Codex CLI reference](https://developers.openai.com/codex/cli/reference)
- [ ] **Cập nhật `Codex::parse(&self, line: &str, state: &mut Parse) -> Vec<Value>`.** Phát bước từ `item.started` và cập nhật cùng ID từ `item.completed`. Ánh xạ `aggregated_output` sang `text`, `exit_code` sang `exitCode`. Command chỉ thành công khi status là `completed` và exit code là 0. Nếu file chỉ có `item.completed`, phát `tool` ngay trước `tool_result`. Dùng `clip` giới hạn output 400 byte và đường dẫn/lệnh 300 byte mỗi trường, tối đa 32 đường dẫn mỗi event. Kiểm tra Unicode ở biên cắt và giữ nguyên chuyển đổi MCP hiện tại. [Codex event types](https://github.com/openai/codex/blob/main/codex-rs/exec/src/exec_events.rs)
- [ ] **Chạy test xanh.** `cargo +stable-x86_64-pc-windows-gnu test --locked --test chat` và `cargo +stable-x86_64-pc-windows-gnu test --locked --bin browser-kernel`. Kỳ vọng cả fixture coding lẫn chat Claude pass.
- [ ] **Commit.** Stage các tệp Task 2 và chạy `git commit -m "feat: run Codex turns in validated workspaces"`.

### Task 3 — Đồng bộ workspace, chat và khóa giữa các panel

**Files:** Sửa `extension/chat.js` (`load`, `save`, `act`, `chatStatus`, `chatEvent`, handler chat port), `extension/worker.js` (`setupChat`, `start`, `setStatus`). Tạo `tests/workspace-worker.test.mjs`.

**Interfaces**

- `chrome.storage.local` có `workspaces: Workspace[]` với `Workspace = {id, name, path, identity}`. `chat.workspaceId` là ID hoặc `null`. Snapshot `state` có thêm `{workspaces, workspaceSupported, workspaceError, workspaceIssue, workspacePending}`. `workspaceError` là lỗi chặn của workspace đang dùng. `workspaceIssue` là thông báo lỗi thao tác gần nhất. Hai trường dùng `{code,message} | null`. `workspacePending` là `null | "pick" | "validate" | "switch" | "confirm"`.
- Chat port nhận `{action:"workspace.pick", replaceId?}`, `{action:"workspace.select"|"workspace.remove", id}` và `{action:"workspace.confirm", token, accept}`. Panel khởi tạo thao tác nhận `{type:"workspace_confirmation",token,workspaceId,action:"switch"|"remove"}`. `workspaceId:null` là đích browser mode. Panel đóng trong lúc chờ xác nhận tương đương hủy. Cho `new`, `send`, `stop`, `settings` và `connect` dùng đường hiện có.
- `chatStatus(connected, capabilities = {}, detail = "")`, `chatEvent(id, event, turnId)`, `workspaceResult(packet)`, `isActiveTurn(chatId, turnId) -> boolean`. `setupChat` tiếp tục nhận `context`, `end`, `connected`, `post`, `connect`. `post(packet) -> boolean` báo đã chuyển cho native port hiện tại.

- [ ] **Viết test đỏ.** Với `node:test`, cài `globalThis.chrome` giả trước khi import entry point. Mỗi test dùng worker mới và port giả có `emit` cho `onConnect`, `onMessage`, `onDisconnect`. Store giả ghi lại từng `set`, giữ lời gọi bằng deferred Promise hoặc từ chối theo test. Tái sử dụng `setupChat` và `chatStatus` để kiểm thử qua port, với `end` và `post` là spies. Đặt tên test có prefix `workspace state` và pin các case sau bằng assert.

```js
assert.equal(legacyState.chat.workspaceId, null);
assert.equal(oldHostSends[0].agent, 'claude');
assert.equal(oldHostState.workspaceSupported, false);
assert.equal(pickRequests.length, 1); // hai panel chọn cùng lúc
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
assert.equal(sendPackets.length, 1); // hai panel gửi trong cùng lượt
assert.equal(afterStaleEnd.chat.running, true);
assert.equal(afterActiveRemoval.chat.workspaceId, null);
```

- [ ] **Chạy test đỏ.** `node --test --test-name-pattern='workspace state' tests/workspace-worker.test.mjs`. Kỳ vọng thiếu snapshot/action mới hoặc sai số lần `set`/`send`.
- [ ] **Cài load và ghi trạng thái trong `extension/chat.js`.** `load()` dùng chung một Promise và nạp `chat` cùng `workspaces`. Chốt bước `running` còn lưu từ phiên trước. Dùng một hàng đợi ghi cho lưu chat debounce và mutation workspace. Với mutation, dựng snapshot kế tiếp khi đến lượt, ghi `{workspaces, chat}` trong một `set`, rồi mới áp dụng vào state chạy và broadcast. Lượt ghi debounce đọc snapshot hiện hành tại lúc thực thi, trim còn 300 message như hiện tại. Khi write lỗi, giữ lựa chọn cũ, hiện `storage`, giải phóng khóa và giữ hàng đợi dùng được. Chỉ `endChat` sau khi commit storage thành công và hoàn tất trước khi bỏ khóa chuyển chat.
- [ ] **Cài chọn, chọn lại, gỡ và chuyển chat trong `act(request, port) -> Promise<void>`.** Reserve khóa đồng bộ trước khi đợi I/O. Gộp theo `identity`, gán `id` qua `crypto.randomUUID()` và `name` theo đoạn cuối path (dùng root khi cần). Lưu mục mới khi tìm thấy thư mục hợp lệ. Khi chọn mục đã lưu, validate path và identity trước khi chuyển. Chuyển ngay với chat trống; với chat có message, gửi confirmation theo port/token, giữ mục đã lưu nếu hủy. Chọn lại cùng identity cập nhật path của cùng ID và giữ session. Chọn lại khác identity đi qua chuyển chat và giữ mục cũ cho đến khi người dùng gỡ. Gỡ mục đang dùng đi qua xác nhận sang browser mode và commit gỡ/chuyển cùng nhau. `new` trong coding giữ workspace, tạo chat ID mới và session `null`. Chặn mutation workspace cho mọi port khi đang có lượt, picker, validate hoặc confirmation.
- [ ] **Cài kết nối và vòng đời lượt.** `start()` phân tuyến `ready.capabilities`, `workspace_result` và `chat_event` trước MCP dispatch, bỏ packet từ native port cũ. `workspaceResult` chỉ áp dụng khi request ID khớp. Khi mở lại kết nối, validate workspace đang chọn và nạp lại agent list, kiểm tra capability trước khi gửi workspace. Trong coding khóa agent ở `codex` và chặn gửi khi CLI chưa sẵn sàng hoặc workspace có lỗi. `send` reserve turn trước await, `stop` dùng cùng turn ID, `chatEvent` xác nhận chat/turn trước khi sửa nhật ký. Tương thích host cũ bằng `turnId` tùy chọn ở browser mode, vì host cũ chỉ trả chat ID. Khi disconnect, giải phóng pending và chạy cùng bước chốt tool như `end`. Lỗi workspace từ host chặn lượt mới cho tới khi chọn lại/đổi/gỡ. Lưu trạng thái terminal của bước và hiển thị lỗi host/storage cho mọi panel.
- [ ] **Chạy test xanh.** `node --test tests/workspace-worker.test.mjs`. Kỳ vọng pass, bao gồm confirmation hủy, `new` giữ workspace, lỗi lưu, reconnect, stop, stale packet và chọn lại cả hai nhánh identity.
- [ ] **Commit.** Stage các tệp Task 3 và chạy `git commit -m "feat: coordinate workspace chat state in the worker"`.

### Task 4 — Chốt tab theo cửa sổ gửi và giới hạn theo lượt

**Files:** Sửa `extension/worker.js` (`chatContext`, `dispatch`, `run`, tab listeners), `extension/chat.js` (send/port target), `src/main.rs` (`client`, `mcp`, `dispatch`), `src/bridge.rs` và `tests/workspace-worker.test.mjs`, `tests/native.rs`.

**Interfaces**

- `Target = {tabId: number | null, url: string | null, status: "ready"|"unsupported"|"closed"|"owned"|"unavailable"}`. `resolveChatTarget(chatId, windowId) -> Promise<Target>` dùng active tab của window đó. `chatContext(chatId, target) -> Promise<{context:string,target:Target}>` kiểm tra lại tab đã lấy theo ID và tạo context bằng handle sở hữu. Coding yêu cầu `windowId` hợp lệ. Browser chat giữ fallback cửa sổ đang focus nếu caller cũ thiếu `windowId`.
- Port gửi `{action:"target.watch",windowId}` và nhận `{type:"target", target}` riêng theo cửa sổ. Worker thêm `chat.turnTarget: Target | null` vào snapshot trong lượt. `mcp()` gửi `params.turnId` nếu env có `BROWSER_KERNEL_TURN`. `Chrome::call_for_turn(&self, session: &str, turn_id: Option<&str>, name: &str, args: &Value) -> wire::Result<Value>` thêm `turnId` vào native call khi có. `Chrome::call` chuyển tiếp với `None`.

- [ ] **Viết test đỏ.** Thêm nhóm `workspace target` trên worker thật với Chrome giả có hai cửa sổ và tab trùng URL. Giữ `tabs.get` bằng deferred Promise để đổi active tab hoặc đóng tab sau khi worker đã chọn ID. Thêm `workspace_mcp_forwards_turn_id` trong `tests/native.rs`, dựa trên test MCP client nối vào chat đã có.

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

- [ ] **Chạy test đỏ.** `node --test --test-name-pattern='workspace target' tests/workspace-worker.test.mjs` và `cargo +stable-x86_64-pc-windows-gnu test --test native workspace_mcp_forwards_turn_id`. Kỳ vọng không nhận được target đúng cửa sổ hoặc thiếu turn ID.
- [ ] **Cài target theo cửa sổ.** Khi nhận send, bắt đầu lấy active tab của cửa sổ gửi và giữ kết quả cho chính request đó, không lấy lại active tab sau các await. Trong `chatContext`, gọi `tabs.get` bằng ID đã chốt, xác nhận cửa sổ/protocol/ownership và dùng `adopt` hiện có nếu được phép. Scope marker `the user's current tab` theo ID tại thời điểm gửi. Khi tab đóng, thuộc session khác hoặc không hỗ trợ, trả status và vẫn gửi coding. Không cấp tab thay thế theo URL. Cập nhật preview riêng khi active tab, URL, cửa sổ, ownership hoặc sự tồn tại của tab đổi. Khi lượt chạy, panel đọc `turnTarget` để vẫn chỉ đúng đích của lượt.
- [ ] **Nối `turnId` qua MCP.** Giữ handshake `kernel/chat` và token/port hiện có. `client` xác thực ID tùy chọn, `dispatch` dùng `call_for_turn`. Worker kiểm tra `isActiveTurn` cho packet có turn ID cả lúc nhận và lúc ra khỏi queue. Tool call cũ bị từ chối trước khi có thể dựng lại browser session. Sau `endChat`, handle cũ mất hiệu lực. Trong `run`, kiểm tra owner hiện tại chính là session và handle đã yêu cầu trước thao tác, giữ cơ chế abort/release hiện có.
- [ ] **Chạy test xanh.** `node --test tests/workspace-worker.test.mjs` và `cargo +stable-x86_64-pc-windows-gnu test --locked --test native`. Kỳ vọng pass cả MCP độc lập, chat MCP cũ và các case đổi tab/mất tab.
- [ ] **Commit.** Stage các tệp Task 4 và chạy `git commit -m "feat: pin coding turns to their Chrome target"`.

### Task 5 — Hoàn thiện UI và chạy nghiệm thu Windows

**Files:** Sửa `extension/panel.html`, `extension/panel.css`, `extension/panel.js`, `verify-chat.mjs`, `README.md`. Thêm `extension/fonts/Geist.woff2`, `extension/fonts/IBMPlexMono-Regular.woff2` cùng `extension/fonts/Geist-OFL.txt` và `extension/fonts/IBM-Plex-OFL.txt`. `deployment.ps1` đã copy toàn bộ cây `extension/`.

**Interfaces**

- `renderWorkspace(state) -> void` dựng `#workspace`, `#workspace-list`, `#workspace-status` và `#workspace-confirm`. `renderTarget(target) -> void` dựng `#target-tab`. `renderStep(tool) -> HTMLDetailsElement` giữ mẫu cũ và hỗ trợ `command_execution`/`file_change` của Task 2. `verify-chat.mjs` giữ cách chạy browser chat hiện có và thêm `--workspace-ui` để chạy UI với state fixture qua handler panel.

- [ ] **Viết test đỏ.** Dùng CDP harness hiện có theo `--workspace-ui`. Nạp trực tiếp panel từ extension dưới profile tạm, đưa snapshot/confirmation bằng `onMessage` và dùng CDP phím thật để mở danh sách và dialog. Dùng hai mục `storefront` có path khác nhau, lượt chạy và lỗi đã chốt, rồi kiểm tra DOM.

```js
assert.equal(await evaluate(panel, 'document.querySelector("#input").disabled'), false);
assert.equal(await evaluate(panel, 'document.querySelector("#workspace-status").textContent'), 'Toàn quyền CLI · Không hỏi duyệt');
assert.equal(await evaluate(panel, 'document.querySelector("#new").disabled'), true); // coding đang chạy
assert.match(await evaluate(panel, 'document.querySelector("#target-tab").innerText'), /localhost:3000\/login/);
assert.match(await text(), /src\/login\.js/);
assert.match(await text(), /npm test/);
assert.match(await text(), /7/); // exit code khi mở chi tiết command
assert.equal(await evaluate(panel, 'document.querySelector("#workspace-confirm").open'), false); // Escape
```

- [ ] **Chạy test đỏ.** Trỏ `BROWSER_KERNEL_TEST_EXTENSION` vào `extension` của checkout và chạy `node verify-chat.mjs --workspace-ui` với Chromium fixture của harness. Kỳ vọng thiếu các selector hoặc trạng thái mới.
- [ ] **Cài `renderWorkspace` và `renderTarget`.** Đặt hàng **Workspace** sau settings, **Tab đích** ngay trên composer. Dùng `chrome.windows.getCurrent()` để đăng ký lại `target.watch` trên mỗi port mới. Hàng hiển thị **Thêm thư mục** khi chưa chọn; composer vẫn dùng được khi host kết nối ở board **Chưa chọn workspace**. Danh sách dùng button native với tên, đường dẫn, trạng thái đang dùng/lỗi, icon có tên truy cập và điều hướng bàn phím; dialog native có focus ban đầu, Escape, trả focus khi đóng. Hiện **Chọn lại thư mục**, **Bỏ khỏi danh sách**, **Mở chat mới** đúng luồng. Hiển thị host cũ, Codex chưa cài/chưa sẵn sàng/không tương thích, workspace lỗi và nội dung lỗi lưu. `submit()` và `renderControls()` dùng cùng điều kiện khóa, kể cả Enter và chip. Trong coding, khóa **Mới** khi lượt hoặc thao tác workspace đang chạy, và giữ **Dừng** khả dụng khi có lượt.
- [ ] **Cài `renderStep` và giao diện.** Tái sử dụng danh sách `details`, giữ thứ tự nhận, show lệnh và exit code với output, show các path và loại sửa, giữ sự kiện MCP/agent/lỗi cùng timeline. Dùng `textContent` cho path/lệnh/output. Đặt dark tokens trong `panel.css`, SVG icon đồng bộ, `@font-face` dùng asset local và fallback, giữ đơn vị bo/viền của spec. Dùng Penpot **New File 2** / **Browser Kernel · Workspace Coding** để đối chiếu bố cục. Dùng theme và trạng thái composer theo spec khi ảnh export cục bộ khác màu hoặc khóa composer. Kiểm tra panel ở 376 px và ở trạng thái hẹp 320 px với đường dẫn dài, focus nhìn thấy và không tràn ngang. [Geist](https://github.com/vercel/geist-font) · [IBM Plex](https://github.com/IBM/plex)
- [ ] **Ghi hướng dẫn nghiệm thu trong `README.md`.** Cập nhật đoạn mô tả quyền/cwd cho hai chế độ, hướng dẫn chuẩn bị Codex đã đăng nhập, host hiện tại và `storefront` thử nghiệm có dev server chạy sẵn. Ghi các bước và kết quả mong đợi trong bảng nghiệm thu dưới đây.
- [ ] **Chạy test xanh.** `node --test tests/workspace-worker.test.mjs`, `node verify-chat.mjs --workspace-ui`, `cargo +stable-x86_64-pc-windows-gnu test --locked`, `cargo +stable-x86_64-pc-windows-gnu build --release --locked --target x86_64-pc-windows-gnu`. Kỳ vọng test `pass`, exit code 0 và tạo `browser-kernel.exe` release. Với host release đã cài và Claude đăng nhập, chạy thêm `node verify-chat.mjs` để kiểm tra đường browser chat thật.
- [ ] **Chạy nghiệm thu bên dưới.** Ghi phiên bản host/CLI, dạng launcher, kết quả và ảnh panel hoặc log test vào báo cáo triển khai. Dùng CLI thật cho luồng đọc/sửa/test/MCP và Stop. Fixture chỉ xác nhận contract.
- [ ] **Commit.** Stage các tệp Task 5 và chạy `git commit -m "feat: add workspace controls and coding activity in the panel"`.

## Nghiệm thu Windows

| Kịch bản | Điều kiện đạt |
| --- | --- |
| `storefront` + `http://localhost:3000/login` | Mở tab dev server sẵn có rồi chọn workspace. Yêu cầu sửa nút đăng nhập, chạy bộ test và kiểm tra trang. File đổi trong `storefront`, test có kết quả và MCP thao tác đúng tab. Nhật ký mở được chi tiết theo thứ tự nhận. Không xuất hiện prompt duyệt từng lệnh. Gửi thêm một lượt để xác nhận resume trong cùng chat. |
| Hai panel ở hai cửa sổ | Cùng chat, danh sách và tiến độ. Tab preview riêng ngay cả với cùng URL. Chuyển tab sau gửi vẫn giữ đích cũ. Chỉ một lượt nhận khi gửi đồng thời. Đóng/mở panel và restart worker vẫn nạp đúng chat/workspace. |
| Picker và chuyển chat | Thêm, hủy, chọn lại alias/junction, lưu hai thư mục trùng tên và gỡ mục. Một picker mỗi profile. Có tin nhắn thì xác nhận **Mở chat mới**. Hủy xác nhận vẫn giữ mục mới trong danh sách. Đổi/gỡ mục đang dùng sinh ID mới, session `null` và trả quyền tab cũ. Thư mục trên đĩa còn nguyên sau gỡ. |
| Phục hồi lỗi | Di chuyển thư mục, thay thư mục cùng tên, ngắt SMB hoặc dùng fixture ACL không cho liệt kê. Hiện đúng lý do; workspace vẫn có trong danh sách, send bị khóa khi lỗi đã biết và chọn lại phục hồi. Hủy picker hoặc ngắt host giữa yêu cầu/lượt giải phóng thao tác và chốt các bước đang chạy. |
| Launcher và Stop | Thử Codex `.exe`/`.cmd` với thư mục có khoảng trắng và Unicode. Thử UNC với cả hai, kiểm tra cwd bên trong lệnh CLI và vị trí file thực sửa. Bấm **Dừng** trong lệnh có tiến trình con, xác nhận cả cây dừng và lượt tiếp theo gửi được. |
| Tương thích ngược | Profile chưa chọn workspace gửi được chat Claude/Codex browser. Host cũ hiện thông báo cập nhật cho workspace, chat browser vẫn chạy. Codex thiếu, chưa đăng nhập hoặc thiếu tùy chọn bắt buộc có thông báo cụ thể. |
