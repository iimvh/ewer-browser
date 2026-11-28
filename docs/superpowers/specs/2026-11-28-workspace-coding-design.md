# Workspace Coding trong Browser Kernel

## Mục tiêu

Người dùng chọn một thư mục dự án từ side panel, giao việc cho agent và theo dõi kết quả ngay trong Chrome. Cùng một lượt có thể đọc và sửa code, chạy lệnh build hoặc test, rồi thao tác trên tab Chrome mà người dùng chọn. Repo và CLI chạy trên máy Windows của người dùng.

Kịch bản nghiệm thu chính là mở repo `storefront`, chuyển sang tab `localhost:3000/login`, rồi yêu cầu agent sửa nút đăng nhập, chạy test và kiểm tra lại trang. Panel hiển thị file đã sửa, kết quả test và thao tác trình duyệt trong cùng nhật ký.

## Phương án

1. **Dùng công cụ coding sẵn có của CLI cùng Browser Kernel MCP.** Rust host đặt thư mục làm việc cho Codex. Codex tiếp tục dùng MCP hiện tại để tương tác với Chrome và stream sự kiện qua adapter đang có. Đây là phương án chọn cho MVP vì tái sử dụng được cơ chế chạy CLI, tiếp tục session, dừng lượt và điều khiển tab.
2. **Thêm công cụ coding vào Rust host qua MCP.** Host sẽ tự cung cấp thao tác file, áp dụng patch và chạy lệnh cho từng CLI. Phương án này tạo giao diện công cụ chung cho nhiều adapter nhưng đòi hỏi xây và duy trì thêm phần thực thi lệnh, thao tác file và quản lý tiến trình.

MVP hỗ trợ Codex trên Windows. Chế độ chat trình duyệt hiện tại vẫn dùng được khi chưa chọn workspace, bao gồm Claude Code với công cụ trình duyệt. Khi chọn workspace để coding, panel dùng Codex và giải thích nếu CLI chưa cài hoặc chưa sẵn sàng. Phạm vi MVP gồm chat, nhật ký hoạt động và tích hợp tab. Trình soạn thảo, cây file, terminal tương tác, lịch sử chat theo workspace và quản lý dev server lâu dài nằm ngoài phạm vi. Kịch bản nghiệm thu browser dùng một tab dev server chạy sẵn.

## Giao diện panel

Prototype tham chiếu là trang **Browser Kernel · Workspace Coding** trong file Penpot **New File 2**. Dùng theme enterprise tối, nền xanh than, điểm nhấn xanh lạnh, icon vector đồng bộ, Geist cho giao diện và IBM Plex Mono cho đường dẫn, lệnh, đầu ra terminal. Các ô điều khiển bo 11–14 px, menu và dialog bo 16 px, viền 0,75 px.

- Hàng **Workspace** nằm dưới **Agent / Model / Thinking**. Khi chưa chọn thư mục, panel hiển thị trạng thái đó và nút **Thêm thư mục**. Ô soạn tin vẫn bật để chat trình duyệt khi host đã kết nối. Đây là chi tiết cần cập nhật ở board **Chưa chọn workspace**, nơi prototype đang minh họa ô soạn tin bị khóa. Khi đã chọn, hàng hiển thị tên workspace và nhãn **Toàn quyền CLI · Không hỏi duyệt**.
- Danh sách workspace hiển thị tên, đường dẫn, mục đang dùng và trạng thái lỗi nếu có. Hành động **Bỏ khỏi danh sách** chỉ gỡ mục đã lưu. Mục trùng tên vẫn phân biệt được bằng đường dẫn. Nút icon có nhãn truy cập, trạng thái có chữ và danh sách dùng được bằng bàn phím.
- **Tab đích** nằm ngay trên ô soạn tin. Panel hiện URL của tab HTTP(S) đang được chọn trong cửa sổ của panel. Đổi tab Chrome trước khi gửi để đổi tab đích. Nếu tab không hỗ trợ thao tác, đã đóng hoặc thuộc session khác, panel thông báo tình trạng và vẫn cho gửi yêu cầu coding. Lượt đã gửi giữ tab đích tại thời điểm gửi và ưu tiên tab đó khi yêu cầu liên quan đến trang. Các tab đã được cấp cho chat và thao tác mở tab theo yêu cầu của người dùng tiếp tục dùng quy tắc sở hữu của Browser Kernel.
- Nhật ký hiển thị theo thứ tự nhận sự kiện, gồm file đã sửa, lệnh và kết quả, hoạt động trình duyệt, lỗi và phản hồi agent. Người dùng có thể mở chi tiết của bước. Nút **Dừng** có hiệu lực khi agent đang chạy. Khóa chọn, thêm hoặc gỡ workspace khi lượt hoặc dialog đang xử lý để các panel tránh thao tác chồng nhau. Trong chat coding, nút **Mới** cũng bị khóa cho tới khi lượt kết thúc hoặc được dừng.

