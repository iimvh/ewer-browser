# Browser Kernel cho Windows

Browser Kernel cho phép các agent MCP thao tác trên Chrome trong profile bạn chọn. Mỗi agent có nhóm tab riêng. Bạn xem agent làm việc trực tiếp: con trỏ **Kernel** lướt tới phần tử, khung sáng bao quanh đích, nhãn ghi hành động (ví dụ `Kernel · Bấm "Issues"`), chữ hiện dần khi agent nhập, và viền xanh quanh trang khi agent đang thao tác. Tab agent đang dùng được đưa lên trước, trừ khi bạn đang ở một tab của mình. Nhóm tab có dấu ▶ khi agent đang chạy, và popup tiện ích ghi thao tác hiện tại. Bạn có thể ngắt tất cả agent từ biểu tượng tiện ích.

## Cài bản Windows x64

1. Giải nén toàn bộ bản phát hành vào một thư mục.
2. Chạy `powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1` trong thư mục đó. Tham số ExecutionPolicy chỉ áp dụng cho lần chạy này. Bộ cài dùng tài khoản Windows hiện tại.
3. Mở `chrome://extensions` trong profile muốn dùng. Bật **Developer mode**, chọn **Load unpacked** và chọn thư mục `%LOCALAPPDATA%\BrowserKernel\app\extension`. Nếu đang dùng bản thử mang tên **Browser Kernel tab groups**, tắt bản thử.
4. Mở tiện ích **Browser Kernel**. Bấm **Kết nối profile này**. Khi thấy **Đã kết nối**, agent có thể bắt đầu mở tab. Chrome có thể hiện thanh báo debugger khi agent đọc hoặc thao tác trên một tab.
5. Trong agent có hỗ trợ MCP qua stdio, dùng cấu hình ở `%LOCALAPPDATA%\BrowserKernel\mcp-config.json`. Cấu hình trỏ đến `browser-kernel.exe mcp`. Có thể chạy nhiều client cùng lúc.

Để thử với Claude Code từ PowerShell sau khi kết nối profile:

```powershell
claude -p --model haiku --effort low --strict-mcp-config --mcp-config "$env:LOCALAPPDATA\BrowserKernel\mcp-config.json" "Dùng browser-kernel mở https://github.com/cordiverse/cordis, đọc tiêu đề trang rồi đóng tab đó."
```

## Chat trong Chrome

Bấm biểu tượng Browser Kernel rồi chọn **Mở chat với agent** để mở side panel. Gõ yêu cầu, ví dụ "Mở github.com/trending và tóm tắt 5 repo đầu". Chữ trả lời hiện dần. Mỗi thao tác của agent là một dòng trong panel (bấm vào dòng để xem kết quả) và diễn ra ngay trên tab trong nhóm của agent. **Dừng** kết thúc lượt đang chạy, **Mới** mở cuộc trò chuyện mới. Các câu hỏi tiếp theo nối vào cùng hội thoại, và đóng panel không làm mất nội dung.

Mỗi lần gửi, tab bạn đang xem trong cửa sổ đó được chia sẻ cho cuộc chat, nên agent thao tác ngay trên trang bạn đang mở, ví dụ "tìm tokio trên trang này". Tab của bạn không bị kéo vào nhóm. Tab agent tự mở nằm trong một nhóm **Chat** duy nhất. Tab, mã tab và mã phần tử giữ hiệu lực qua các lượt của cùng cuộc chat. Bấm **Mới** để giải phóng các tab khỏi agent và gỡ nhóm. Các tab vẫn mở.

Panel dùng Claude Code CLI (`claude`) hoặc Codex CLI (`codex`) đã đăng nhập và có trên PATH. Chọn agent, model và mức Thinking ngay trong panel. Danh sách model Codex lấy từ `~/.codex/models_cache.json` hoặc từ `CODEX_HOME` nếu đã đặt. Thinking để **Mặc định** dùng mức của CLI.

Gõ `/` ở đầu ô chat để xem lệnh của agent đang chọn. Dùng ↑, ↓ và Enter hoặc bấm vào lệnh. Cả hai có `/model`. Codex có `/status` và `/new`. Claude có `/effort`, `/clear` và `/compact`. Lệnh `/compact` dùng phiên Claude hiện tại. `/new` và `/clear` mở chat mới trong cùng workspace.

Khi chưa chọn workspace, host chạy CLI tại `%LOCALAPPDATA%\BrowserKernel\chat` với các công cụ trình duyệt của Browser Kernel. Chế độ này tắt shell và dùng quyền đọc cho Codex. Codex dùng cấu hình MCP tường minh và `--ignore-user-config` trong cả hai chế độ. **Dừng** kết thúc cây tiến trình của lượt, kể cả CLI khởi chạy qua npm `.cmd`.

### Coding trong workspace

