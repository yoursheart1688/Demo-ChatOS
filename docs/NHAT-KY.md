# Nhật ký công việc — ChatOS (OSTAI)

Mỗi ngày một mục, ngày mới nhất ở trên. Ghi: đã làm gì, kết quả, việc còn dở.

---

## 22/12/2026

### Bản đồ thế giới ở tab Giao hàng
- Tìm địa chỉ được mọi nước (vẫn ưu tiên quanh quán); dán toạ độ / link Google Maps ở nước nào cũng được.
- Hình bản đồ (Leaflet 1.9.4 + OpenStreetMap, miễn phí) kéo, phóng to được: chưa chọn thì thấy cả thế giới với ghim quán; chọn rồi thì ghim quán + khách.
- Xa hơn 50 km (sửa ở `SHIP_PRICE.maxKm`) hoặc nước khác: ghi "Ngoài vùng giao — cần kiểm tra lại với chủ quán", không tính tiền, không lên đơn giao được; AI cũng không báo phí.
- Codex làm phần giao diện bản đồ, Claude làm máy chủ, test và gộp.

### Thả cảm xúc 2 chiều: quán ↔ khách trên mọi kênh
- Khung chat web: khách có nút ☺ cạnh mỗi tin để thả cảm xúc; thấy cảm xúc quán thả sau tối đa 2,5 giây.
- Messenger / Instagram / Zalo: quán thả thì tự gửi sang kênh của khách; khách thả thì webhook lưu lại và nhân viên thấy ngay.
- Bên nhân viên: góc bong bóng hiện cả cảm xúc của khách và của quán; danh sách chat hiện "Khách đã thả ❤️ vào một tin nhắn".
- Migration `0038_guest_reactions.sql` (cột `guest_reaction`, `reaction_at`). API mới `POST /api/v1/chat/messages/:id/reaction`.
- **Chủ quán cần bật:** trong ứng dụng Meta, mục Webhooks, tích `message_reactions` (cả Page và Instagram). Trong ứng dụng Zalo, mục Webhook, bật sự kiện "người dùng thả cảm xúc" (`user_reacted_message`). Chưa bật thì khách thả trên Messenger / Zalo nhân viên không thấy, nhưng chiều quán → khách vẫn chạy.
- Đã thử 2 trình duyệt (khách và nhân viên). 118/118 test qua (thêm 9 test).

### Thả cảm xúc cho tin nhắn (như Messenger)
- Rê chuột vào tin, bấm ☺ để mở thanh 6 cảm xúc: ❤️ 😆 😮 😢 😠 👍. Cảm xúc hiện ở góc dưới bong bóng. Bấm lại đúng cảm xúc đó, hoặc bấm vào nó ở góc bong bóng, để bỏ.
- Mỗi tin một cảm xúc của quán. Lưu trên máy chủ (migration `0037_message_reactions.sql`, cột `svc_inbox.messages.reaction`), nên mọi máy nhân viên thấy ngay.
- API `PUT /api/v1/inbox/messages/:id/reaction`.
- Đã thử trên trình duyệt. 109/109 test qua (thêm 2 test).

### Tab Giao hàng chạy riêng, không phụ thuộc đơn
- Tìm địa chỉ → hiện bảng địa chỉ · km · phí ship. Có đơn hay chưa đều dùng được, và không sửa vào đơn, nên hết lỗi "Không tìm thấy đơn" khi đơn trên panel đã cũ.
- Bỏ phần shipper (tên / SĐT shipper, Đặt shipper, chỉnh tiền ship, shipper thu của khách, chép cho shipper) theo ý chủ dự án.
- Lên đơn hay huỷ đơn không xoá địa chỉ đã chọn. Lên đơn vẫn dùng địa chỉ này nếu có (đơn giao tận nơi).
- Đã thử trên trình duyệt: tìm địa chỉ trước khi lên đơn, sau khi lên đơn, và đổi địa chỉ đều đúng. 107/107 test qua.

### Mẫu trả lời nhanh về lại nút ⋯
- Bỏ khối "⚡ Mẫu trả lời nhanh" trong tab Khách. Mẫu trả lời chỉ còn ở nút ⋯ trên đầu panel, như trước 21/12.
- File CSS đổi tên thành `08-notes.css` (chỉ còn phần ghi chú).
- Đã chụp màn hình kiểm tra. 107/107 test qua.

### Xoá code của bản khách sạn cũ
- **File đã xoá:**
  - `backend/src/legacy/`: giá phòng, đặt cọc payOS, văn bản thoả thuận.
  - `customer/companions.ts` và `companion-routes.ts` (người đi cùng).
  - `ai/reception.ts`: lễ tân dự phòng cho phòng, không còn chỗ nào gọi tới. Phần còn dùng (đọc lịch sử chat, câu hỏi chờ chủ quán) đã chuyển sang `ai/knowledge.ts`.
  - `backend/supabase/tests/double_booking.sql`.
  - 8 test của bản cũ.
- **Đã gỡ:**
  - Vòng lặp nhả phòng giữ chỗ (30 giây / lần) trong server.
  - Dữ liệu mẫu phòng / dịch vụ trong `seed.sql`.
  - Các biến `PAYOS_*` trong `.env.example`.
  - CSS người đi cùng.
- **Chưa đụng:**
  - Các bảng cũ trong database (schema `public`, `guest_companions`) vẫn còn trên web thật. Xoá bảng là việc không lấy lại được, nên cần chủ dự án đồng ý trước.
  - Migration cũ giữ nguyên, vì web thật đã chạy chúng.
- **Kiểm tra:**
  - Kiểm tra kiểu không lỗi; 107/107 test qua.
  - Màn hình giống trước.

### Sắp xếp lại dự án cho nhóm 5 người (backend / frontend)
- Chia thành 2 thư mục:
  - `backend/` gồm `src`, `tests`, `supabase`;
  - `frontend/` gồm `index.html`, giao diện nhân viên `chatos/`, khung chat khách `widget/`, file tĩnh `public/`.
- Tách giao diện nhân viên thành nhiều file theo từng phần màn hình:
  - `chatos.js` (1.919 dòng) → 26 file trong `frontend/chatos/js/`;
  - `chatos.css` → 10 file trong `frontend/chatos/css/`.
  - Server ghép lại khi tải trang (`backend/src/gateway/frontend-assets.ts`).
  - Đã chụp màn hình so trước / sau: giống hệt (chỉ khác đồng hồ).
- Mỗi file code có chú thích đầu file.
- Đổi tên `gateway/fnb.ts` → `gateway/composite-routes.ts`.
- Căn lề toàn bộ code bằng Prettier (`npm run format`).
- Test mới `backend/tests/frontend.test.ts` kiểm tra file ghép đúng cú pháp và đủ mọi file nguồn.
- Tài liệu mới:
  - `docs/README.md` (mục lục);
  - `docs/CAU-TRUC-DU-AN.md` (file nào làm gì);
  - `docs/LAM-VIEC-NHOM.md` (cách lấy code sau khi sắp xếp, tạo nhánh, luật code).
- Sửa mọi đường dẫn cũ trong tài liệu.

### Chia ChatOS thành micro-service, mỗi service một database riêng
- 10 service trong `src/svc/`: auth, shop, order, payment, shipping, booking, inbox, customer, channel, ai. Mỗi service tự giữ logic, API (`routes.ts`) và cổng `index.ts`; service khác chỉ được gọi qua cổng này.
- Database: mỗi service một schema riêng (`svc_order`, `svc_booking`…), migration 0036 chuyển bảng về đúng service. Bản khách sạn cũ giữ ở `public` (`src/legacy/`).
- Bỏ hết truy vấn chéo: ví dụ payment hỏi order và customer thay vì join bảng; danh sách chat lấy hội thoại ở inbox rồi hỏi theo lô đơn / đặt bàn / hồ sơ khách.
- Gateway (`src/server.ts` + `src/gateway/`) không đọc database, chỉ định tuyến và gộp dữ liệu.
- Test `tests/boundaries.test.ts` khoá ranh giới (service đọc bảng của service khác → test báo lỗi). Tài liệu: `docs/MICROSERVICES.md`.
- Giai đoạn 2 (tách hẳn ra server / database riêng) đã có lộ trình trong tài liệu; chưa làm vì tốn thêm tiền máy chủ.

---

## 21/12/2026

### Tab Giao hàng chỉ còn ô tìm địa chỉ
- Theo chủ dự án: nhân viên tự tìm địa chỉ và đặt shipper. Đơn chưa có địa chỉ thì tab Giao hàng không nhắc "Đơn … chưa có địa chỉ giao" nữa.

### AI tự học chữ viết tắt mới + tự tra đơn / bàn của khách
- Công cụ `learn_shorthand`: gặp chữ viết tắt / viết sai mới mà hiểu chắc (vd. "kb" = không biết, "zìa" = về), AI lưu vào bảng `ai_shorthand` (migration 0033); từ đó cả AI lẫn bộ trả lời dự phòng hiểu ngay. Chỉ lưu chữ có thật trong tin khách vừa gửi, 1 chữ, nghĩa ngắn.
- Công cụ `my_orders`: khách hỏi đơn / bàn của mình → tra trạng thái thật. Code tra sẵn và đưa cho AI; AI nói "đang làm / đang giao / đã nhận tiền" trái hệ thống thì `fixStatusClaims` thay bằng câu đúng.
- Thêm chữ lóng có sẵn: thui, nka, lém, mih, mag, kb, bik, hum, dzui….
- `/version` báo thêm AI đang dùng (gemini / none) và mã lỗi AI gần nhất, để tìm lỗi trên web thật.