## Luồng chọn workspace và chuyển chat

1. Panel gửi sự kiện **Thêm thư mục** tới service worker qua chat port đã có kiểm tra người gửi. Worker gửi yêu cầu có ID qua Native Messaging. Chỉ mở một picker mỗi profile trong một thời điểm.
2. Host mở Windows `IFileDialog` với `FOS_PICKFOLDERS` và `FOS_FORCEFILESYSTEM` trên luồng UI riêng để vòng đọc Native Messaging tiếp tục hoạt động. Host trả về `selected`, `cancelled` hoặc `error`, kèm ID yêu cầu. Hủy picker giữ nguyên trạng thái. Mất kết nối giải phóng trạng thái chờ, panel cho kết nối lại rồi thao tác lại.
3. Host xác thực thư mục và trả về đường dẫn hiển thị cùng định danh chuẩn hóa. Worker gộp mục trùng. Nếu chat đang trống, workspace hợp lệ vừa chọn được áp dụng ngay. Nếu chat đã có nội dung, panel yêu cầu **Mở chat mới** trong workspace đó trước khi đổi context. Thêm thành công vẫn lưu mục vào danh sách nếu người dùng hủy chuyển chat.
4. Khi đổi workspace, worker tạo chat ID mới, bỏ session ID CLI của chat trước và kết thúc quyền điều khiển tab của chat trước bằng `endChat`. Nút **Mới** cũng mở chat mới nhưng giữ workspace đang chọn. Khi bỏ workspace đang dùng, dùng cùng bước chuyển chat sang chế độ trình duyệt trước khi gỡ mục.

## Trạng thái, lỗi và đồng bộ panel

- Service worker là nơi duy nhất cập nhật danh sách workspace và chat đang mở. Dùng `chrome.storage.local` với key riêng cho danh sách. Mỗi mục gồm `id`, `name`, `path` và định danh thư mục do host xác thực. Chat lưu `workspaceId` hoặc `null`, cùng agent, session và lịch sử như hiện tại. Lưu các thay đổi danh sách và chat liên quan trong cùng một lần cập nhật trước khi broadcast. Điều phối lần ghi này với lần lưu chat theo chu kỳ để snapshot cũ không ghi đè workspace vừa đổi. Giữ danh sách mọi workspace và một chat đang mở theo profile Chrome.
- Mọi panel trong cùng profile nhận chung workspace, chat và tiến độ. Tab đích trước khi gửi lấy theo cửa sổ riêng của panel. Hai panel gửi cùng lúc chỉ khởi chạy một lượt. Khi panel mở lại hoặc worker khởi động lại, worker tải trạng thái đã lưu và phát snapshot mới. Các sự kiện đến muộn từ lượt, chat hoặc kết nối cũ bị bỏ qua. Chat tạo trước tính năng được nạp với `workspaceId = null`.
- Host kiểm tra thư mục lúc thêm và ngay trước khi spawn CLI. Phân biệt thư mục không tồn tại, đường dẫn trỏ tới file, quyền truy cập bị từ chối và ổ đĩa hoặc chia sẻ không khả dụng. Chuẩn hóa theo cách Windows nhận diện thư mục để gộp biến thể dấu phân cách, casing theo filesystem và đường dẫn qua junction. Giữ đường dẫn hiển thị dễ đọc. Dùng đường dẫn và tham số tiến trình tách biệt để hỗ trợ khoảng trắng, Unicode và đường dẫn mạng.
- Nếu workspace hiện tại mất truy cập, giữ mục để người dùng **Chọn lại thư mục** hoặc **Bỏ khỏi danh sách**, đồng thời chặn việc gửi lượt coding. Nếu chọn một đường dẫn trỏ tới dự án khác, mở chat mới. Host công bố khả năng workspace lúc kết nối. Với host cũ, panel báo cần cập nhật để dùng coding, còn chat trình duyệt tiếp tục kết nối. Lỗi lưu trạng thái hoặc mất kết nối phải hiện trong panel để người dùng biết lựa chọn chưa được áp dụng.

