# Bản đồ dự án ChatOS: file nào làm gì

> Kiến trúc hiện tại là **modular monolith + background worker**, chưa phải 12 microservices độc lập. Các domain dùng module/schema riêng; API vẫn chạy trong một tiến trình Fastify. Xem [MICROSERVICES.md](MICROSERVICES.md).

Đọc file này trước khi sửa code. Mỗi file code cũng có 1–3 dòng giải thích ở đầu file.

## 1. Nhìn tổng thể

```
OST AI/
├── backend/                 MÁY CHỦ (TypeScript, Fastify, Postgres)
│   ├── src/
│   │   ├── server.ts        Cổng chính (API Gateway): khởi động, đăng ký API, phục vụ trang web
│   │   ├── db.ts            Kết nối database + chạy migration
│   │   ├── gateway/         API gộp dữ liệu nhiều service + ghép file giao diện
│   │   ├── shared/          Dùng chung: bảo mật, lỗi, sự kiện trực tiếp, kho file
│   │   └── svc/             các domain module (mỗi service một thư mục, xem mục 3)
│   ├── supabase/
│   │   ├── migrations/      Cấu trúc database, chạy theo thứ tự số 0001 → 0047
│   │   └── seed.sql         Dữ liệu mẫu cho database mới (tên quán)
│   └── tests/               Test tự động (Vitest), 23 file
├── frontend/                GIAO DIỆN (JavaScript, CSS thuần, không framework)
│   ├── index.html           Trang web: đầu trang, logo, chỗ đặt ChatOS + khung chat
│   ├── chatos/              Giao diện NHÂN VIÊN (hộp thư), tách nhiều file nhỏ (mục 2)
│   │   ├── js/              Server ghép thành /chatos.js
│   │   └── css/             Server ghép thành /chatos.css
│   ├── widget/widget.ts     Khung chat cho KHÁCH trên web quán (nguồn)
│   └── public/              File phục vụ thẳng: logo, cờ, widget.js (bản build, không sửa tay)
├── docs/                    Tài liệu (mục lục: docs/README.md)
├── package.json             Lệnh chạy: dev, start, test, format, build:widget
├── tsconfig.json            Cấu hình TypeScript
├── vite.config.ts           Build widget khách
├── render.yaml              Cấu hình chạy trên Render (web thật)
├── .env.example             Mẫu biến môi trường (khoá AI, database…), không chứa khoá thật
└── .prettierrc         Quy tắc căn lề code (npm run format)
```

**Không đưa lên GitHub:** `.env` (khoá thật), `.data/` (database và ảnh trên máy), `node_modules/`.

## 2. Frontend: giao diện nhân viên (`frontend/chatos/`)

Giao diện được chia thành nhiều file nhỏ. Khi trang tải, server (`backend/src/gateway/frontend-assets.ts`) **ghép các file theo thứ tự tên** (01, 02, …) thành một file `/chatos.js` chạy trong một hàm chung. Vì vậy:
- Biến và hàm khai báo ở file trước dùng được ở file sau, không cần `import`.
- **Thứ tự file quan trọng.** File mới phải đặt số đúng chỗ, ví dụ `06b-ten.js` hoặc đổi số.
- Bản chạy thử (`npm run dev`) ghép lại mỗi lần tải trang: sửa file rồi F5 là thấy ngay.

### JavaScript: `frontend/chatos/js/`

| File | Phần giao diện |
|---|---|
| `01-config.js` | Hằng số (kênh, bộ lọc, màu avatar), trạng thái chung `state` |
| `02-helpers.js` | Hàm dùng chung: `el()` tạo thẻ, `icon()`, định dạng giờ, `api()` gọi máy chủ (tự gửi mã đăng nhập), avatar |
| `03-layout.js` | Dựng khung: cột trái (tìm, lọc, danh sách, tài khoản) + khung giữa (đầu chat, tin nhắn, ô soạn) |
| `04-voice-record.js` | Ghi âm tin nhắn thoại |
| `05-layout-mount.js` | Gắn khung vào trang, tạo panel phải, hộp "Câu cần chủ nhà trả lời" |
| `06-conversation-list.js` | Cột trái: vẽ danh sách chat, lọc, tìm, sắp xếp, ⋯ ghim / xoá |
| `07-conversation-view.js` | Khung giữa: mở một chat, đầu chat, vẽ tin nhắn |
| `08-messages.js` | Từng tin: bong bóng, ⋯ sửa / thu hồi / xoá, ☺ thả cảm xúc, tệp, nghe tin thoại, gửi tin |
| `09-live-updates.js` | Cập nhật trực tiếp (SSE): tin mới, đơn / bàn đổi từ máy khác |
| `10-dev-simulator.js` | Bản chạy thử: giả lập khách nhắn |
| `11-login.js` | Màn đăng nhập username + mật khẩu (không có đăng ký) |
| `12-events.js` | Bấm / gõ ở cột trái và khung giữa |
| `13-attachments.js` | Gửi ảnh / tệp cho khách, cuộn xem tin cũ |
| `14-panel/` | Panel phải "Tích Hợp ChatOS", nằm trong hàm `buildInfoPanel()` (bảng dưới) |
| `15-start.js` | Khởi động trang |