### Tập AI trả lời khách (thử thật ~60 tình huống với Gemini) + xưng anh/chị theo tên
- Xưng hô theo tên (ý chủ quán): tên rõ nam → "anh" (Tuấn, Hùng, có "Văn"), rõ nữ → "chị" (Lan, Hương, có "Thị"), tên dùng cho cả hai (Minh, Anh, Linh, Hà, Khánh…) → "anh/chị". Khách tự xưng ("a muốn…", "c lấy…") thì theo khách. Tên lấy từ hồ sơ / tin "tên + SĐT" / "tên X" / tên Zalo (`titleFor`, `selfTitle`, `nameNextToPhone`).
- Chỉ lên đơn / giữ bàn khi tin cuối của khách là lời đồng ý thật (`guestSaysYes`): trước đây khách chỉ gửi thêm tên sau khi AI đọc lại đơn là AI lên đơn luôn.
- Chặn SĐT sai (`validPhone`: 10 số bắt đầu 0, hoặc +84), chặn báo phí ship cho cả quận (`vagueAddress`).
- Giờ mơ hồ ("mai 7h") → AI hỏi sáng hay tối (`ambiguousHour`). Sửa lỗi đọc "7h còn" thành "7 giocon".
- Gemini quá tải (503) → hỏi lại sau 1,5 giây rồi hỏi mẫu dự phòng gemini-3.1-flash-lite (`geminiGenerate`, đổi bằng LLM_BACKUP_MODEL) trước khi dùng câu soạn sẵn (câu soạn sẵn không hiểu ngữ cảnh).
- Bài học thêm trong `docs/AI-HOC.md`: không khen vị / không gian quán, không bịa cách thanh toán / thời gian làm món, dị ứng nói rõ theo tên + mô tả món, hỏi đường thì gửi địa chỉ + link Google Maps, câu "hỏi lại quán" nhắc đúng điều khách hỏi.

### AI học cách trả lời khách + đọc chữ viết tắt
- `docs/AI-HOC.md` thêm mục "Đọc tin khách viết tắt, không dấu, gõ sai" (bảng ko/dc/j/z/bn/mik/sđt/7h30/20k…, tên món không dấu, ví dụ) và "Mẫu trả lời khách" (gợi ý món, khách giục, khiếu nại, huỷ/đổi, xin giảm giá, chào tạm biệt). AI luôn trả lời có dấu, không bắt chước viết tắt.
- Bộ trả lời theo luật (khi chưa có khoá AI) và bộ dò khiếu nại cũng hiểu chữ viết tắt (`expandShort` trong `src/services/extract.ts`).
- Tin khách viết tắt / không dấu: AI thật nhận kèm bản đã giải nghĩa và danh sách món trong thực đơn khớp với tin (`menuMatches`), để không bảo "quán không có" món đang bán (thử thật: "cf sua da" trước đây bị trả lời là không có).

### Trình duyệt luôn lấy bản giao diện mới
- Trang, `chatos.js`, `chatos.css`, `widget.js` gửi `cache-control: no-cache`: trước đây trình duyệt có thể giữ file cũ nên sửa xong trên web mà máy nhân viên vẫn chạy bản cũ.

### Bản đồ chặn máy chủ Render → trình duyệt lấy giúp
- Photon và Nominatim chặn máy chủ Render nên trên web thật vẫn báo "Bản đồ đang bận". Giờ máy chủ báo lại link chưa lấy được, trình duyệt của nhân viên (mạng quán không bị chặn) lấy giúp rồi gửi lại (`withBrowserHelp`, POST `/maps/suggest` và `/maps/quote`).

### Tìm vị trí giao hàng chính xác mà vẫn miễn phí
- Dán link Google Maps (kể cả link rút gọn maps.app.goo.gl khách gửi) hoặc toạ độ vào ô tìm → lấy đúng điểm ghim, km tính từ đó. Không cần khoá, không tốn tiền.
- Gõ số nhà mà bản đồ chưa có → ước lượng vị trí giữa 2 số đã biết gần nhất cùng dãy chẵn/lẻ (vd. 375 và 391 → 383).

### Sửa lỗi "Bản đồ đang bận" trên web thật
- Photon (dịch vụ tìm địa chỉ miễn phí) hay chặn máy chủ dùng chung như Render. Giờ lỗi thì thử lại 1 lần rồi tìm bằng Nominatim (cũng OpenStreetMap); nhật ký Render ghi rõ dịch vụ nào lỗi, mã gì.

### Bản đồ Google cho phần giao hàng
- Có `GOOGLE_MAPS_API_KEY` (bật Places API (New) + Routes API) thì ô tìm địa chỉ dùng Google: đúng số nhà như app Grab, km tính theo đường xe máy. Không có khoá hoặc khoá lỗi thì tự quay về OpenStreetMap.

### Tìm địa chỉ giao hàng đúng hơn
- OpenStreetMap thiếu phần lớn số nhà ở VN và chưa biết tên quận cũ (gõ "142 Lê Lợi" ra "125 Lê Lợi", "25 Lê Thánh Tôn" ra "25 Lê Duẩn"). Giờ gõ số nhà + tên đường thì gợi ý đầu là đúng chữ đã gõ, km tính gần đúng theo con đường đó; gợi ý sai tên đường bị bỏ (`suggestPlaces` trong `src/services/maps.ts`).

### Nút "🤖 AI trả lời tiếp"
- Nhân viên nhắn khách thì AI tạm dừng 10 phút, chat chuyển hẳn cho nhân viên thì AI dừng tới khi được gọi lại. Nút ở đầu khung chat (chỉ hiện lúc AI đang dừng) cho AI trả lời tiếp ngay; khách đang chờ thì AI trả lời luôn tin cuối (`replyAsAi`, cột `ai_resumed_at`).

### Web không ngủ trên Render miễn phí
- Web tự gọi địa chỉ công khai của mình 10 phút một lần (`src/server.ts`), nên khách không phải chờ web thức dậy. Tắt bằng `KEEP_AWAKE=0`.

### AI làm nhân viên booking F&B
- Thi thử bằng Gemini thật, sửa các lỗi lộ ra: tạo đơn trùng khi khách nói "chốt" (so món theo thực đơn), đặt bàn kèm món mà món không được lưu (`book_table` nhận `items`, tạo đơn ăn tại quán), giữ bàn / lên đơn khi khách chưa xác nhận (`guestConfirmed`), đoán giới tính theo tên.
- Hết bàn, ngoài giờ, món không có: AI nhận được lý do để mời khách chọn lại. Đơn AI lên xong thì gắn cờ nhắc nhân viên gửi QR.

### AI vui vẻ, luôn trả lời khách
- Theo chủ dự án (thay cho quy tắc "không biết → im lặng"): AI đáp mọi tin nhắn bằng giọng vui vẻ. Chuyện ngoài lề thì tự đáp ngắn; câu về quán mà chưa có dữ liệu thì nói sẽ hỏi lại quán và gắn cờ "Cần nhân viên". Khách khiếu nại, dị ứng thì nhẹ nhàng, không đùa. Vẫn không bịa, không giảm giá.

### ✦ Tích hợp chọn sẵn món vào giỏ
- Theo chủ dự án (thay cho quy tắc "lên món làm tay"): bấm ✦ Tích hợp, AI đọc chat và điền giỏ ở tab Món. Không ghi đè món nhân viên đã chọn, không chọn lại món đã lên đơn. Lên đơn, gửi QR, địa chỉ giao và shipper vẫn do nhân viên làm.

### Bill QR chỉ tính tiền món, tiền ship riêng
- Theo chủ dự án: QR và tổng thanh toán chỉ gồm tiền món, không địa chỉ, không phí ship. Tiền ship shipper thu riêng (đơn đã trả tiền món thì shipper chỉ thu ship).
- Đơn đã thanh toán vẫn tìm / đổi được địa chỉ giao để đặt shipper. Bỏ hẳn nút "✓ Khách đã nhận món". Đơn cũ chưa gửi QR được tính lại (`0031_total_food_only.sql`).

### AI không tự lên đơn giao tận nơi
- Theo chủ dự án: khách chốt đơn giao thì AI gắn cờ "Cần nhân viên" kèm món, địa chỉ, tên, SĐT và báo khách chờ xác nhận. Nhân viên tự lên đơn. Đơn mang về AI vẫn lên được; khách hỏi phí ship AI vẫn trả lời.

### Chạy miễn phí trên Render + Supabase
- Thêm `render.yaml`. Khi dùng Postgres, ảnh / tệp / tin thoại nằm trong DB (migration `0030_files_in_db.sql`), nên web ngủ không mất. Chạy trên máy vẫn lưu trong `.data`.
- Sửa các chỗ không chạy được với Supabase: quyền `auth.*`, số thứ tự tin trả về dạng chữ, mã hoá đường truyền, web sập khi DB ngắt kết nối. Bật RLS cho mọi bảng.
- Đã thử qua giao thức Postgres với quyền giới hạn như Supabase. Chưa thử trên Supabase và Render thật.