Trên Windows, bấm **Thêm thư mục** để chọn dự án, rồi chọn **Codex** hoặc **Claude Code** trong ô **Agent**. Cả hai có thể đọc, sửa file, chạy lệnh và thao tác tab Chrome. Panel hiển thị **Toàn quyền CLI · Không hỏi duyệt**. CLI chạy trong thư mục đã xác thực với các quyền của tài khoản Windows đang chạy host. Các quyền đó có thể bao gồm đọc hoặc ghi ngoài workspace. Cấu hình MCP vẫn nằm trong thư mục Browser Kernel. Filesystem phải cung cấp mã nhận dạng thư mục ổn định để host cho phép chạy coding.

Với đường dẫn mạng UNC, dùng launcher `claude.exe`. Nếu Claude Code chạy qua `claude.cmd`, chọn workspace qua ổ mạng đã ánh xạ.

Panel lưu danh sách thư mục và một chat theo profile. Bạn có thể đổi agent giữa các lượt. Panel giữ workspace và lịch sử hiển thị, còn agent mới bắt đầu một phiên CLI riêng. Khi chuyển workspace sau khi đã có tin nhắn, chọn **Mở chat mới** để bắt đầu chat trong thư mục mới. **Chọn lại thư mục** phục hồi đường dẫn dự án. **Bỏ khỏi danh sách** chỉ gỡ mục đã lưu. **Tab đích** hiển thị tab đang mở trong cửa sổ gửi và giữ đúng tab đó trong lượt. Mở từng bước trong nhật ký để xem file sửa, lệnh, output, mã thoát và kết quả thao tác trình duyệt.

### Nghiệm thu Windows

Cài native host và extension cùng phiên bản. Chạy `codex login status` và kiểm tra Codex đã có danh sách model. Mở một bản thử của dự án `storefront`, chạy dev server của dự án, rồi mở `http://localhost:3000/login` trong Chrome.

| Kịch bản | Kết quả mong đợi |
| --- | --- |
| Chọn `storefront`, yêu cầu sửa nút đăng nhập, chạy test và kiểm tra tab | File đổi trong workspace. Panel hiện kết quả test và thao tác MCP theo thứ tự. Lượt tiếp theo tiếp tục cùng session. |
| Mở hai panel ở hai cửa sổ, chọn hai tab cùng URL rồi gửi đồng thời | Hai panel thấy cùng chat và tiến độ, với preview riêng. Chỉ một lượt bắt đầu và giữ đúng tab cửa sổ gửi, kể cả khi đổi tab. |
| Thêm, hủy, chọn lại qua junction, thêm hai thư mục trùng tên rồi gỡ một mục | Chỉ một picker mở. Các alias của cùng thư mục dùng chung mục và các dự án trùng tên vẫn hiện riêng. Hủy xác nhận giữ mục mới đã thêm. |
| Đổi tên thư mục, thay thư mục cùng đường dẫn, ngắt SMB hoặc thử ACL không cho liệt kê | Panel hiện lý do, giữ mục đã lưu và khóa gửi cho workspace lỗi. Chọn lại thư mục hợp lệ khôi phục chat. |
| Thử launcher `.exe` và `.cmd` với đường dẫn Unicode, khoảng trắng và UNC. Dừng trong lệnh có tiến trình con | Lệnh và file thử nghiệm nằm tại đúng workspace. **Dừng** kết thúc cây tiến trình và có thể gửi lượt mới. |
| Dùng profile chưa chọn workspace và thử host cũ | Claude/Codex vẫn chat trình duyệt. Host cũ yêu cầu cập nhật để dùng workspace. Panel hiển thị lỗi nếu Codex thiếu, chưa sẵn sàng hoặc không tương thích. |

Chạy `node --test tests/workspace-worker.test.mjs` để kiểm tra điều phối worker. Đặt `BROWSER_KERNEL_TEST_EXTENSION` trỏ tới thư mục `extension` rồi chạy `node verify-chat.mjs --workspace-ui` để kiểm tra giao diện bằng Chromium và dữ liệu mẫu. `node verify-chat.mjs` chạy luồng trình duyệt với host đã cài và gọi Claude lẫn Codex thật. Có thể đặt model Codex cho bài kiểm tra đó bằng `BROWSER_KERNEL_TEST_CODEX_MODEL`.

## Quản lý phiên

Chọn **Ngắt kết nối** để dừng điều khiển và giải phóng debugger. Các tab vẫn mở để bạn xem tiếp. Bấm **Kết nối profile này** để cho phép phiên mới. Nếu đóng Chrome lúc đang kết nối, tiện ích thử kết nối lại khi profile khởi động. Mỗi tài khoản Windows dùng một profile kết nối tại một thời điểm trên cổng mặc định 47831. Khi chuyển profile, ngắt profile cũ trước.

Mỗi kết nối MCP nhận nhóm riêng có số tab trên nhãn. Khi client thoát, nhóm có nhãn **Finished**. Mã tab chỉ có hiệu lực trong kết nối đã tạo nó. Muốn thực hiện nhiều thao tác liên tiếp, hãy giữ tiến trình MCP của agent đang chạy. Kéo tab ra khỏi nhóm sẽ thu hồi quyền điều khiển của agent trên tab đó.

