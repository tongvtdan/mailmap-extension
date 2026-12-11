# Chính sách quyền riêng tư của MailMap

[English](privacy-policy.md) · **Tiếng Việt**

Cập nhật lần cuối: 7 tháng 12 năm 2026

Đây là bản dịch tiếng Việt. Nếu có khác biệt, [bản tiếng Anh](privacy-policy.md) là bản có giá trị.

MailMap là tiện ích Chrome lưu dữ liệu ngay trên máy, giúp bạn sắp xếp các cuộc trò chuyện Gmail liên quan thành bản đồ dự án với các quyết định, cam kết, hạn chót và bằng chứng gốc.

## Dữ liệu được xử lý

MailMap chỉ đọc cuộc trò chuyện Gmail bạn đang mở và các dòng luồng email đang hiện trên màn hình khi bạn xem hoặc theo dõi một bản đồ dự án:

- Tên, màu và quy tắc tự khớp theo tên miền/từ khóa của bản đồ dự án do bạn đặt
- Tiêu đề luồng email, tên và địa chỉ email người tham gia, ngày gửi, và (trừ khi bật chế độ PRD-strict) đoạn xem trước ngắn của email cùng các câu trích dẫn được gợi ý
- Các quyết định, cam kết, câu hỏi còn mở, ghi chú, người phụ trách, hạn chót và thời điểm nhắc theo dõi (nếu có) mà bạn lưu
- Cài đặt nhà cung cấp AI và khóa API (tùy chọn) mà bạn tự nhập

## Cách dữ liệu được lưu

- **Chỉ lưu trên máy:** Toàn bộ dữ liệu dự án, tùy chọn và khóa API (nếu có) của MailMap được lưu trong bộ nhớ tiện ích của Chrome trên máy bạn (`chrome.storage.local`).
- **Không có máy chủ MailMap hay máy chủ đồng bộ:** MailMap không có máy chủ do nhà phát triển vận hành, không dùng `chrome.storage.sync`, và không bao giờ tải hộp thư hay bản đồ của bạn lên hạ tầng của MailMap.
- **Mã hóa khi lưu (tùy chọn):** Bạn có thể bật két mã hóa AES-256-GCM khóa bằng mật khẩu trong phần Cài đặt của MailMap để dữ liệu dự án đã lưu luôn được mã hóa trên máy khi két đang khóa.

## Tính năng AI tùy chọn (tắt sẵn)

Trợ giúp bằng AI **tắt hoàn toàn theo mặc định**. MailMap không bao giờ chạy AI ngầm trên hộp thư của bạn.

- **AI trên máy (`Gemini Nano`):** Chạy trên máy tính của bạn, không gửi yêu cầu nào qua mạng.
- **AI đám mây do bạn cấu hình (`Claude`, `Gemini API` hoặc `Vertex AI`):** Chỉ khi bạn tự bật một nhà cung cấp AI, cấp quyền trình duyệt cho trang web của nhà cung cấp đó, nhập thông tin xác thực API của chính bạn và bấm nút **Nhờ AI / Hỏi AI**, tiện ích mới gửi đoạn luồng email hoặc đơn hàng được chọn trực tiếp từ trình duyệt của bạn đến nhà cung cấp đó:
  - Anthropic Claude API (`https://api.anthropic.com/*`) — [Chính sách quyền riêng tư của Anthropic](https://www.anthropic.com/legal/privacy)
  - Google Gemini API (`https://generativelanguage.googleapis.com/*`) — [Chính sách quyền riêng tư của Google](https://policies.google.com/privacy)
  - Google Cloud Vertex AI (`https://*.aiplatform.googleapis.com/*`) — [Thông báo quyền riêng tư của Google Cloud](https://cloud.google.com/terms/cloud-privacy-notice)
- **Không thống kê hay theo dõi:** MailMap không dùng bất kỳ bộ công cụ thống kê, cookie, trình theo dõi quảng cáo hay dịch vụ đo lường của bên thứ ba nào.

## Chia sẻ dữ liệu

MailMap không bán, cho thuê hay chia sẻ dữ liệu người dùng với bên thứ ba, ngoại trừ các yêu cầu AI do chính bạn khởi tạo như mô tả ở trên khi bạn chọn bật nhà cung cấp AI đám mây bằng khóa của mình.

## Quyền kiểm soát, thời gian lưu giữ và xóa dữ liệu

- **Chế độ PRD-strict:** Xóa đoạn xem trước email, câu trích dẫn gợi ý và trích dẫn kiểm tra đơn hàng khỏi bộ nhớ trên máy, chỉ lưu siêu dữ liệu và tắt mọi tính năng AI.
- **Khóa hoặc xóa dữ liệu:** Khóa két mã hóa trong Cài đặt bất cứ lúc nào, xóa từng bản đồ dự án, hoặc dùng **Xóa toàn bộ dữ liệu MailMap** để xóa mọi bản đồ, khóa API và lời nhắc đã lưu (vẫn giữ lựa chọn PRD-strict của bạn) và thu hồi các quyền tùy chọn.
- **Xuất dữ liệu:** Bạn có thể xuất bản đồ dự án thành tệp JSON trên máy (khóa API không bao giờ có trong tệp xuất).
- **Gỡ cài đặt:** Gỡ tiện ích khỏi Chrome sẽ xóa toàn bộ bộ nhớ tiện ích trên máy.

## Thay đổi chính sách

Các thay đổi của chính sách này sẽ được công bố kèm ngày "Cập nhật lần cuối" mới trong tài liệu này và trong ghi chú phát hành của kho mã.

## Liên hệ

Với câu hỏi về quyền riêng tư hoặc cần hỗ trợ, hãy mở issue trong kho mã MailMap trên GitHub hoặc gửi email đến hello@dantino.vn. Báo lỗi bảo mật theo hướng dẫn trong [SECURITY.md](../SECURITY.md), không mở issue công khai.