### Chuẩn bị đưa web lên mạng
- Thêm `npm start`: luôn chạy bản chính thức, từ chối mã `demo-staff`. Hướng dẫn: `docs/DUA-LEN-MANG.md`.
- Sửa lỗi thực đơn trống ngay sau lần đăng nhập đầu tiên.
- Giới hạn gửi tin của khách: 30 tin/phút mỗi khách, 120 tin/phút mỗi IP.
- Cập nhật thư viện có lỗ hổng (`@fastify/static` 11, `cross-spawn`). Icon tab dùng biểu tượng mới.

### Sửa câu trả lời mẫu
- Bấm câu mẫu giờ đưa nội dung vào ô soạn tin, con trỏ nằm sẵn để sửa rồi tự gửi. Trước đó bấm không có gì xảy ra vì panel có hàm trùng tên với ô soạn tin.
- Đã thử trên Chrome cỡ máy tính và điện thoại; 85/85 test qua.
- File: `public/chatos.js`.

---

## 20/12/2026

### Tóm tắt hôm nay
| Việc | Trạng thái |
|---|---|
| Lưu toàn bộ code web ChatOS (44 file) và theme Claude / Codex (27 file) | ✅ Commit `8025020`, `86a956e` |
| Panel trời sáng cho Codex, trời đêm cho Claude trong Orca | ✅ Đã cài, đã commit |
| Dọn tài liệu: prompt theme vào `docs/theme-claude/` và `docs/theme-codex/`, sửa lại link | ✅ Đã commit |
| Bong bóng tin nhân viên màu xanh trời nhạt | ✅ Commit `ccff35e` |
| Menu ⋯ của tin nhắn: thu hồi, sửa, xoá phía bạn | ✅ Commit `ccff35e` |
| Khách gửi tin liên tục, bỏ giới hạn 4 giây | ✅ Commit `ccff35e` |

Tất cả nằm trên nhánh `chatos-cap-nhat-12-2026`, đã đẩy lên GitHub; chưa gộp vào `main`.

Kiểm tra: tsc qua, **85/85 test qua**, thử thật trên trình duyệt. Việc còn mở: `docs/VIEC-CAN-LAM.md`.

### Logo mới trên thanh đầu trang
- Góc trái: logo "ChatOS by Yours Hearth" thay logo cũ in sai chữ "ChatOST". Góc phải: logo Yours Hearth. Cả hai nền trong suốt; màn hình nhỏ chỉ hiện biểu tượng.
- Nhãn "Trợ lý AI · Trực tuyến" có nền xanh đậm cho dễ đọc; dời mây khỏi chữ.
- Còn lại: icon trên tab trình duyệt vẫn là `chatos-logo.png` cũ.
- File: `index.html`, `public/brand/chatos-yours-hearth.png`, `public/brand/yours-hearth.png`.

### Voice, đính tệp và nút Tích hợp màu cam
- Icon nét mảnh mới cho đính tệp và voice. Khi ghi âm có thanh riêng: huỷ, đồng hồ, sóng âm theo micro thật, gửi. Tin thoại có trình phát mới, tua được.
- Sửa lỗi: tệp chọn cho khách này không còn gửi nhầm sang khách khác (mỗi hội thoại một khay); Enter hai lần không gửi trùng; gửi voice lỗi thì giữ bản ghi để gửi lại; micro không bị bật mãi khi bấm hai lần; tin mới tới không ngắt tin thoại đang nghe.
- Nút **✦ Tích hợp** và tab ChatOS trên điện thoại chuyển sang màu cam.
- Kiểm tra: 85/85 test, 31 tình huống trên Chrome với micro giả. Chưa thử micro thật, Safari/iPhone, Messenger/Zalo thật. Khung chat của khách trên web vẫn dùng trình phát cũ.
- File: `public/chatos.js`, `public/chatos.css`. Nhánh `voice-dinh-tep-dat-ban`.

### Làm lại phần Đặt bàn
- Tab Đặt bàn: form màu cam vàng; giữ bàn xong hiện **phiếu "Đặt bàn thành công"** kiểu vé. Khách chat web cũng thấy phiếu khi AI giữ bàn; nhân viên tự giữ bàn thì không tự nhắn cho khách.
- Đầu khung chat không còn dòng đặt bàn; nhãn giờ đặt trong danh sách chat vẫn giữ.
- Nút **Khách đã đến** / **Khách huỷ** (có hỏi lại) ghi chú vào đoạn chat, chỉ nhân viên thấy: xanh khi đến, đỏ khi huỷ.
- File: `public/chatos.js`, `public/chatos.css`, `src/widget.ts`, `public/widget.js`, `src/services/fnb.ts`, `tests/fnb.test.ts`. Nhánh `voice-dinh-tep-dat-ban`.

### Khách gửi tin liên tục, bỏ giới hạn 4 giây
- Bỏ giới hạn 4 giây ở cả máy chủ (xoá `src/services/send-cooldown.ts`) và khung chat khách. Nút gửi không bị khoá lúc chờ AI; tin hiện ngay, rồi gửi lần lượt theo đúng thứ tự. Một tin lỗi mạng không làm kẹt tin sau.
- Sửa thêm: tin nhân viên gửi sát lúc AI trả lời có thể không hiện bên khách (đã tái hiện được, giờ hiện đủ). Dấu "đang trả lời…" luôn nằm cuối đoạn chat.
- Không đổi: nhân viên vừa nhắn thì AI nghỉ 10 phút, trừ chat đã gửi QR thanh toán.
- Rủi ro: khung chat web không còn lớp chống gửi dồn dập (L11 trong `docs/VIEC-CAN-LAM.md`).
- File: `src/routes/api.ts`, `src/widget.ts`, `public/widget.js`, `tests/routes.test.ts`. Đã commit `ccff35e`.

### Bong bóng tin nhân viên màu xanh trời nhạt
- Nền `#cdeaff` (chuyển màu `#d6eeff` → `#b3defd`), viền `#8ecbf5`, chữ `#0b2f57`. Tin gửi lỗi vẫn nền đỏ nhạt để dễ nhận ra.
- File: `public/chatos.css`. Đã commit `ccff35e`.

### Menu ⋯ cho từng tin nhắn
- Rê chuột vào bong bóng chat → ⋯ → **Thu hồi tin nhắn**, **Chỉnh sửa tin nhắn**, **Xoá phía bạn**. Tin của khách chỉ có "Xoá phía bạn".
- Thu hồi: xoá hẳn nội dung, hai bên thấy "Tin nhắn đã được thu hồi", AI không đọc tin đó nữa. Sửa: hai bên thấy "Đã chỉnh sửa". Xoá phía bạn: chỉ ẩn bên nhân viên, khách vẫn thấy.
- Câu AI đã học từ tin nhắn cũng đổi theo khi sửa và bị xoá khi thu hồi (chỉ với câu học từ hôm nay trở đi).
- Giới hạn: tin đã gửi qua Messenger / Instagram / Zalo / Telegram thật thì không thu hồi hoặc sửa được từ ChatOS; hai mục đó bị khoá và ghi lý do. Không sửa được tin có ảnh hoặc tệp.
- File: `src/services/message-actions.ts`, `supabase/migrations/0029_message_actions.sql`, `src/routes/inbox.ts`, `src/routes/api.ts`, `src/widget.ts`, `public/chatos.js`, `public/chatos.css`. Test: `tests/message-actions.test.ts`. Đã commit `ccff35e`.

### Panel trời sáng cho Codex, trời đêm cho Claude (plugin Orca, không thuộc code web)
- Plugin "Claude & Codex Sky" có hai panel ở thanh bên phải của Orca, cài ở `C:\Users\PC\.orca\codex-sky`.
- **Codex:** trời sáng, mặt trời, mây bay tách rời, nhân vật đám mây tím `>_`. Làm xong thì tỏa nắng, hoa rơi, dòng "Chúc mừng bạn đã hoàn thành!", không pháo hoa.
- **Claude:** trời đêm; làm xong thì có pháo hoa, trăng, mây và sao giữ nguyên.
- Sửa lỗi panel kẹt ở "đang làm" khi phiên còn lệnh chạy nền (vd. `npm run dev`): giờ theo trạng thái riêng của agent.
- Chuyển plugin từ nạp kiểu dev sang **cài chính thức** để dùng lâu dài; quyền giữ nguyên (chỉ đọc workspace và trạng thái agent). Chưa thử tắt mở lại hoặc cập nhật Orca.
- Đã thử với Codex và Claude thật từ lúc làm tới lúc xong. Chưa thử lúc bấm dừng và lúc agent chờ trả lời.
- Prompt, ảnh, cách cài lại, bảng chỉnh nhanh: `docs/theme-codex/PROMPT-THEME-CODEX.md`. Đã commit `86a956e`.

---

## 19/12/2026