## Các lệnh MCP

| Lệnh | Tham số | Kết quả |
|---|---|---|
| `open_tab` | `url` | Mã tab, tên nhóm và snapshot của trang đã tải |
| `list_tabs` | Không | Mã, URL và tiêu đề các tab của kết nối hiện tại |
| `snapshot` | `tab`, tùy chọn `find` | Dàn ý trang; với `find`, chỉ các dòng chứa chuỗi đó kèm ngữ cảnh |
| `click`, `hover` | `tab, uid` | Bấm hoặc trỏ vào phần tử, rồi báo phần trang thay đổi |
| `fill` | `tab, uid, value`, tùy chọn `submit` | Thay nội dung trường; `submit: true` nhấn Enter sau đó |
| `select_option` | `tab, uid, value` | Chọn mục của `<select>` theo nhãn hoặc giá trị |
| `press_key` | `tab, key` | Gửi phím hoặc tổ hợp, ví dụ `Enter`, `Control+a` |
| `scroll` | `tab`, `pixels` hoặc `uid` | Cuộn theo pixel có dấu hoặc tới phần tử, rồi trả snapshot vùng mới |
| `navigate` | `tab, url` | Chuyển tới URL HTTP(S), hoặc `back`/`forward`, rồi trả snapshot |
| `screenshot` | `tab` | Ảnh JPEG vùng đang hiển thị |
| `close_tab` | `tab` | Đóng tab của agent |

Snapshot là dàn ý theo đúng thứ tự tài liệu, thụt lề theo cấu trúc. Phần tử thao tác được có mã ở đầu dòng, ví dụ `[e42] button "Save"`; link trong đoạn văn được viết liền câu dạng `[Mozilla](e16)`. Mã giữ hiệu lực tới khi trang chuyển, nên agent không cần chụp lại snapshot chỉ để làm mới mã.

Mỗi thao tác chờ trang ổn định (chuyển trang xong, hết fetch/XHR mới, DOM ngừng thay đổi) rồi trả kết quả: toàn bộ dàn ý nếu URL đổi, chỉ các dòng thay đổi nếu không. Agent đọc ngay kết quả này thay vì gọi `snapshot` thêm một lượt. Trang lớn được cắt quanh viewport trong khoảng 20.000 ký tự (khoảng 5.500 token). Phần ngoài viewport ưu tiên phần tử thao tác được. Dùng `find` hoặc `scroll` để xem phần còn lại.

Tab do trang mở bằng `target=_blank` được đưa vào nhóm của agent, và kết quả thao tác ghi mã tab mới. Iframe khác nguồn, giao diện Chrome và các thành phần không có trong cây truy cập nằm ngoài phạm vi thao tác phần tử của bản này.

Đo hiệu năng bằng `node bench.mjs` sau khi cài: bảng ghi thời gian và số token của từng bước trên Wikipedia, GitHub và docs.rs.

## Quyền và dữ liệu

Chrome khởi chạy chương trình Rust bằng Native Messaging. Tiện ích dùng `chrome.debugger` trên tab do agent mở. Bộ cài đăng ký một native host cho đúng ID tiện ích trong HKCU. Host kiểm tra client qua localhost bằng khóa riêng của người dùng Windows. Các chương trình chạy cùng tài khoản có thể đọc khóa nếu có quyền của người dùng đó. Chỉ kết nối agent bạn tin cậy với profile có tài khoản đã đăng nhập. Client MCP quyết định nội dung nào được chuyển cho mô hình.

Cấu hình remote debugging trong `chrome://inspect` không cần bật. Khi Chrome hiển thị thanh báo debugger, nút **Cancel** có thể dừng quyền điều khiển. Bản phát hành dạng ZIP chưa ký số và dùng tiện ích unpacked.

## Cập nhật và gỡ

Ngắt kết nối rồi thoát các client MCP. Chạy `install.ps1` của bản mới và nhấn **Reload** ở tiện ích trong Chrome. Bộ cài giữ nguyên khóa. Để gỡ, chạy `uninstall.ps1` từ thư mục đã giải nén và xóa tiện ích trong Chrome.

## Build và kiểm chứng từ mã nguồn

Chạy `powershell -NoProfile -File .\package.ps1` để build Rust release bằng toolchain GNU Windows x64. Thư mục `target\dist` chứa ZIP và SHA-256. Lõi quản lý vòng đời component và service theo ý tưởng của [Cordis](https://github.com/cordiverse/cordis).

Sau khi cài bản vừa build, chạy `node verify-product.mjs` từ repo. Bài kiểm tra dùng một profile Chromium tạm, GitHub và docs.rs. Đặt `BROWSER_KERNEL_TEST_CHROMIUM` nếu Chromium nằm ngoài vị trí Playwright đã cấu hình trên máy này. Thêm `--haiku` để chạy cả Claude CLI. Node chỉ cần cho bài kiểm tra này. Xem tài liệu Chrome về [Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) và [quyền debugger](https://developer.chrome.com/docs/extensions/reference/api/debugger).
