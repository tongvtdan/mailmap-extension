# Hướng dẫn sử dụng MailMap (v0.27.0)

[English](README.md) · **Tiếng Việt**

MailMap biến các luồng email Gmail thành bản đồ dự án: dòng thời gian của các luồng liên quan, liên kết giữa chúng, và sổ ghi các quyết định, cam kết, câu hỏi còn mở, mỗi mục gắn với đúng email gốc.

Mọi dữ liệu nằm trên máy của bạn. Tiện ích chỉ đọc luồng Gmail bạn đang mở, ngay trên trang web. Không dùng Google API, không cần OAuth, không có máy chủ. AI là tùy chọn và tắt sẵn.

Tên nút và tên mục trong hướng dẫn này khớp với giao diện tiếng Việt của MailMap (bật bằng nút **EN / VI**). Tên vai trò dựng sẵn được giữ bằng tiếng Anh như trong ứng dụng.

- [1. Cài đặt](#1-cài-đặt)
- [2. Dùng thử với email mẫu](#2-dùng-thử-với-email-mẫu)
- [3. Dự án đầu tiên trong Gmail](#3-dự-án-đầu-tiên-trong-gmail)
- [4. Dùng hằng ngày](#4-dùng-hằng-ngày)
- [5. Các chế độ xem của Bản đồ đầy đủ](#5-các-chế-độ-xem-của-bản-đồ-đầy-đủ)
- [6. Gợi ý MailMap tìm giúp bạn](#6-gợi-ý-mailmap-tìm-giúp-bạn)
- [7. Theo dõi phản hồi mới](#7-theo-dõi-phản-hồi-mới)
- [8. Xem xét đơn hàng với nhà cung cấp](#8-xem-xét-đơn-hàng-với-nhà-cung-cấp)
- [9. AI (tùy chọn)](#9-ai-tùy-chọn)
- [10. Quyền riêng tư và dữ liệu của bạn](#10-quyền-riêng-tư-và-dữ-liệu-của-bạn)
- [11. Ngôn ngữ](#11-ngôn-ngữ)
- [12. Xử lý sự cố](#12-xử-lý-sự-cố)
- [13. Giới hạn hiện tại](#13-giới-hạn-hiện-tại)

## 1. Cài đặt

MailMap được cài dưới dạng tiện ích đã giải nén. Bạn không cần Chrome Web Store hay công cụ lập trình nào. Chạy được trên Google Chrome, Microsoft Edge, Brave và Arc.

1. Tải kho mã về (**Code → Download ZIP**, hoặc tệp mã nguồn của bản phát hành mới nhất) rồi giải nén.
2. Tìm thư mục **`extension`** bên trong và chuyển nó đến một chỗ cố định, ví dụ `Documents/MailMap/extension`.
   > Đừng để thư mục này trong Downloads hoặc Thùng rác. Mỗi lần khởi động, Chrome nạp MailMap từ thư mục đó. Nếu thư mục bị chuyển đi hoặc bị xóa, MailMap sẽ ngừng hoạt động.
3. Mở `chrome://extensions` (Edge: `edge://extensions`, Brave: `brave://extensions`).
4. Bật **Developer mode** (Chế độ dành cho nhà phát triển) ở góc trên bên phải.
5. Bấm **Load unpacked** (Tải tiện ích đã giải nén) và chọn chính thư mục **`extension`** (thư mục có tệp `manifest.json`).
6. Thẻ **MailMap** xuất hiện với công tắc đang bật.
7. Bấm biểu tượng mảnh ghép (🧩) trên thanh công cụ và ghim **MailMap**.
8. Mở Gmail (`https://mail.google.com/`), hoặc tải lại nếu đang mở sẵn. Mở một email rồi bấm biểu tượng MailMap để mở khung bên.

### Cập nhật lên phiên bản mới

Bản đồ của bạn được lưu trong bộ nhớ của trình duyệt. Cập nhật không làm mất bản đồ, miễn là bạn dùng lại đúng thư mục cũ.

1. Chép các tệp trong thư mục `extension` mới vào thư mục cũ và chọn **Thay thế**.
2. Trên `chrome://extensions`, bấm biểu tượng tải lại (↻) trên thẻ MailMap.
3. Tải lại các tab Gmail và Bản đồ đầy đủ đang mở.

### Gỡ cài đặt

1. Không bắt buộc: sao lưu bản đồ trước bằng **Xuất** trong Bản đồ đầy đủ, hoặc xóa hết bằng **Cài đặt (⚙) → Xóa toàn bộ dữ liệu MailMap**.
2. Trên `chrome://extensions`, bấm **Remove** (Xóa) trên thẻ MailMap. Gỡ tiện ích sẽ xóa dữ liệu đã lưu của nó.

## 2. Dùng thử với email mẫu

Trước khi dùng hộp thư thật, hãy nạp một dự án mẫu giả lập trong [`examples/`](../examples/README.md):

| Dự án | Nội dung | Tệp |
| --- | --- | --- |
| Đơn hàng sản xuất (`PO-2026-4108`) | RFQ và PO của khách, vật tư, nhà cung cấp phụ xử lý bề mặt, vận chuyển | `examples/demo-order/demo-order-po-4108.mbox` |
| Sản xuất thử sản phẩm mới (`NPI-2027-V2`) | Chốt bản vẽ, mẫu gia công CNC, vòng bi, kiểm tra chất lượng | `examples/demo-npi-launch/demo-npi-2027-v2.mbox` |
| Hội chợ triển lãm (`EXP-2027`) | Hợp đồng gian hàng, ấn phẩm và catalogue, vận chuyển thùng hàng, demo cho khách VIP | `examples/demo-tradeshow-expo/demo-tradeshow-exp-2027.mbox` |
| Sự kiện công ty (`EVT-2026-YEP`) | Chương trình họp toàn thể, đồ bảo hộ an toàn, suất ăn, âm thanh ánh sáng và chụp ảnh | `examples/demo-company-event/demo-company-event-2026.mbox` |

1. Bấm biểu tượng MailMap và chọn **Bản đồ đầy đủ ↗**.
2. Bấm **Nhập mbox** và chọn một tệp ở trên. Để thử tính năng xem xét đơn hàng, bấm **Nhập email đơn hàng**, nhập `maya.lin@kestrel-mfg.example`, rồi chọn tệp `.mbox` hoặc các tệp trong thư mục `eml/` của nó.
3. Chuyển bản đồ ở thanh **Bản đồ** bên trái và xem **Tóm tắt**, **Dòng thời gian**, **Sơ đồ tư duy**, **Luồng công việc**, **Kết nối** và **Kanban**.

## 3. Dự án đầu tiên trong Gmail

Một dự án như "RFQ cho 50 cái" thường trải qua nhiều luồng email: RFQ và PO của khách, mua vật tư, nhà cung cấp phụ mạ hoặc sơn, và vận chuyển. Để gom chúng vào một bản đồ:

1. **Tạo bản đồ từ luồng chính.** Mở luồng chính (ví dụ PO) và bấm **Tạo bản đồ** trong khung bên. MailMap bỏ các tiền tố như `RE:`, `FW:` khỏi tên (nhấn `Tab` trong ô tên để nhận tên gợi ý) và lưu các mã tham chiếu tìm được (số PO, RFQ, SOC) làm từ khóa tự thêm. Từ đó, mọi email bạn mở có nhắc đến các mã này sẽ tự vào bản đồ.
2. **Tìm các luồng liên quan.** Trong **Tìm email liên quan**, bấm **Tìm trong Gmail**, hoặc bấm một nút tìm nhanh theo mã tham chiếu, mác vật liệu, số lượng hay tên miền nhà cung cấp. Bạn có thể sửa câu tìm kiếm, ví dụ `plating MKR261118001`.
3. **Kiểm tra vai trò.** Khung bên xếp hạng kết quả, đánh dấu sẵn các kết quả khớp mạnh và đoán **Vai trò** cho từng luồng: *Customer / RFQ*, *Customer PO*, *Internal*, *Material purchase*, *Sub-vendor / finishing*, *Shipping & billing*. Sửa vai trò nếu cần rồi bấm **Thêm N luồng vào bản đồ**. Mọi trang tìm kiếm hoặc nhãn trong Gmail đều dùng được theo cách này.
4. **Ghi quyết định, cam kết và câu hỏi.** Trong **Tìm thấy trong email này**, bấm **Thêm** trên quyết định, việc cần làm, hạn chót hoặc câu hỏi được phát hiện. Hoặc bôi đen một câu trong email rồi bấm **◆ Quyết định**, **● Cam kết** hoặc **? Câu hỏi** trên thanh nhỏ hiện ra. Mỗi mục giữ nguyên câu trích dẫn, người gửi, ngày gửi và liên kết về đúng email.
5. **Liên kết các luồng.** Nối các luồng bằng nhãn như *vật tư cho*, *nhà cung cấp phụ của*, *đầu vào cho* hoặc *chặn*, từ khung bên hoặc thẻ **Gợi ý**. Khi luồng A *chặn* luồng B, các mục trong B hiện **Bị chặn** cho đến khi các việc còn mở trong A xong, sau đó chuyển thành **Sẵn sàng**.

Luồng được thêm từ kết quả tìm kiếm chỉ lưu bản xem trước. Hãy mở từng luồng một lần trong Gmail để MailMap lấy đủ các email. Mở rộng tất cả email trong luồng (biểu tượng ⤢ trong Gmail) giúp MailMap đọc được nhiều chi tiết nhất.

## 4. Dùng hằng ngày

- **Mở một luồng và bấm biểu tượng MailMap.** Khung bên hiển thị luồng đó. Bấm **Tạo bản đồ** hoặc chọn một bản đồ có sẵn.
- **Quy tắc tự thêm.** Trong thẻ **Bản đồ** của khung bên, đặt tên miền email (`vendor.example`) hoặc từ khóa (`PO-2231`). Mọi luồng bạn mở khớp quy tắc sẽ tự vào bản đồ, và Gmail hiện một thông báo ngắn.
- **Phím tắt.** `Alt+Shift+M` thêm luồng đang mở vào bản đồ dùng gần nhất. Đổi phím tại `chrome://extensions/shortcuts`.
- **Cam kết** có người phụ trách và hạn chót (bấm **Sửa** trong khung bên), hiện *Quá hạn* màu đỏ khi trễ, và được đánh dấu khi xong.
- **Chờ phản hồi.** Một cam kết đang *chờ* sẽ chuyển sang **Cần xem lại** khi người khác trả lời trong luồng đó. Bạn chọn **Đã giải quyết bằng thư này** (phản hồi được lưu làm bằng chứng) hoặc **Vẫn đang chờ**.
- **Nhắc theo dõi.** Sửa một mục và đặt ngày giờ *theo dõi*. Chrome hỏi quyền thông báo một lần. Đến giờ, bạn nhận một thông báo chung "A project follow-up is due." (không có tên người hay tiêu đề email), và **Tóm tắt** liệt kê các việc cần theo dõi.
- **Trả lời trong Gmail.** Trong Bản đồ đầy đủ, mở rộng một email và chọn **Trả lời trong Gmail**. MailMap mở Gmail, kiểm tra đúng hộp thư, đúng cuộc hội thoại và đúng email, rồi mới mở khung soạn thư trả lời. Bạn tự xem lại và bấm gửi.
- **Bắt đầu email liên quan.** Tạo một email theo dõi mới trong Gmail. Khi luồng đã gửi được mở lại, MailMap đề nghị **Gắn vào bản đồ** để thêm và liên kết chỉ bằng một lần bấm.
- **Gỡ một luồng.** Nếu luồng có mục đã ghi hoặc liên kết, MailMap cho bạn xem những gì bị ảnh hưởng và chọn **Gỡ và giữ lại các mục** hoặc xóa luôn các mục. **Hoàn tác** khôi phục tất cả.

## 5. Các chế độ xem của Bản đồ đầy đủ

Bấm **Bản đồ đầy đủ ↗** trong khung bên. Chuyển chế độ xem ở góc trên bên trái; lựa chọn của bạn được ghi nhớ.

- **Tóm tắt** (mặc định): dự án đang ở đâu. Mỗi giai đoạn (Khách hàng, PO, Vật tư, Nhà cung cấp phụ, Vận chuyển) có một ô cho biết *Đến lượt bạn*, *Đang chờ họ* hay *Đã cập nhật*. Bên dưới là **Đến lượt bạn** (người khác viết sau cùng, cũ nhất lên trước), **Đang chờ người khác** (bạn viết sau cùng từ 2 ngày trở lên mà chưa có trả lời), **Hạn chót trong 3 tuần tới** (quá hạn hiện màu đỏ), **Các quyết định đến nay**, câu hỏi đang mở và việc cần làm.
- **Dòng thời gian:** mỗi luồng một làn, có chấm cho từng email, dấu cho quyết định và cam kết, đường liên kết và vạch ngày hôm nay. Hạn chót được gợi ý hiện thành cờ vào đúng ngày.
- **Sơ đồ tư duy:** dự án → vai trò → luồng → quyết định và cam kết. Thu gọn nhánh bằng **+/−** và dùng **Tìm trong bản đồ** để làm nổi bật kết quả.
- **Luồng công việc:** mỗi giai đoạn một cột, có mũi tên cho các liên kết.
- **Kết nối:** một luồng ở giữa, các luồng đầu vào bên trái, các luồng nó dẫn tới bên phải.
- **Kanban:** *Câu hỏi đang mở*, *Cần làm*, *Đã xong* và *Quyết định*, cùng cột *Gợi ý từ email*. Kéo thẻ sang *Đã xong* để đóng.

Sơ đồ tư duy, Luồng công việc và Kết nối hỗ trợ phóng to/thu nhỏ (− / % / + / **Vừa khung**), Ctrl/⌘ + cuộn chuột, và kéo vùng trống để di chuyển. Bấm vào một luồng để mở các email, hoặc vào một mục để tìm nó trong sổ ghi, nơi mỗi mục có nút **Mở trong Gmail**.

## 6. Gợi ý MailMap tìm giúp bạn

MailMap đọc email ngay trên máy của bạn, không dùng AI, không cần mạng, rồi gợi ý những gì nên thêm. Bạn luôn là người xác nhận; không có gì được thêm tự động.

**Trong từng email** (bỏ qua phần trích dẫn thư cũ và chữ ký):

- **Quyết định:** "we decided / agreed / approved", "PO released", "please proceed", "go with"…
- **Việc cần làm và cam kết:** "I will…", "please send / confirm / quote…", "can you…", "need to…"
- **Hạn chót:** ngày tháng được tính theo ngày gửi email, như "by Friday", "Dec 3", "12/12/2026" (đọc theo ngày/tháng), "within 10 business days", "lead time 3 weeks", "EOD", "end of month".
- **Câu hỏi còn mở:** các câu kết thúc bằng dấu "?".

Bộ đọc hiện nhận diện cách diễn đạt tiếng Anh. Thêm các gợi ý từ khung bên (**Tìm thấy trong email này**) hoặc từ **Bản đồ đầy đủ → Gợi ý → Tìm thấy trong nội dung email**, nơi bạn có thể đổi loại, ngày hoặc người phụ trách trước khi thêm. **Bỏ qua** ẩn hẳn một gợi ý. MailMap chỉ lưu các câu khớp (tối đa 10 câu mỗi email), không lưu toàn bộ nội dung.

**Giữa các luồng**, MailMap tìm những gì gắn kết một dự án: số PO, RFQ, SOC và mã linh kiện, mác vật liệu (SUS304, 6061-T6…), số lượng (50 pcs), người và công ty. Sau đó gợi ý:

- **Liên kết giữa các luồng**, kèm chiều và lý do ("Both mention MKR261118001 · Same quantity 50 pcs"). Bấm **Liên kết** hoặc **Không liên quan**. ⇅ đảo chiều liên kết. Liên kết gợi ý hiện bằng nét đứt màu cam trong Sơ đồ tư duy, Luồng công việc và Kết nối.
- **Xếp hạng kết quả tìm kiếm** sau khi tìm trong Gmail, lý do hiện bằng màu xanh lá.
- **Tìm nhanh:** nút bấm một lần cho từng mã tham chiếu, mác vật liệu, số lượng và tên miền nhà cung cấp.
- **Luồng từ các bản đồ khác** rõ ràng thuộc về bản đồ này.

## 7. Theo dõi phản hồi mới

Bật **Theo dõi bản đồ này** ở đầu Bản đồ đầy đủ hoặc trong thẻ **Bản đồ** của khung bên. Khi một luồng đã có trong bản đồ xuất hiện trong danh sách hộp thư, nhãn hoặc kết quả tìm kiếm của Gmail, MailMap ghi lại ngày và số email của luồng. Khi có thay đổi sau đó, luồng được đánh dấu trong thẻ **Bản đồ** và trong **Tóm tắt**, kể cả khi khung bên đang đóng.

Chọn **Mở luồng** để MailMap lấy phản hồi mới; dấu sẽ tự xóa khi MailMap khớp được các email mới. Tắt theo dõi sẽ xóa các dấu. Tính năng này hoạt động khi Gmail đang hiển thị các dòng email liên quan của tài khoản đó.

## 8. Xem xét đơn hàng với nhà cung cấp

Dùng tính năng này để đối chiếu một đơn hàng giữa thư từ của bên mua và nhà cung cấp từ các tệp email đã xuất. Đây cũng là cách đưa thư cũ vào bản đồ.

1. Trong Bản đồ đầy đủ, chọn **Nhập email đơn hàng**, nhập địa chỉ hộp thư mà các tệp được xuất ra, rồi chọn cùng lúc các tệp `.eml` và `.mbox` của đơn hàng.
2. Xem trước các nhóm luồng, chọn một nhóm và tạo bản đồ đơn hàng.
3. Trong **Tóm tắt**, xem mục **Lệch thông số & rủi ro tiến độ**. Mỗi rủi ro trích dẫn cả hai nguồn; bấm liên kết luồng để xem ngữ cảnh. Số tệp đính kèm đọc được cho biết MailMap đã đọc những gì. Tệp đính kèm bị thiếu hoặc PDF dạng ảnh quét có thể khiến một chỗ sai lệch không được phát hiện.
4. Tự xác nhận hoặc bỏ qua từng rủi ro, rồi sửa hoặc sao chép bản nháp email theo dõi được gợi ý.

Khi đã cài đặt nhà cung cấp AI, **Xem xét bằng AI** trên một rủi ro chỉ gửi hai đoạn trích dẫn, ngày của chúng, tên tệp đính kèm và các giá trị bị đánh dấu cho nhà cung cấp đó. Chế độ PRD-strict tắt tính năng xem xét đơn hàng.

**Nhập từ lịch sử Gmail:** vào <https://takeout.google.com>, chỉ chọn **Mail** và các nhãn cần thiết, tải về và giải nén. Trong Bản đồ đầy đủ, bấm **Nhập mbox**, lọc theo tiêu đề, người hoặc nhãn, đánh dấu các luồng và thêm vào bản đồ. Luồng nhập vào giữ nguyên mã luồng của Gmail, nên khi mở lại trong Gmail vẫn là cùng một mục và **Mở trong Gmail** hoạt động bình thường.

## 9. AI (tùy chọn)

AI **tắt sẵn**, và bộ quét của MailMap vẫn hoạt động khi không có AI. Để bật, mở thẻ **✦ AI** trong khung bên, đánh dấu **Dùng AI để gợi ý**, chọn một nhà cung cấp và bấm **Lưu**. Nhà cung cấp chỉ nhận yêu cầu khi bạn bấm **✦ Nhờ AI / Hỏi AI** hoặc **Xem xét bằng AI**, và mọi gợi ý từ AI vẫn chờ bạn bấm xác nhận. Chế độ PRD-strict chặn tất cả nhà cung cấp.

| Nhà cung cấp | Bạn cần gì | Dữ liệu đi đâu |
| --- | --- | --- |
| **Gemini Nano**, chạy trên máy này (riêng tư nhất) | Chrome máy tính bản 138 trở lên, khoảng 22 GB ổ đĩa trống, GPU trên 4 GB bộ nhớ hoặc 16 GB RAM và từ 4 nhân CPU. Không cần khóa. | Không đi đâu cả. Chạy ngay trong Chrome. Mô hình nhỏ nên gợi ý đơn giản hơn. |
| **Gemini API** | Khóa API từ Google AI Studio | Gemini API của Google. Ở gói miễn phí, Google có thể dùng nội dung yêu cầu để cải thiện sản phẩm; khi bật thanh toán thì không. |
| **Gemini trên Vertex AI** | Dự án Google Cloud đã bật Vertex AI API, cùng khóa API hoặc mã truy cập | Vertex AI trong dự án của chính bạn, theo điều khoản Google Cloud. Phù hợp nhất với doanh nghiệp dùng Google Workspace. |
| **Claude** | Khóa API của Anthropic | API của Anthropic, tính phí vào tài khoản của bạn. Mặc định không dùng dữ liệu API để huấn luyện. |

Chrome hỏi một lần để cho phép đúng trang web mà nhà cung cấp bạn chọn sử dụng (Gemini Nano thì không cần). Khóa API chỉ nằm trong trình duyệt này và không bao giờ có trong tệp xuất.

**Cài đặt**

- **Gemini Nano (nên thử trước):** thẻ ✦ AI → *Gemini Nano*. Thẻ sẽ cho biết máy có hỗ trợ không. Bấm **Tải mô hình** nếu được hỏi (một lần, vài GB; giữ khung bên mở), đánh dấu dùng AI, rồi **Lưu**. Nếu báo *không khả dụng*, kiểm tra `chrome://on-device-internals` hoặc chọn nhà cung cấp khác.
- **Gemini API:** tại aistudio.google.com chọn *Get API key* và tạo khóa. Trong thẻ ✦ AI chọn *Gemini API*, dán khóa, giữ mô hình gợi ý hoặc nhập mô hình khác, đánh dấu dùng AI, **Lưu**, và cho phép trang web khi Chrome hỏi. Nếu cần riêng tư, hãy bật thanh toán cho dự án của khóa.
- **Vertex AI:** tại console.cloud.google.com chọn dự án, bật *Vertex AI API*, rồi vào *APIs & Services → Credentials → Create API key* (giới hạn khóa chỉ cho Vertex AI API). Trong thẻ ✦ AI chọn *Gemini on Vertex AI* và nhập mã dự án, vị trí (`global` hoặc một vùng như `us-central1`), khóa và mô hình. Nếu không có khóa, chạy `gcloud auth print-access-token` và dán mã nhận được; mã có hiệu lực khoảng một giờ.
- **Claude:** tại console.anthropic.com tạo khóa API. Trong thẻ ✦ AI chọn *Claude*, dán khóa và **Lưu**.

**Nút ✦ Nhờ AI nằm ở đâu:** khung bên → *Luồng này* → **Tìm thấy trong email này**; khung bên → kết quả tìm kiếm; và trong Bản đồ đầy đủ, nút **✦ Nhờ AI** trên thanh trên cùng và trong thẻ **Gợi ý**.

**Những gì được gửi đi:** chỉ khi bạn bấm hỏi AI với nhà cung cấp đám mây, MailMap mới gửi tiêu đề, vai trò, tên người tham gia và tên miền công ty, ngày, bản xem trước đã lưu (tối đa 280 ký tự mỗi email) và các mã tham chiếu của bản đồ đó, cùng kết quả tìm kiếm đang hiện trên màn hình. Khi nhờ AI đọc luồng này, MailMap gửi nội dung luồng đang mở đã bỏ phần trích dẫn thư cũ. Ngoài ra không gửi gì.

## 10. Quyền riêng tư và dữ liệu của bạn

- Dữ liệu được lưu trong `chrome.storage.local` của hồ sơ trình duyệt này. MailMap không có máy chủ và không có công cụ thống kê.
- Quyền truy cập trang web duy nhất là `mail.google.com`. Nếu bật AI đám mây, Chrome sẽ hỏi thêm quyền cho trang của nhà cung cấp (`api.anthropic.com`, `generativelanguage.googleapis.com` hoặc địa chỉ Vertex AI của bạn).
- Với mỗi luồng trong bản đồ, MailMap lưu tiêu đề, mã luồng và mã email của Gmail, tên và địa chỉ người tham gia, ngày gửi, bản xem trước 280 ký tự mỗi email, cùng các mã tham chiếu, mác vật liệu và số lượng tìm được. Chỉ những luồng bạn thêm vào bản đồ mới được lưu.
- **Tách biệt tài khoản:** mỗi bản đồ thuộc về tài khoản Gmail đã tạo ra nó. Khung bên chỉ hiện bản đồ của tài khoản đang mở, và quy tắc tự thêm chỉ chạy trong tài khoản đó.
- **Công tắc quyền riêng tư** (khung bên → **Bản đồ → Quyền riêng tư**): **Chế độ PRD-strict** chỉ lưu siêu dữ liệu (tiêu đề, người tham gia, ngày, mã). Chế độ này không giữ bản xem trước hay câu trích dẫn, tắt AI và xóa nội dung đã lưu. *Chế độ cá nhân* (mặc định) đọc nội dung email ngay trên máy này.
- **Két mã hóa trên máy:** trong **Cài đặt (⚙) → Két mã hóa trên máy**, đặt mật khẩu (tối thiểu 8 ký tự) để mã hóa bản đồ đã lưu bằng AES-256-GCM khi két bị khóa.
- **Sao lưu và chuyển máy:** **Xuất** lưu bản đồ thành tệp JSON (không bao giờ kèm khóa API). **Nhập** khôi phục chúng trên máy khác. Việc đồng bộ giữa các thiết bị chỉ thực hiện bằng xuất và nhập.
- **Xóa toàn bộ dữ liệu MailMap** xóa bản đồ, các mục, liên kết, lời nhắc và khóa API đã lưu khỏi trình duyệt này.

Xem đầy đủ [chính sách quyền riêng tư](privacy-policy.vi.md).

## 11. Ngôn ngữ

Giao diện có tiếng Anh và tiếng Việt. Dùng nút **EN / VI** trong khung bên hoặc Bản đồ đầy đủ; lựa chọn được lưu và áp dụng cho cả hai. Nội dung email, câu trích dẫn và tiêu đề luồng giữ nguyên như bản gốc. Tên vai trò dựng sẵn, lý do liên kết và bản nháp email theo dõi được tạo tự động vẫn bằng tiếng Anh, và bộ quét nhận diện cách diễn đạt tiếng Anh.

## 12. Xử lý sự cố

Thẻ **Luồng này** trong khung bên cho biết MailMap đang thấy gì:

| Thông báo hoặc vấn đề | Cách xử lý |
| --- | --- |
| *Gmail chưa được mở* | Bấm **Mở Gmail**. |
| *Hãy mở một cuộc trò chuyện email* | Bạn đang ở danh sách hộp thư. Bấm vào một email. |
| *Hãy tải lại tab Gmail một lần* | Gmail đã mở trước khi bạn cài hoặc cập nhật MailMap. Bấm nút hoặc tải lại tab. |
| *MailMap không đọc được cuộc trò chuyện này* | Bấm **Sao chép thông tin chẩn đoán** và đính kèm vào báo lỗi. Thông tin chỉ gồm cấu trúc trang, không có nội dung email. |
| "Manifest file is missing or unreadable" | Bạn đã chọn thư mục bên ngoài. Bấm **Load unpacked** lần nữa và chọn thư mục **`extension`** bên trong. |
| MailMap ngừng chạy sau khi dọn thư mục Downloads | Đặt `extension` vào một thư mục cố định, xóa thẻ bị lỗi trên `chrome://extensions` và nạp lại. |
| Chrome hiện cảnh báo "Developer mode extensions" | Bấm **Cancel** (Hủy), đừng bấm *Disable* (Tắt), để tiếp tục dùng MailMap. |
| Không thấy bản đồ của tài khoản khác | Bản đồ tách riêng theo tài khoản Gmail. Kiểm tra tài khoản đang mở trong tab. |

Khung bên luôn đi theo tab Gmail bạn dùng gần nhất, nên vẫn hoạt động khi bạn đang xem Bản đồ đầy đủ.

## 13. Giới hạn hiện tại

- Bộ đọc email dùng quy tắc. Nó bỏ sót các cách diễn đạt chưa có quy tắc và đôi khi đánh dấu nhầm một câu không phải việc cần làm, vì vậy mọi thứ đều chờ bạn xác nhận. Ngày dạng 03/04 được đọc theo ngày/tháng.
- MailMap đọc trang web của Gmail. Nếu Google thay đổi trang, việc ghi nhận luồng có thể lỗi cho đến khi MailMap được cập nhật; các phần còn lại vẫn hoạt động.
- Email đang thu gọn hiển thị ít chi tiết hơn, nên ngày và bản xem trước có thể thiếu cho đến khi bạn mở rộng.
- Trên trình duyệt, MailMap chỉ hỗ trợ Gmail. Các ứng dụng email khác dùng được qua việc nhập tệp `.mbox` hoặc `.eml`.
- Mỗi lần dùng trên một thiết bị. Chuyển dữ liệu bằng xuất và nhập.