### Theme Claude chuyển động trong Orca (mod `sky-garden`, không thuộc code web)
- **Lúc Claude làm:** trời đêm full bề ngang, hiện thẳng, sắc nét giống ảnh mẫu: trăng, mây ô vuông, sao, cây. Làm xong thì tan thành sao (1,2 giây).
- **Làm xong:** cụm gọn ở giữa (64 cột, 8 dòng): nhân vật cam nhún nhảy, pháo bông hai màu, 16 bông hoa, dòng chúc mừng cầu vồng. Gửi tin mới thì tan biến.
- Bản to full bề ngang gây khó chịu nên đã thu gọn. Vẽ bằng Raster + blit cho nhẹ. 12/12 test qua.
- Cài ở `C:\Users\PC\.claude\skills\sky-garden`; bản lưu code trong dự án: `docs/theme-claude/sky-garden/`; các bản cũ ở `C:\Users\PC\.claude\backups\`.
- Prompt, ảnh, bảng chỉnh nhanh: `docs/theme-claude/PROMPT-THEME-CLAUDE.md`. Bảng màu web: `docs/THEME.md`.
- Web có thử full bề ngang do hiểu nhầm, đã hoàn tác hết.
- **Codex:** plugin Orca "Claude & Codex Sky", hai panel bên phải (trời đêm cho Claude, trời sáng cho Codex), cài ở `C:\Users\PC\.orca\codex-sky`, bản lưu `docs/theme-codex/`.
- Còn lại: chủ quán xem thử trong Orca thật (gõ `/reload-plugins`).

### Đổi tên dự án HostIA → OSTAI
- Thư mục `C:\Users\PC\Downloads\HostIA` → `C:\Users\PC\Downloads\OSTAI`. Chữ hiển thị đổi trong README, CLAUDE.md, NHAT-KY, chú thích index.html / chatos.js, dòng log server.
- Giữ nguyên tên kỹ thuật (không vỡ DB / widget đã nhúng): header `x-hostia-key`, bảng `hostia_migrations`, slug `hostia-demo-homestay`, khoá localStorage `hostia_*`, chỗ đánh dấu `__HOSTIA_WIDGET_KEY__`, tên global `HostIAWidget`, migration cũ.

### Đổi sang bảng màu trời xanh – địa cầu – lá xanh
- Thanh trên + đầu panel: xanh coban `#1a4fae` chuyển sang xanh trời `#3d93db` (có vệt sáng); nền xanh trời nhạt `#eaf5fd` + mây trắng; nút chính / Gửi / bộ lọc đang chọn: **lá xanh** `#3ba33a` chữ trắng; liên kết / tên khách / tin AI: xanh coban `#1e6fd0`; tin nhân viên: xanh lá nhạt.
- Kiểm tra: tsc qua, chụp màn hình thật. *Chưa commit.*

### Đổi tên ChatOST → ChatOS
- Đổi toàn bộ chữ hiển thị, mã nguồn, test, tài liệu (README, CLAUDE.md, docs/). Đổi tên file: `public/chatos.js`, `public/chatos.css`, `public/brand/chatos-logo.png` (đường dẫn `/chatos.js`, `/chatos.css`). Khoá localStorage đổi thành `chatos.*` (mã nhân viên / giỏ đã lưu ở trình duyệt cũ không dùng lại).
- Migration cũ giữ nguyên (lịch sử); thêm `0028_rename_chatos.sql` đổi tên quán mẫu thành "ChatOS Bistro" trong DB.
- Còn lại: **ảnh logo** `chatos-logo.png` vẫn in chữ "ChatOST" trong hình — cần file logo mới.
- Kiểm tra: tsc qua, chụp màn hình thật. *Chưa commit.*

### AI không biết → im lặng + cờ "Cần nhân viên"; nhân viên trả lời → AI tự học
- AI (Gemini hoặc dự phòng) không trả lời được câu khách: **không nhắn gì cho khách** (bỏ câu "em đã báo nhân viên…"), chỉ gắn cờ 🔔 "AI chưa trả lời được: <câu khách>". Danh sách chat có bộ lọc mới **🔔 Cần nhân viên**.
- Nhân viên **tự gõ** trả lời trong chat đang có cờ đó → lưu cặp (câu khách, câu nhân viên) vào `kb_chunks` (`learnFromStaff` trong `src/channels/pipeline.ts`, gọi ở route gửi tin của nhân viên). Lần sau khách hỏi tương tự, AI trả lời theo đúng thông tin và cách nhân viên đã trả lời. Tin tự động (QR, "đã thanh toán") và chat không có cờ thì không học.
- Giữ nguyên: khách đòi gặp nhân viên / khiếu nại vẫn được AI đáp "đã báo nhân viên" và chuyển người.
- Thử thật (Gemini): "Quán có chỗ cho thú cưng…" → AI im lặng, có cờ; nhân viên trả lời; khách khác hỏi "Cho chó vào quán được không em?" → AI trả lời đúng câu nhân viên.

### Đổi sang bảng màu trời – biển
- Thanh trên: xanh đại dương `#0b3768` chuyển sang `#1c63a6` có vệt sáng; nền xanh trời nhạt `#eef6fc` + mây trắng; nút chính / Gửi / bộ lọc: xanh trời sáng `#3fa9f5` chữ trắng; liên kết / tin AI: xanh biển `#1f6fb8`; tin nhân viên: xanh cỏ nhạt; avatar xen xanh biển / xanh cỏ.
- Kiểm tra: tsc qua, chụp màn hình thật. *Chưa commit.*

### Đổi sang bảng màu "rừng nắng sớm" + thêm chi tiết cho đỡ đơn điệu
- Thay bảng kem/rêu bằng màu lấy từ ảnh rừng: xanh rừng sâu `#12352c`, xanh ngọc lục `#2e7d4f`, nắng chanh `#c6e05a`, sương bạc hà `#eef5ec`, chữ `#16302a`.
- Chi tiết: thanh trên cùng và đầu panel có gradient + tia nắng chéo; nền trang có quầng sáng; cột danh sách có quầng nắng góc trái; nút Gửi / nút chính / bộ lọc là gradient chanh có bóng; tin AI có vệt xanh bên trái; dòng chat đang chọn có vạch nắng chanh; avatar logo gradient. Widget khách: đầu khung và nút mở cũng gradient.
- Kiểm tra: tsc qua, chụp màn hình thật. *Chưa commit.*

### Đổi màu toàn trang theo bảng màu sáng (kem · xanh rêu · xanh chanh · tím lavender)
- Thanh trên cùng + đầu panel: xanh rêu đậm `#34401a`; nền kem `#f6f0e2`, thẻ `#fffdf8`, viền `#e3d9c1`; nút chính / Gửi / bộ lọc đang chọn: xanh chanh `#c3d14b` (chữ `#2b3010`); liên kết / nút phụ: xanh rêu `#5e7a1e`; tin AI: lavender `#f0eafb` chữ tím khói `#3a2d5e`; chữ: than tím `#2b2733`. Màu cảnh báo / lỗi / thành công và màu từng kênh (Messenger, Zalo…) giữ nguyên.
- File: `public/chatos.css`, `index.html`, `src/widget.ts`, `public/widget.js`, màu avatar trong `public/chatos.js`. Kiểm tra: tsc qua, test routes + integration qua, chụp màn hình thật. *Chưa commit.*

### Dạy AI tách tên + SĐT khách gõ liền một dòng
- `docs/AI-HOC.md` có mục mới **"Đọc tên và số điện thoại khách"** (5 ví dụ: "thái đăng 0932915390", số trước tên, có dấu gạch, có dấu chấm, xuống dòng). Tích hợp (Gemini) đọc mục này mỗi lần chạy (`aiSection` trong `src/services/agent.ts`); chủ quán thêm ví dụ vào đó là AI học theo. Tên AI trả về được viết hoa ("thái đăng" → "Thái Đăng").
- Bộ đọc theo luật (khi Gemini bận / lỗi, `src/services/extract.ts`): sửa 2 lỗi — số đứng trước tên không lấy được tên; "Lê Thái Đăng - 0932…" dính dấu gạch.
- Kiểm tra: tsc qua; test mới trong `tests/extract.test.ts`, `tests/ai-hoc.test.ts`; các file test đều qua khi chạy riêng (chạy chung bị quá giờ vì máy chỉ còn ~2,6 GB RAM trống). Thử thật với Gemini: quán xin tên + SĐT → "0932915390 thái đăng" và "thái đăng 0932915390" đều ra Thái Đăng · +84932915390. *Chưa commit.*

### Lên món + shipper làm tay, không liên quan AI
- Theo chủ dự án: ✦ Tích hợp **chỉ điền Thông tin khách** (tên, SĐT, quốc gia, địa chỉ khách đưa) + tóm tắt. Bỏ hẳn việc AI đọc món để điền sẵn giỏ (`orderDraftFromChat` trong `src/channels/pipeline.ts`, `draft_order` của `/analyze`, phần điền giỏ trong `public/chatos.js`).
- Kiểm tra: tsc qua, **77/77 test qua** (gộp 2 test giỏ món thành 1 test "không điền giỏ, không tạo đơn"). Thử thật: Hoàng Yến → địa chỉ 25 Lê Thánh Tôn; Đức Anh → Trần Đức Anh, +84903456789; không còn giỏ điền sẵn. *Chưa commit.*