**Panel phải: `frontend/chatos/js/14-panel/`.** Các file này là thân của hàm `buildInfoPanel()`. Biến ở đây chỉ dùng trong panel; phần còn lại của trang gọi panel qua `info.show()`, `info.onEvent()`… (khai báo `panelApi` ở file cuối).

| File | Phần |
|---|---|
| `01-countries-phone.js` | Quốc gia, mã điện thoại +84…, dữ liệu từng chat (`forms`) |
| `02-header-quick-replies.js` | Đầu panel (✦ Tích hợp, ⋯) + mẫu trả lời nhanh |
| `03-guest-form.js` | Thẻ tóm tắt AI + ô thông tin khách, chọn mã quốc gia |
| `04-tabs.js` | 4 tab Khách · Món · Giao hàng · Đặt bàn, ghi chú, giỏ món lưu trên máy |
| `05-server-sync.js` | Tải / tự lưu hồ sơ khách, đơn, đặt bàn |
| `06-render.js` | Vẽ lại panel theo tab đang mở |
| `07-order-bill.js` | Tab Món: đơn đã lên, bill QR (vẽ ảnh bill), gửi bill, đã nhận tiền |
| `08-menu-cart.js` | Tab Món: tìm món, chọn món, giỏ, "Lên đơn & tạo QR" |
| `09-delivery.js` | Tab Giao hàng: tìm địa chỉ → bảng địa chỉ · km · phí ship (riêng, không cần đơn) |
| `10-booking.js` | Tab Đặt bàn |
| `11-events.js` | Bấm / gõ trong panel |
| `12-summary-ai.js` | Tóm tắt AI, ✦ Tích hợp, cập nhật trực tiếp, `panelApi` |

### CSS: `frontend/chatos/css/`

| File | Phần |
|---|---|
| `01-base.css` | **Biến màu `--co-*`**, phông chữ, khung 3 cột |
| `02-conversation-list.css` | Cột trái |
| `03-conversation-view.css` | Cột giữa: tin nhắn, ô soạn, ghi âm |
| `04-panel.css` | Cột phải: thông tin khách, QR, mẫu trả lời |
| `05-small-screens.css` | Máy tính bảng, điện thoại |
| `06-panel-fnb.css` | Đơn món, giao hàng, đặt bàn, bill, 4 tab |
| `07-theme-details.css` | Màu theo logo (vàng, xanh) |
| `08-notes.css` | Ghi chú (tab Món) |
| `09-menu-tab.css` | Tab Món gọn |
| `10-login.css` | Màn đăng nhập |
| `11-premium-polish.css` | Hoàn thiện bề mặt, trạng thái tương tác và thiết bị cảm ứng |

CSS ghép theo thứ tự nên **file sau đè file trước**. Muốn đổi màu chung thì sửa biến ở `01-base.css`, đừng thêm luật đè ở cuối.

### Khung chat của khách (widget)

- **Nguồn:** `frontend/widget/widget.ts`.
- **Sau khi sửa phải chạy** `npm run build:widget`. Lệnh này ghi ra `frontend/public/widget.js`; commit cả hai file.
- Trang web gắn widget bằng thẻ `<script src="/widget.js" data-key=… data-mode="inline">` trong `frontend/index.html`.

## 3. Backend: domain modules (`backend/src/svc/`)

Mỗi service một thư mục, cùng một khuôn:

| File trong service | Vai trò |
|---|---|
| `index.ts` | **Cổng vào.** Service khác chỉ import từ đây |
| `routes.ts` | API (đường dẫn `/api/v1/...`) của service |
| các file còn lại | Logic + truy vấn database trong **schema riêng** `svc_<tên>` |

| Service | Lo việc gì | File chính |
|---|---|---|
| `auth` | Đăng nhập nhân viên, phiên 30 ngày | `staff-auth.ts`, `routes.ts` |
| `shop` | Thông tin quán, giờ mở cửa, thực đơn, tính giá | `shop.ts` |
| `order` | Đơn món, trạng thái đơn, đọc món từ lời khách | `order.ts` |
| `payment` | VietQR, bill, gửi QR, đã nhận tiền | `payment.ts`, `vietqr.ts`, `routes.ts` |
| `shipping` | Bản đồ, quãng đường, tiền ship | `maps.ts` (giá ship: `SHIP_PRICE`) |
| `booking` | Bàn trống, giữ bàn | `booking.ts` |
| `inbox` | Chat, tin nhắn, đường đi 1 tin (`pipeline.ts`), tóm tắt, dịch, tin thoại, widget | `pipeline.ts`, `conversation.ts`, `routes.ts` |
| `customer` | Hồ sơ khách | `profile.ts` |
| `channel` | Messenger, Instagram, Zalo, web | `meta.ts`, `zalo.ts`, `routes.ts` |
| `ai` | Trợ lý AI, công cụ AI, AI dự phòng, AI tự học | `agent.ts`, `extract.ts`, `knowledge.ts` |