## Thực thi Codex và tab Chrome

- `src/chat.rs` tiếp tục sở hữu vòng đời tiến trình CLI. Khi gửi lượt có workspace, host xác thực lại đường dẫn và truyền vào `Command::current_dir`. Thư mục cấu hình nội bộ và `mcp.json` vẫn nằm ở vị trí của Browser Kernel. Không đổi working directory của host. Kiểm chứng cách gọi CLI qua cả `.exe` và `.cmd` trên Windows.
- Với phiên coding, adapter chạy Codex ở chế độ quyền CLI đầy đủ và bỏ duyệt từng thao tác theo mặc định. Panel không hiển thị hộp thoại duyệt lệnh, đọc hoặc ghi file. Workspace xác định thư mục làm việc và context của chat. **Quyền hiệu lực của CLI là quyền tài khoản Windows đang chạy host**, vì vậy CLI có thể truy cập ngoài workspace trong phạm vi quyền đó. Host và CLI chạy dưới tài khoản hiện tại.
- Cấu hình MCP tường minh tiếp tục chuyển lệnh trình duyệt vào đúng chat và profile. Nội dung web và đầu ra lệnh được coi là dữ liệu. Chỉ yêu cầu từ người dùng trong panel mới khởi chạy lượt coding. Tab được gắn theo browser session hiện tại và phân giải bằng tab handle, không dựa vào URL để đoán tab.
- `src/agents.rs` chuyển sự kiện lệnh và thay đổi file của Codex thành các bước mà panel có thể mở để xem. Giới hạn phần đầu ra đưa vào chat theo cơ chế cắt nội dung hiện có. Khi CLI thoát, host lỗi, kết nối bị ngắt hoặc người dùng dừng lượt, chốt trạng thái bước và giải phóng khóa để có thể gửi lại. Dừng tiến trình dùng cùng cơ chế dừng cây tiến trình đang có.

## Nghiệm thu

- Thêm thư mục bằng picker, hủy picker, chọn lại cùng thư mục, chọn hai thư mục trùng tên, đổi và gỡ workspace. Kiểm tra cả đường dẫn có khoảng trắng hoặc Unicode và thư mục được mở qua alias Windows.
- Mở hai panel trong cùng profile. Cả hai thấy cùng chat, workspace và tiến độ. Tab đích phản ánh cửa sổ đang gửi. Đóng/mở panel và khởi động lại worker vẫn nạp đúng trạng thái. Đổi workspace tạo chat ID mới và không dùng session ID Codex cũ.
- Di chuyển thư mục, ngắt ổ mạng hoặc thu hồi quyền sau khi đã lưu. Panel báo trạng thái, chặn lượt coding và cho chọn lại. Hủy dialog và ngắt host giữa yêu cầu đều khôi phục khả năng thao tác.
- Trên Windows, chạy thành công kịch bản chính với CLI thật và tab dev server đang mở. Xác nhận thao tác đọc, ghi và chạy test không cần duyệt từng lệnh. Nhật ký hiển thị thay đổi file, kết quả test và thao tác đúng tab đã gửi. **Dừng** kết thúc lượt và các tiến trình con của lượt.
- Chat trình duyệt cũ vẫn gửi được khi không có workspace. Host cũ hoặc CLI không tương thích hiện thông báo cụ thể. Khi triển khai, dùng test native/chat hiện có làm điểm tựa và thêm kiểm tra tập trung cho các luồng mới mà bộ test chưa bao phủ.