### Địa chỉ khách đưa → Thông tin khách; shipper làm tay
- Theo chủ dự án: địa chỉ AI hỏi khách là để dán vào **Thông tin khách**, không liên quan đặt shipper. Bấm ✦ Tích hợp: ô Địa chỉ lấy địa chỉ khách đưa (địa chỉ giao khách trả lời, không có thì nơi ở); **không tự điền tab Giao hàng** (không tìm bản đồ, không tính km/phí) — chỉ báo "khách muốn giao tận nơi — đặt shipper ở tab Giao hàng" (`src/channels/pipeline.ts`, `public/chatos.js`).
- Kiểm tra: tsc qua, **78/78 test qua** (sửa 2 test trong `tests/extract.test.ts`). Thử thật với chat Hoàng Yến (Gemini): Địa chỉ = "25 Lê Thánh Tôn, Bến Nghé, Q1", giỏ 2 phở + 1 trà đào, tab Giao hàng để trống. *Chưa commit.*

### Đã có khoá Gemini
- Điền `GEMINI_API_KEY` vào `.env`, khởi động lại server. Thử 5 câu: báo giá, giờ mở cửa, từ chối giảm giá, địa chỉ, nhận món rồi hỏi mang về hay giao — đều đúng và ngắn (0,6–2,7 giây).

### Cập nhật `docs/KIEN-THUC-AI.md` (AI đã học gì)
- Viết lại theo dữ liệu đang chạy: 9 quy tắc + 5 ví dụ (từ `AI-HOC.md`), 7 công cụ, 10 món, 7 bàn, phí ship theo km, 0 câu chủ quán dạy, AI dự phòng. Ghi rõ `.env` chưa có khoá AI nên đang chạy AI dự phòng.

### File kiến thức cho AI: `docs/AI-HOC.md`
- Chuyển nguyên phần Dịch vụ + Quy tắc của lời dặn AI từ `src/services/agent.ts` sang `docs/AI-HOC.md`; thêm 3 mục trống cho chủ quán tự ghi: Quy tắc thêm, Thông tin thêm về quán, Câu hỏi thường gặp. AI đọc lại file mỗi lần trả lời (sửa là có hiệu lực ngay); chú thích `<!-- -->` và mục trống không gửi cho AI.
- Tên/địa chỉ/giờ mở cửa/phí ship và thực đơn vẫn ở DB (panel dùng chung), câu chủ nhà trả lời vẫn ở `kb_chunks`.
- Kiểm tra: tsc qua, **78/78 test qua** (thêm `tests/ai-hoc.test.ts`). `.env` chưa có khoá AI nên chưa thử được với AI thật — đang chạy bộ trả lời theo luật (không đọc file này). *Chưa commit.*

### Dọn project
- Xoá file không dùng: `src/services/availability.ts`, `src/services/reservations.ts` (code khách sạn cũ, không chỗ nào gọi), `public/brand/chatos-logo.svg`, `debug.log`.
- Xoá theo chủ dự án chốt: 4 bản sao lưu DB (gồm dữ liệu thật đã cứu từ 4/12), `.data/media`, `.data/private`, `.data/payment-cards` (~155MB). `.data/` chỉ còn `pglite`.
- Gom `NHAT-KY.md`, `VIEC-CAN-LAM.md`, `KIEN-THUC-AI.md` vào `docs/`.
- Kiểm tra: tsc qua, **77/77 test qua**, web vẫn chạy. *Chưa commit.*

### F5 = làm lại demo (chỉ bản chạy thử)
- Mỗi lần tải lại / mở lại trang: xoá hết chat (kèm tin nhắn, thông tin khách, tóm tắt…) và đơn / đặt bàn lên từ chat, tạo lại 5 chat mẫu; xoá giỏ món lưu trên máy và cuộc chat của khung "Trợ lý AI" (API `POST /api/v1/inbox/dev/reset` trong `src/server.ts`, gọi từ `public/chatos.js`). Bản production không có.
- Kiểm tra: tsc qua, **77/77 test qua** (`--no-file-parallelism`), thêm test reset trong `tests/channels.test.ts`. Thử thật: 9 chat → F5 → còn 5 chat mẫu, khung trợ lý AI chỉ còn lời chào. *Chưa commit.*

### Tách địa chỉ khách khỏi giao hàng + thẻ giao hàng mới (tab 🛵 Giao hàng)
- **Địa chỉ trong Thông tin khách không còn liên quan tới giao hàng:** chọn địa chỉ giao không tự điền vào Thông tin khách nữa; tab Giao hàng / tab Món / Lên đơn không lấy địa chỉ khách làm địa chỉ giao; bill QR chỉ in địa chỉ giao của đơn (`src/services/fnb.ts`). Chọn "Giao tận nơi" mà chưa chọn địa chỉ giao → bấm Lên đơn sẽ chuyển sang tab Giao hàng và nhắc chọn.
- **Thẻ giao hàng 3 bước** (thay bảng cũ): 📍 Giao tới → 🛣️ Quãng đường từ quán (km · phút) → 🛵 Phí ship, nối bằng đường chấm; chưa chọn địa chỉ thì thẻ hiện mờ. Vẫn dùng OpenStreetMap (chủ quán chọn giữ, không dùng Google).
- Kiểm tra: tsc qua, **68/68 test qua** (cần `--hookTimeout 120000` vì PGlite khởi tạo chậm khi chạy song song). Chụp thật trên server DB tạm: tìm "Bitexco" → 2,5 km · ~4 phút → 19.000đ, ô địa chỉ khách vẫn trống. *Chưa commit.*
- Sau đó: **thẻ giao hàng chỉ hiện khi đã chọn địa chỉ giao**, chưa chọn thì ẩn (chỉ còn ô tìm).

### "✦ Tích hợp" đọc đúng thông tin khách
- ❗ **Phát hiện: mọi khoá AI trong `.env` đang trống** (ANTHROPIC / OPENAI / GEMINI) → Tích hợp và trợ lý trả lời khách đều chạy không có AI.
- **Có khoá AI → AI đọc cả đoạn chat và điền mọi ô** (trước đây AI chỉ được lấp ô quy tắc bỏ trống, nên quy tắc sai thì AI không sửa được). Chống bịa: tên/SĐT AI trả về phải có trong tin nhắn của khách; quốc gia chỉ khi khách nói rõ. Ô AI bỏ trống → lấy theo quy tắc. Nhận cả `GCP_API_KEY`.
- **Sửa quy tắc (chạy cả khi không có khoá):** tên khi quán hỏi "cho em xin tên…"; khách tự gửi "Trần Văn Hùng 0903 456 789"; "I'm from the US" là quốc tịch US chứ không phải tên; địa chỉ "ở chung cư…, 23 Nguyễn Hữu Thọ, Q7" và tiếng Anh "delivered to …"; cắt địa chỉ ở cuối câu.
- **Tab 🍜 Món chỉ còn việc lên món** (theo yêu cầu): bỏ 3 nút Mang về / Giao tận nơi / Ăn tại quán, bỏ tiền ship và nút "Chọn địa chỉ giao"; giỏ chỉ hiện "Tổng tiền món". Hình thức đơn lấy theo tab Giao hàng: đã chọn địa chỉ giao → Giao tận nơi (cộng phí ship vào bill), chưa chọn → Mang về. Tích hợp chỉ đọc món khách gọi, không chọn hình thức nhận. Thử thật: Tích hợp điền 2 phở bò tái → chọn Bitexco → Lên đơn = giao tận nơi 130.000 + 19.000 = 149.000đ.
- **Bill QR gọn lại:** chi tiết đơn chỉ còn "- Món: … (danh sách món)" và "- Phí phát sinh: …" (tiền ship, mang về = 0); bỏ dòng địa chỉ giao và dòng hình thức nhận; server không còn gửi địa chỉ trong dữ liệu bill. Người nhận (quán) + người chuyển (tên khách) giữ nguyên. Chụp thật: 2 Phở bò tái 130.000 + phí phát sinh 19.000 = 149.000đ.
- **Trợ lý hỏi khách theo thứ tự khi đặt món (cả khi chưa có khoá AI):** món → "mang về hay giao tận nơi?" → (giao) "xin địa chỉ giao hàng" → báo nhân viên lên đơn. Khách chỉ ghi tên món ("2 phở bò tái") cũng được hiểu là đặt món; trả lời địa chỉ trống không sau khi quán hỏi cũng được nhận.
- **Bấm ✦ Tích hợp:** điền giỏ tab Món; khách chọn giao tận nơi + có địa chỉ → tab Giao hàng tự có địa chỉ, km, phí ship (lễ tân vẫn tự bấm Lên đơn — giữ quy tắc chỉ điền khi bấm Tích hợp).
- ❗ **Sửa lỗi bản đồ chọn sai địa chỉ:** trước đây lấy gợi ý đầu tiên ("02 Hải Triều" → "2 Hàm Nghi"); giờ chỉ nhận gợi ý có tên đường/địa điểm khớp chữ khách viết, không khớp thì không đoán (lễ tân tự tìm; AI nói nhân viên báo phí ship). Thử thật: Hải Triều 2,5 km · Lê Thánh Tôn 2,7 km · Rex 2,2 km. **74/74 test qua.** *Chưa commit.*
- **Hộp thư còn đúng 8 chat test, tạo mới qua AI thật** (sao lưu trước ở `.data/pglite-backup-2026-12-19-truoc-8-chat`): Hoàng Yến (giao tận nơi), Đức Anh (mang về), Ngọc Lan (nơi ở khác địa chỉ giao), John Smith (khách nước ngoài), Bảo Ngọc (đặt bàn), Thu Trang (giờ mở cửa + địa chỉ quán), Quốc Huy (xin giảm giá), Minh Khoa (hỏi phí ship Q7). Chạy thử phát hiện và sửa 4 lỗi (có test cho từng lỗi, 76/76 qua):
  - AI dự phòng: "Giảm 20% được không quán" bị gửi cả thực đơn (chữ "giảm" khớp nhầm "giá") → nhận cả "giảm 20%", "10% được không", "bớt 20k" là xin giảm giá; mẫu hỏi giá chỉ khớp đúng chữ "giá".
  - Địa chỉ giao lấy nhầm nơi ở ("nhà mình ở 12 Trần Phú, Đà Lạt") → ship 300 km, 1.506.000đ. Giờ bỏ câu nơi ở khỏi địa chỉ giao (trừ khi chính câu đó nói giao tới nhà).
  - Bản đồ không hiểu tên phường/quận cũ ("25 Lê Thánh Tôn, Bến Nghé, Quận 1") → thử lại với "số nhà + tên đường", vẫn không đoán.
  - Tên "John Smith, +1 415 555 0123. I'm from the US" (chưa ai hỏi tên) không lấy được → giờ lấy được.