Chi tiết từng service, dữ liệu và luật ranh giới: [MICROSERVICES.md](MICROSERVICES.md). Bảng database: [DATABASE.md](DATABASE.md). Mọi API: [API-CONTRACT.md](API-CONTRACT.md) và [openapi.yaml](openapi.yaml).

**Ngoài các service:**

| Thư mục / file | Vai trò |
|---|---|
| `backend/src/server.ts` | Khởi động, đăng ký API mọi service, phục vụ `index.html`, `/chatos.js`, `/chatos.css`, `/widget.js`, logo, cờ |
| `backend/src/gateway/composite-routes.ts` | API gộp nhiều service: `GET …/conversations/:id/fnb` (đơn + đặt bàn mới nhất) |
| `backend/src/gateway/frontend-assets.ts` | Ghép `frontend/chatos/js` và `css` |
| `backend/src/shared/security.ts` | So sánh mã an toàn, giới hạn số lần gọi, kiểm tra ngày giờ, chặn tải file nội bộ |
| `backend/src/shared/http.ts` | `staffOnly()` kiểm tra nhân viên, `run()` đổi lỗi nghiệp vụ thành 4xx |
| `backend/src/shared/errors.ts` | `FnbError`: lỗi nghiệp vụ có mã HTTP |
| `backend/src/shared/events.ts` | `broadcast()`: đẩy sự kiện trực tiếp tới trang nhân viên |
| `backend/src/shared/file-store.ts` | Lưu / đọc file trong `.data/` |
| `backend/src/shared/text.ts` | Tạo mã đơn, bỏ dấu tiếng Việt |
| `backend/src/db.ts` | Kết nối database, danh sách migration |

## 4. Muốn sửa X thì mở file nào

| Muốn sửa | Mở file |
|---|---|
| Màu giao diện nhân viên | `frontend/chatos/css/01-base.css` (+ `frontend/index.html`, `frontend/widget/widget.ts` nếu đổi màu chung) |
| Danh sách chat bên trái | `frontend/chatos/js/06-conversation-list.js`, CSS `02-conversation-list.css` |
| Bong bóng tin nhắn | `frontend/chatos/js/08-messages.js`, CSS `03-conversation-view.css` |
| Tab Món / giỏ hàng | `frontend/chatos/js/14-panel/08-menu-cart.js`, CSS `09-menu-tab.css` |
| Bill QR (toạ độ chữ, mẫu ảnh) | `frontend/chatos/js/14-panel/07-order-bill.js` (`BILL_BOX`), ảnh `frontend/public/brand/bill-christmas.png` |
| Tab Giao hàng (tìm địa chỉ, phí ship) | `frontend/chatos/js/14-panel/09-delivery.js` |
| Tab Đặt bàn | `frontend/chatos/js/14-panel/10-booking.js` |
| Màn đăng nhập | `frontend/chatos/js/11-login.js`, CSS `10-login.css` |
| Khung chat của khách | `frontend/widget/widget.ts`, rồi `npm run build:widget` |
| Tài khoản nhân viên | migration mới (xem `backend/supabase/migrations/0034_staff_accounts.sql`) |
| Giá ship | `SHIP_PRICE` trong `backend/src/svc/shipping/maps.ts` |
| Lời dặn / kiến thức của AI | `docs/AI-HOC.md` (sửa là có hiệu lực ngay, không cần sửa code) |
| Công cụ AI (đặt món, đặt bàn…) | `toolDefs` + `executeTool` trong `backend/src/svc/ai/agent.ts` |
| AI dự phòng (khi không có khoá AI) | `mockAgent` trong `backend/src/svc/ai/agent.ts` |
| Cách lên đơn, tính tiền | `backend/src/svc/order/order.ts` |
| Nội dung tin "đã nhận tiền", bill | `PAID_MESSAGE`, `BILL_CAPTION` trong `backend/src/svc/payment/routes.ts` |
| Thực đơn mẫu, tên quán | migration mới; dữ liệu mẫu ở `backend/supabase/seed.sql` |
| Kết nối Messenger / Zalo | `backend/src/svc/channel/meta.ts`, `zalo.ts` |


- `backend/supabase/migrations/0039_staff_usernames.sql`: bổ sung username cho tài khoản nhân viên cũ; không thay đổi password hash.
- `0040_saas_platform.sql` và `0041_saas_security_hardening.sql`: tenant, membership, invitation, plans, subscriptions và audit.
- `0042_outbox_dead_letters.sql`: số lần thử tối đa và trạng thái dead-letter cho outbox.
- `0043_outbox_lease_owner.sql`: ghi nhận worker sở hữu lease để worker cũ không thể acknowledge/retry sự kiện đã được worker khác nhận lại.
- `0044_tenant_rls_ai_delivery.sql`, `0045_fix_recursive_tenant_rls.sql`, `0046_runtime_reliability.sql` và `0047_expire_legacy_media.sql`: PostgreSQL RLS + runtime role, AI usage/budget ledger và idempotency/state machine cho webhook/outbound messages.
- `.github/workflows/ci-cd.yml`: workflow kiểm tra chất lượng và deploy có điều kiện sang Render.
