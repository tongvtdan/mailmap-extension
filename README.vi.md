# MailMap

[English](README.md) · **Tiếng Việt**

MailMap là tiện ích mở rộng Chrome gom các luồng email Gmail rời rạc thành một bản đồ dự án. Bạn đặt cạnh nhau yêu cầu báo giá (RFQ) của khách, đơn đặt hàng (PO), email mua vật tư, nhà cung cấp phụ và vận chuyển của cùng một đơn hàng, rồi theo dõi các quyết định, cam kết, hạn chót và câu hỏi còn mở trong đó. Mỗi mục đều liên kết về đúng email gốc.

Phiên bản v0.27.1. Phát hành theo [Giấy phép MIT](LICENSE).

- **Dữ liệu ở trên máy bạn.** Bản đồ được lưu trong trình duyệt (`chrome.storage.local`). Không có máy chủ MailMap, không cần cấp quyền Gmail OAuth, không có công cụ thống kê.
- **Bạn xác nhận mọi thứ.** MailMap chỉ gợi ý liên kết, vai trò, quyết định và hạn chót. Không có gì được lưu cho đến khi bạn bấm.
- **AI là tùy chọn và tắt sẵn.** Dùng Gemini Nano chạy trên máy, hoặc khóa API Gemini, Vertex AI hay Claude của chính bạn. Nhà cung cấp AI chỉ được gọi khi bạn bấm nút **Nhờ AI / Hỏi AI**.
- **Giao diện tiếng Anh và tiếng Việt.** Chuyển bằng nút **EN / VI** trong khung bên hoặc bản đồ đầy đủ.

![Khung bên MailMap cạnh một luồng Gmail, hiển thị bản đồ, vai trò và ô tìm email liên quan](docs/images/gmail-sidepanel.vi.png)

## Ảnh chụp màn hình

Tất cả ảnh dùng dự án mẫu giả lập trong [`examples/demo-order`](examples/demo-order/README.md), với giao diện tiếng Việt.

**Tóm tắt:** dự án đang ở đâu theo từng giai đoạn, kèm *Đến lượt bạn*, *Đang chờ người khác*, các điều kiện tiên quyết đang chặn và sổ ghi bằng chứng.

![Chế độ xem Tóm tắt của đơn hàng PO-2026-4108](docs/images/brief.vi.png)

**Dòng thời gian:** mỗi luồng một làn, với quyết định, cam kết, liên kết và cờ hạn chót.

![Chế độ xem Dòng thời gian](docs/images/timeline.vi.png)

**Sơ đồ tư duy:** dự án → vai trò → luồng → quyết định và cam kết.

![Chế độ xem Sơ đồ tư duy](docs/images/mindmap.vi.png)

## Cài đặt (2 phút)

1. Tải kho mã này về (**Code → Download ZIP**, hoặc tệp mã nguồn trong bản phát hành mới nhất) rồi giải nén.
2. Chuyển thư mục **`extension`** đến một chỗ cố định, ví dụ `Documents/MailMap/extension`. Đừng để trong thư mục Downloads: mỗi lần mở trình duyệt, Chrome đều nạp tiện ích từ đó.
3. Mở `chrome://extensions`, bật **Developer mode** (Chế độ dành cho nhà phát triển, góc trên bên phải), bấm **Load unpacked** (Tải tiện ích đã giải nén) và chọn thư mục **`extension`** (thư mục có tệp `manifest.json`).
4. Ghim MailMap từ biểu tượng mảnh ghép, sau đó mở hoặc tải lại Gmail.

Chạy được trên Chrome, Edge, Brave và Arc. [Hướng dẫn sử dụng](docs/README.vi.md) trình bày cách cập nhật, xử lý sự cố và dùng hằng ngày.

## Dùng thử mà không cần hộp thư thật

Thư mục [`examples/`](examples/README.md) có bốn dự án mẫu hoàn toàn giả lập (một đơn hàng, một đợt sản xuất thử sản phẩm mới, một hội chợ và một sự kiện công ty). Mở **Bản đồ đầy đủ ↗** từ biểu tượng MailMap, bấm **Nhập mbox** và chọn một tệp `.mbox`.

## Tài liệu

| Nội dung | English | Tiếng Việt |
| --- | --- | --- |
| Hướng dẫn sử dụng: cài đặt, dùng hằng ngày, AI, quyền riêng tư, xử lý sự cố | [docs/README.md](docs/README.md) | [docs/README.vi.md](docs/README.vi.md) |
| Chính sách quyền riêng tư | [docs/privacy-policy.md](docs/privacy-policy.md) | [docs/privacy-policy.vi.md](docs/privacy-policy.vi.md) |
| Dự án mẫu | [examples/README.md](examples/README.md) | |

## Cấu trúc kho mã

| Đường dẫn | Nội dung |
| --- | --- |
| `extension/` | Tiện ích Chrome MV3. Chọn thư mục này khi bấm **Load unpacked**. Các mô-đun xem xét đơn hàng nằm trong `extension/order/`. |
| `companion/` | Bộ chuyển đổi Node cho các mô-đun đơn hàng, dùng cho công cụ dòng lệnh và kiểm thử. |
| `outlook-addin/` | Khung tác vụ Outlook ở giai đoạn thử nghiệm (không cần cho tiện ích Chrome). |
| `scripts/` | Các script dựng, đóng gói, kiểm thử và kiểm tra đơn hàng ngoại tuyến. |
| `test/` | Kiểm thử đơn vị và kiểm thử trình duyệt Playwright với dữ liệu giả lập. |
| `examples/` | Hộp thư mẫu giả lập. |

## Dựng và kiểm thử

Cần Python 3.9+ và Node.js 18+. Kiểm thử trình duyệt đầy đủ cần thêm Playwright với Chromium.

```bash
python3 scripts/build_viewer.py   # dựng lại extension/viewer.html và dist/artifact/mailmap.html
node test/dates.js && node test/scan.js && node test/extract.js && node test/security.js
./scripts/test.sh                  # chạy mọi bộ kiểm thử, kể cả Playwright
python3 scripts/stage_cws.py       # tạo thư mục tiện ích sạch tại dist/cws/extension/
```

Sửa `extension/viewer.body.html`, không sửa tệp sinh tự động `extension/viewer.html`, rồi chạy lệnh dựng.

## Đóng góp và bảo mật

Đọc [CONTRIBUTING.md](CONTRIBUTING.md) và [Quy tắc ứng xử](CODE_OF_CONDUCT.md) (bằng tiếng Anh). Báo lỗi bảo mật hoặc quyền riêng tư một cách riêng tư theo [SECURITY.md](SECURITY.md), không mở issue công khai. Không bao giờ đính kèm email thật, tệp `.mbox` xuất ra hay khóa API vào issue; hãy dùng dữ liệu giả lập với tên miền `.example`.

## Giấy phép

[MIT](LICENSE) © 2026 Dan Tong