- **Dọn hộp thư, chỉ giữ chat test ChatOS:** sao lưu DB vào `.data/pglite-backup-2026-12-19-truoc-xoa-chat` rồi xoá 14 chat thời khách sạn/homestay (11 chat mẫu cũ `demo-rich-*`, `demo-messenger-*`, `demo-instagram-*`, `demo-zalo-*`, `demo-web-*`; "Minh Duyệt"; chat web "Kiểm tra phòng trống"). Còn 13 chat: 12 khách thử `demo-test-1…12` + 1 chat web có bill QR. `seedInbox` (src/server.ts) đổi sang 5 chat mẫu quán ăn (giao tận nơi, mang về, đặt bàn, giờ mở cửa, khách nước ngoài), chỉ tạo khi hộp thư trống; bỏ đặt phòng mẫu `INBOX-DEMO-RES`. 74/74 test qua.
- **Tab Giao hàng không còn chữ "Mang về / Giao tận nơi":** nhãn trạng thái đơn chưa có địa chỉ là "Chưa có địa chỉ giao"; gợi ý "Đơn … chưa có địa chỉ giao. Tìm & chọn địa chỉ để tính tiền ship và đặt shipper."; thông báo chọn địa chỉ chỉ nói tiền ship theo km. Bỏ hằng `FULFILL` không còn dùng. AI vẫn hỏi khách "mang về hay giao tận nơi" như cũ. Chụp thật: đơn khách chọn mang về → tab Giao hàng không có chữ đó.
- **Tách hẳn Lên món ↔ shipper ↔ địa chỉ khách:** Lên đơn không còn gắn shipper; tab Giao hàng trước khi có đơn chỉ chọn địa chỉ giao (bỏ ô shipper đặt trước và nút sang tab Món) — shipper nhập sau khi đơn đã lên. Tab Món sau khi lên đơn chỉ hiện món + "Tổng tiền món" (phí ship/tổng thanh toán nằm ở bước Thanh toán và bill). Ô **Địa chỉ** của khách giờ chỉ lấy nơi ở khách tự nói ("nhà mình ở …", hàm `findHomeAddress`), không lấy địa chỉ giao ("giao tới / ship về"); AI cũng được dặn như vậy. **74/74 test qua**, chụp thật: ô địa chỉ khách trống, tab Giao hàng có 2,5 km · 19.000đ, đơn lên xong tab Món chỉ còn món.
- Thử 6 đoạn chat mẫu: trước sửa sai/thiếu ở 4 đoạn → sau sửa đúng cả 6. Thêm test quy tắc + test giả lập AI. **72/72 test qua.** Chụp thật: bấm Tích hợp → Trần Văn Hùng · 45 Lê Thánh Tôn, Bến Nghé, Q1 · 0903 456 789. *Chưa commit.*

## 16/12/2026

### Dọn dẹp
- Xoá `.data/pglite-demo-20261215` (DB thử đã hỏng) và `.data/pglite-hong-20261215` (bản hỏng gốc). Còn lại: `pglite` (DB chính) và `pglite-saoluu-20261215` (sao lưu đã kiểm tra mở được: 15 hội thoại, 165 tin nhắn).

### Luồng lên món mới (khung "🍜 Đặt món ăn")
- **1. Lên món:** hiện cả thực đơn theo nhóm (Món chính, Món nhẹ, Đồ uống…), mỗi món có **＋ / −** để chọn số lượng. ✦ Tích hợp vẫn điền sẵn số lượng từ đoạn chat.
- **Lên đơn & tạo QR:** tạo đơn và **hiện sẵn mã QR** (số tiền, nội dung chuyển khoản, tài khoản quán) ngay trong panel — chưa gửi khách.
- **2. Thanh toán:** nút **📤 Gửi khách** (gửi QR vào chat) và **✓ Đã nhận tiền** (hỏi xác nhận trước).
- Bấm **Đã nhận tiền** → đơn chuyển "đã thanh toán" và **tự nhắn khách**: "Dạ quán đã nhận được thanh toán … cho đơn …. Đơn của anh/chị đã được lên thành công ạ!" + "ghé quán lấy món" (mang về) hoặc "quán sẽ giao tới …" (giao tận nơi). Chỉ nhắn lần đầu, bấm lại không nhắn trùng.

### Bill QR thanh toán (mẫu Giáng Sinh)
- **Tài khoản nhận tiền** đổi sang **MB Bank · STK 525662611 · LÊ THÁI ĐĂNG** (migration `0024_shop_bank_mb.sql`, đã áp dụng vào DB thật).
- Lên đơn xong, panel hiện **ảnh bill** theo mẫu: thẻ VietQR (MB), người nhận, **người chuyển = tên khách lấy từ Thông tin khách** (AI/nhân viên sửa tên → bill vẽ lại), tổng bill đồ ăn (kèm danh sách món), tiền shipper, địa chỉ giao, tổng thanh toán, nội dung chuyển khoản.
- **Nội dung CK = TÊN KHÁCH + MÃ ĐƠN** (vd. `NGUYEN MINH ANH DONDNMFM8`), tối đa 25 ký tự theo VietQR — tên dài thì cắt bớt tên, luôn giữ đủ mã đơn.
- **Backend tự kiểm tra** trước khi gửi: có tên khách, tổng món khớp, tiền ship > 0 và có địa chỉ (đơn giao), tổng = món + ship. Hiện ✓/⚠ trên panel; còn ⚠ thì hỏi lại trước khi gửi.
- **📤 Gửi khách** → gửi đúng ảnh bill đang xem vào chat, caption: "Dạ em gửi anh/chị mã QR kèm theo bill ở bên dưới, anh/chị xem xét rồi thanh toán giúp em ạ." → đơn chuyển "Đã gửi QR". Route mới `POST /api/v1/inbox/orders/:id/send-bill`.

### Bill giống hệt mẫu + tin nhắn nhận tiền mới (cập nhật sáng 16/12)
- Bill giờ dùng **nguyên ảnh mẫu Giáng Sinh** chủ quán gửi (`public/brand/bill-christmas.png`, 864×1152: ông già Noel, người tuyết, cây thông, thẻ VietQR·MB…). Panel chỉ thay phần theo từng đơn: **mã QR, tên khách, tổng bill đồ ăn (kèm món), tiền shipper, địa chỉ giao, tổng thanh toán, nội dung CK** — chữ cũ được che bằng nền lấy từ chính ảnh mẫu nên không thấy vết. Toạ độ nằm trong `BILL_BOX` (`public/chatos.js`) nếu sau này đổi mẫu khác cùng bố cục.
- Bấm **Đã nhận tiền** → khách nhận: "Dạ em đã nhận được khoản thanh toán của mình rồi nha." *(xuống dòng)* "Hiện chúng em đã lên món cho mình nha, anh/chị vui lòng đợi để gửi món đến mình ạ."

### Huỷ đơn & giữ thông tin panel
- **Huỷ đơn** → khung "Đặt món ăn" và "Đặt shipper" trở về như lúc chưa điền (giỏ trống, "Mang về"). Tải lại trang hay huỷ từ máy khác cũng vậy — đơn đã huỷ không hiện lại trên panel (dòng tóm tắt đầu chat vẫn ghi "Đã huỷ" làm lịch sử).
- **Panel luôn giữ thông tin khi thoát / tải lại web:** những gì nhân viên tự gõ (tên, SĐT, địa chỉ, quốc gia, ghi chú) giờ hiện lại cả ở chat chưa bấm Tích hợp (trước đây bị ẩn); phần AI điền vẫn chỉ hiện sau "✦ Tích hợp". Giỏ món đang chọn + hình thức nhận được lưu trên máy theo từng chat.
- Đã kiểm tra bằng giao diện thật: gõ tên + chọn món → tải lại vẫn còn; lên đơn → huỷ → khung trống, tải lại vẫn trống.

### Bản đồ giao hàng (Google Maps) trong "Đặt shipper giao hàng"
- **Điểm bắt đầu = địa chỉ quán**, đổi thành **212B/2B Nguyễn Trãi, Cầu Ông Lãnh, Hồ Chí Minh 700000, Việt Nam** (migration `0025_shop_address_hcm.sql` + `seed.sql`; AI cũng trả lời khách địa chỉ này).
- **Thanh tìm kiếm điểm đến** → gợi ý địa chỉ (Google Places, chỉ VN, ưu tiên quanh TP.HCM) → chọn → hiện **địa chỉ đến, số km, số phút (xe máy, Google Routes), tiền ship**, cập nhật luôn địa chỉ + tiền ship vào đơn; **bản đồ đường đi** (Maps Embed) hiện trong panel. Đơn đã thanh toán thì khoá, không đổi.
- **Tiền ship kiểu GrabExpress Siêu Tốc**: 16.000đ cho 2 km đầu + 5.000đ/km, làm tròn lên 1.000đ (`SHIP_PRICE` trong `src/services/maps.ts`). Nguồn là các trang tổng hợp, chưa có bảng giá chính thức 2026 → cần kiểm lại trên app Grab.
- ⚠️ **Cần khoá Google:** thêm `GOOGLE_MAPS_API_KEY` vào `.env` (bật Places API (New), Routes API, Maps Embed API). Chưa có khoá thì panel báo rõ, phần còn lại vẫn chạy.
- Test: `tests/maps.test.ts` (giả lập Google, không gọi thật) — **67/67 test qua**. Giao diện chụp thật cả 2 trạng thái (chưa có khoá / có khoá với dữ liệu giả lập).

### Bản đồ giao hàng — chỉnh theo yêu cầu (bỏ "Từ quán", bảng nhỏ, chạy ngay không cần khoá)
- Ẩn dòng "Từ quán". **Thanh tìm địa chỉ giao hàng luôn hiện**: chưa có `GOOGLE_MAPS_API_KEY` thì dùng bản đồ miễn phí **OpenStreetMap** (Photon tìm địa chỉ, chỉ VN; OSRM tính km theo đường đi, xuất phát từ hẻm 212B Nguyễn Trãi); có khoá thì tự chuyển sang Google (kèm bản đồ đường đi).
- Chọn gợi ý → **bảng nhỏ: Địa chỉ giao · Quãng đường (km, ~phút) · Tiền ship**; cập nhật địa chỉ + tiền ship + km vào đơn. Ô "Chỉnh tiền ship (nếu cần)" vẫn sửa tay được.
- **Số km lưu trong đơn** (migration `0026_order_delivery_km.sql`) → tải lại vẫn còn; đổi địa chỉ tay không kèm km thì km cũ bị xoá cho khỏi sai.
- Đã chạy thật với OpenStreetMap: "142 Lê Lợi Bến Thành" → chọn → 1,9 km · ~3 phút · 16.000 ₫. **68/68 test qua.**

### Chỉ dùng OpenStreetMap + giao diện lên món mới + khách thử (chiều 16/12)
- **Bỏ Google Maps**, chỉ dùng **OpenStreetMap** (Photon + OSRM, miễn phí, không cần khoá). Đã xoá `GOOGLE_MAPS_API_KEY` khỏi `.env.example`.
- **Giao diện "Lên món" làm lại:** nút lọc nhóm món (Tất cả · Món chính · Món nhẹ · Tráng miệng · Đồ uống) → lưới món 2 cột (＋ / −, món đã chọn tô màu) → **🛒 Giỏ hàng** → chọn hình thức bằng 3 nút **🥡 Mang về · 🛵 Giao tận nơi · 🍽️ Ăn tại quán** → Tiền món / Tiền ship / Tổng cộng → nút lớn **"Lên đơn & tạo QR · tổng tiền"**.
- **Thanh tìm địa chỉ giao hàng chỉ nằm ở khung "Đặt shipper giao hàng"** (theo yêu cầu): chọn "Giao tận nơi" là tìm được ngay, kể cả trước khi lên đơn; địa chỉ + km + tiền ship đã chọn được dùng khi bấm Lên đơn (server nhận tiền ship/km do nhân viên lên đơn; đơn AI tạo vẫn dùng phí mặc định). Sau khi lên đơn vẫn đổi được địa chỉ ở đó.
- Sửa lỗi do mình gây ra hôm 15/12: 2 menu "⋯" bị đổi nhầm class (`co-menu` → `co-dishes`) nên mất kiểu thả xuống — đã khôi phục.
- **12 khách thử** (`demo-test-1` … `demo-test-12`) trên Messenger/Zalo/Instagram/Web, AI đã trả lời thật: đặt món giao tận nơi, mang về, đặt bàn, hỏi giờ/địa chỉ, đổi món, khách nước ngoài, xin giảm giá, huỷ bàn, khiếu nại/gặp nhân viên, đặt bàn + gọi món trước, hỏi phí ship Q7. Inbox: 27 hội thoại.
- Sao lưu DB thật mới: `.data/pglite-saoluu-20261216` (sau lần web bị tắt do thiếu RAM — DB vẫn ổn).
- **67/67 test qua.**

### Tài liệu "AI biết gì" (`KIEN-THUC-AI.md`)
- Ghi lại: vai trò, quy tắc, quy trình đặt món/đặt bàn, 6 công cụ, thực đơn, bàn, thông tin quán, kiến thức chủ quán dạy (0 câu; 2 câu đang chờ), AI dự phòng, kết quả thử với 12 khách thử, chỗ cần sửa.
- ❗ **Phát hiện:** AI chính (Gemini) **bịa địa chỉ quán "123 Nguyễn Huệ, Q1"** vì lời dặn AI không có địa chỉ/giờ/phí ship; phí ship AI dùng (15.000đ cố định) lệch với panel (theo km); AI dự phòng trả lời lạc đề câu hỏi phí ship. **Chưa sửa — chờ chủ quán đồng ý.**

### Phí ship thống nhất + AI trả lời ngắn gọn + panel dạng tab (tối 16/12)
- **Phí ship:** AI có công cụ `quote_delivery` (OpenStreetMap, cùng cách tính với panel: 16.000đ 2 km đầu + 5.000đ/km). Khi AI lên đơn giao hàng, **server** tự tính phí theo km — AI gửi kèm phí / "nguồn đơn staff" cũng bị bỏ qua (trước đây AI có thể tự đặt). Phí mặc định 15.000đ → **16.000đ** (migration `0027_default_ship_fee.sql`). AI dự phòng + gợi ý trả lời nhân viên trả lời đúng cách tính phí ship.
- **AI hết bịa địa chỉ:** lời dặn AI có "SHOP FACTS" (tên, địa chỉ, giờ mở cửa, cách tính phí ship).
- **AI trả lời ngắn, đúng câu, không lề mề:** lời dặn mới (câu đầu trả lời thẳng, tối đa 2 câu ~35 từ, không xã giao thừa, không gửi lại cả thực đơn, 1 câu hỏi/lượt) + ví dụ đúng/sai. Thử AI thật: 6/6 câu đúng & ngắn (7–14 từ), địa chỉ đúng, phí ship theo km.
- **Panel Tích hợp ChatOS làm lại dạng tab:** thanh khách luôn hiện (avatar · tên · kênh · SĐT · đủ/thiếu) + 4 tab **👤 Khách · 🍜 Món · 🛵 Giao hàng · 🍽️ Đặt bàn** (mỗi lúc 1 phần, chấm màu báo trạng thái, nhớ tab theo từng chat). Tab Món: nút "📍 Chọn địa chỉ giao →" chuyển sang tab Giao hàng. Nút hình thức nhận: biểu tượng trên, chữ dưới.
- ⚠️ **Phát hiện & chặn nguy cơ hỏng DB:** 4 tiến trình `tsx watch` cũ (các lần `npm run dev` trước) cùng chạy → mỗi lần sửa code cả 4 cùng mở DB thật. Đã tắt cả 4; DB thật vẫn ổn (27 hội thoại, 304 tin). Thêm **khoá DB** (server thứ 2 mở cùng DB sẽ dừng + báo rõ) và **đóng DB an toàn khi Ctrl+C**.
- **68/68 test qua.**

### Bấm tab nào cũng dùng được, không cần làm theo thứ tự
- 4 tab luôn bấm được (kể cả khi chưa chọn chat — mỗi tab nhắc chọn chat).
- Tab **Giao hàng** dùng ngay khi chưa lên đơn: tìm & chọn địa chỉ (tự chuyển "Giao tận nơi"), **nhập tên/SĐT shipper trước** — tất cả tự gắn vào đơn khi bấm "Lên đơn & tạo QR". Đơn mang về đã lên → chọn địa chỉ ở đây là tự chuyển sang giao tận nơi kèm phí theo km.
- Địa chỉ giao chọn trên bản đồ tự điền vào Thông tin khách nếu đang trống.
- Đã thử: vào tab Giao hàng trước → địa chỉ (3 km, 21.000đ) + shipper "Anh Tuấn" → mới chọn món → lên đơn: đơn đúng giao tận nơi, phí 21.000đ, 3 km, shipper Anh Tuấn. **68/68 test qua.**

### Đặt bàn
- **Huỷ bàn** ("✖ Khách huỷ đặt bàn") → khung "Đặt bàn" trở về form trống ban đầu (cả ngày/giờ/số người đã gõ), bỏ ghim chat, dòng tóm tắt đầu chat không còn hiện bàn đã huỷ. Tải lại / huỷ ở máy khác cũng vậy.
- **Giao diện form mới:** Ngày chiếm cả hàng · **Giờ** là danh sách 24h (07:00 → 22:00, mỗi 30 phút, theo giờ mở cửa; hôm nay thì ẩn giờ đã qua) — hết cảnh "07:00 CH" khó hiểu và bị tràn · **Số người** dùng nút **− n người ＋**.

### Kết quả kiểm tra
- `tsc` qua · **64/64 test qua** (thêm test: Đã nhận tiền nhắn khách đúng 1 lần, đúng câu mới; bill lấy tên từ Thông tin khách, số liệu đúng, gửi ảnh kèm caption).
- Chụp ảnh bill thật và luồng Gửi khách trên server phụ dùng DB thử (không gửi cho khách thật).
- ⚠️ Chưa quét thử QR bằng app ngân hàng — nên tự quét 1 lần để chắc chắn ra đúng MB 525662611 / số tiền / nội dung.
- Chụp màn hình thật cả 3 bước (chọn món bằng ＋, QR hiện sẵn, sau khi nhận tiền) trên server phụ dùng DB thử, không đụng DB thật.

### Còn dở
- Chưa commit: panel 2 khung, gửi tin liên tục, Tích hợp điền đơn, luồng lên món mới.
- Đề xuất: sao lưu DB tự động.

---

## 15/12/2026

### Dọn dự án
- Xoá file thừa: thư mục `.backup-multilang`, `.backup-review-drafts`, `docs/`, `reports/`, `scripts/`, file `.tmp`.
- Gom hướng dẫn chạy, cấu trúc thư mục và tài liệu API vào `README.md`.
- Gỡ một API key Gemini thật bị ghi nhầm vào `.env.example` (chưa từng lên git).
- Chạy `claude doctor`: không có lỗi cài đặt.

### Tính năng mới
- **API chuyển hội thoại AI ↔ nhân viên:** `GET/POST /api/v1/inbox/conversations/:id/handoff` với `{to:'staff'|'ai', reason}`. Chuyển sang nhân viên thì AI im lặng, có lý do thì gắn cờ 🔔. Giữ `/takeover` và `/release` làm lối tắt.
- **Đặt bàn:** giữ bàn xong thì tự ghim chat. Nút **✅ Khách đã đến** và **✖ Khách huỷ đặt bàn** bỏ ghim. "Khách đã đến" thêm ghi chú 🔒 chỉ nhân viên thấy (khách không thấy, AI không đọc). Migration `0023_staff_notes.sql`.
- **Panel Tích hợp ChatOS:** gộp đơn món và shipper thành một khung **"Đơn hàng"** 3 bước: 1. Lên món → 2. Thanh toán (📤 Tạo & gửi QR, ✓ Đã nhận tiền) → 3. Giao hàng (🛵 Đặt shipper, ✓ Đã giao xong). Thêm nút ✖ Huỷ đơn; bỏ ô chọn trạng thái.
- **Panel (cập nhật tối):** tách lại thành 2 khung luôn hiện — **🍜 Đặt món ăn** (1. Lên món → 2. Thanh toán, Huỷ đơn, Đơn mới) và **🛵 Đặt shipper giao hàng** (địa chỉ, tiền ship, shipper thu của khách, tên/SĐT shipper, Đặt shipper, Đã giao xong, Chép cho shipper). Chưa chọn chat thì 2 khung hiện mờ kèm lời nhắc. *Chưa commit.*
- **Gửi tin liên tục:** bỏ giới hạn 4 giây giữa các tin của nhân viên (cả trình duyệt và server); tin xếp hàng gửi lần lượt, giữ đúng thứ tự. Giới hạn 4 giây cho khách gửi qua widget vẫn giữ (chống spam). *Chưa commit.*
- **✦ Tích hợp điền cả đơn:** ngoài thông tin khách, AI đọc món khách gọi (khớp thực đơn, theo ý cuối — vd. đổi 3 ly thành 2) và hình thức nhận, rồi **điền sẵn giỏ** "Đặt món ăn" + chọn sẵn "Giao tận nơi" nếu khách muốn giao. Nhân viên kiểm tra rồi tự bấm "Lên đơn" → khung shipper hiện với địa chỉ khách. Chat đã có đơn đang xử lý thì không điền. Có khoá AI thì dùng Gemini (thử lại khi Gemini báo bận 503), không có thì đọc theo quy tắc. *Chưa commit.*
- **Widget khách:** bỏ thanh tiến trình "Chọn món → Lên đơn → Thanh toán → Hoàn tất".

### Cứu dữ liệu
- DB chính `.data/pglite` bị hỏng từ 4/12 (file WAL ghi dở khi app tắt đột ngột: *could not locate a valid checkpoint record*). Mọi bản sao trong git cũng hỏng.
- Lỡ xoá `.data/pglite-run` (có lẽ là bản đang chạy được) — dữ liệu sau 4/12 trong đó đã mất.
- Sửa bằng `pg_resetwal` (PostgreSQL 17) trên bản sao → cứu được **15 hội thoại, 122 tin nhắn, 15 hồ sơ khách** (tới 23:52 ngày 4/12), nâng cấp lên migration 0023 và đặt làm DB chính.

### Bảo mật
- Phát hiện repo GitHub **công khai** và commit cũ chứa `.data/` (ảnh riêng tư của khách, ảnh thẻ thanh toán, DB có tên/SĐT/nội dung chat).
- Viết lại lịch sử git bỏ `.data`, force-push. Chủ dự án đã chuyển repo sang **Private** và **gửi yêu cầu GitHub Support** xoá 2 commit cũ (`2ef6f82…`, `10d0c7c…`).
- Chuyển các sửa bảo mật cần thiết từ bản "modernize stack": so sánh token chống đo thời gian, ngày/giờ phải có thật (chặn 31/2, 25:00), chặn tải file từ localhost/mạng nội bộ, ID sai định dạng trả 400 thay vì 500. File `src/utils/security.ts`, test `tests/security.test.ts`.

### Git
- Commit: `cc7d344` (dọn file, bỏ theo dõi `.data`), `8745a4d` (tính năng hôm nay), `cc08ccf` (bảo mật).
- `main` trên GitHub = bản F&B (`cc08ccf`). Bản "modernize stack" giữ ở nhánh `modernize-stack`.

### Kết quả kiểm tra
- `npx tsc --noEmit -p .` qua · `npx vitest run`: **59/59 test qua** · đã chụp màn hình thật panel và chat.

### Còn dở
- ⚠️ **Rủi ro DB:** PGlite hỏng nếu tiến trình server bị tắt đột ngột (đã xảy ra với DB demo hôm nay, và có lẽ là nguyên nhân hỏng DB ngày 4/12). Tắt web bằng **Ctrl+C**, đừng tắt cửa sổ / kill. Nên thêm sao lưu DB tự động.
- Xoá `.data/pglite-demo-20261215` (giờ đã hỏng, chỉ là dữ liệu thử), `.data/pglite-hong-20261215` khi chắc chắn không cần.
- Khi GitHub Support xác nhận: xoá 2 file `.bundle` backup lịch sử cũ trong thư mục tạm.
- Có thể xoá nhánh `fnb-local` (giống hệt `main`).

---

## 12/12/2026
- Commit `10d0c7c` "refactor: modernize stack, dependencies, and chatos UI configuration" (làm bằng công cụ khác): nâng PGlite 0.6, TypeScript 7, viết lại migration 0001–0005, thêm `src/utils/security.ts`. Hướng này tách khỏi bản F&B; nay nằm ở nhánh `modernize-stack`.

## 11/12/2026
- Mốc lưu tự động của một phiên agent (`6fa58bc`), không có thay đổi tính năng.

## 05/12/2026
- "Clean commit without secret": commit gốc của repo (lúc này `.data/` bị commit nhầm — đã xử lý ngày 15/12; mã mới sau khi viết lại lịch sử: `c4cb2d4`).
- "Harden booking integrations and Gemini configuration" (mã mới: `6392cdf`).

## 04/12/2026
- DB `.data/pglite` bị hỏng (lần cuối chạy tốt: 16:55 GMT). Được phát hiện và cứu ngày 15/12.

## 28/11/2026
- Chủ dự án chốt quy tắc cho panel "Tích hợp ChatOS": chỉ điền khi lễ tân bấm "✦ Tích hợp"; QR do lễ tân tự bấm gửi; không giảm giá, không bịa thông tin.

---
*Các mục trước 15/12 được dựng lại từ lịch sử git và ghi chú dự án.*
