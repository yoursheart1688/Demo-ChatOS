# API Contract: ChatOS (OST AI)

Tài liệu mô tả mọi API của ChatOS: gọi ở đâu, gửi gì, nhận gì, lỗi nào. Viết từ code thật trong các file `routes.ts` của từng service (`backend/src/svc/*/`, xem [MICROSERVICES.md](MICROSERVICES.md)) (đối chiếu mã nguồn ngày 24/12/2026).

> Bản chuẩn **OpenAPI 3.1** (nhập vào Swagger UI, Postman, Redocly): [`docs/openapi.yaml`](openapi.yaml). Thiết kế cơ sở dữ liệu (ERD): [`docs/DATABASE.md`](DATABASE.md).

- **Web thật:** `https://yourshearth.onrender.com`
- **Chạy trên máy:** `http://localhost:3000` (`npm run dev`)
- **Định dạng:** JSON (`content-type: application/json`), trừ chỗ ghi là gửi ảnh/tệp.
- **Giờ:** chuỗi ISO 8601 (vd. `2026-12-21T12:00:00.000Z`). Ngày `YYYY-MM-DD`, giờ `HH:MM`, theo giờ Việt Nam.
- **Tiền:** số nguyên, đơn vị đồng (VND).

---

## 1. Xác thực

| Nhóm | Header | Lấy ở đâu |
|---|---|---|
| Widget chat của khách (`/api/v1/widget/*`, `/api/v1/chat/*`) | `x-hostia-key: <public_api_key>` | Mã công khai của quán, server tự điền vào trang |
| Hộp thư nhân viên (`/api/v1/inbox/*`) | `x-staff-token: <session token>` | Mã phiên nhận từ `POST /api/v1/auth/login`; khóa `STAFF_TOKEN` chỉ dành cho dịch vụ tin cậy nội bộ. Demo bypass local chỉ bật rõ ràng bằng `CHATOS_DEV_BYPASS=1`. |
| Webhook kênh (`/api/v1/webhooks/*`) | Chữ ký của Meta / Zalo | Meta: `x-hub-signature-256`; Zalo: chữ ký OA |

Sai hoặc thiếu mã → `401 {"error":"Unauthorized"}`.

### `POST /api/v1/auth/login`
Đăng nhập nhân viên bằng username + mật khẩu (không có API đăng ký công khai).

Gửi:
```json
{ "username": "dang", "password": "<mật-khẩu>" }
```
Nhận `200`:
```json
{ "token": "<session-token>", "user": { "username": "dang", "email": "dang@example.com", "name": "Đăng" } }
```
Token là mã phiên ngẫu nhiên, chỉ được lưu dạng SHA-256 trong database; hết hạn sau 30 ngày. Gửi token ở header `x-staff-token` cho API hộp thư. Sai thông tin trả `401`; thiếu trường / quá độ dài trả `400`; quá số lần thử trả `429`.

### `GET /api/v1/auth/me` và `POST /api/v1/auth/logout`
Cả hai dùng header `x-staff-token`. `GET /me` trả thông tin user hiện tại; `POST /logout` thu hồi phiên hiện tại.

## 2. SaaS workspace, tenant và phân quyền

Các API dưới đây dùng header `x-staff-token`, trừ `POST /api/v1/invitations/accept`. Không có endpoint đăng ký công khai. Tài khoản mới chỉ được tạo qua lời mời một lần hoặc lệnh bootstrap Platform Admin.

| API | Quyền | Mục đích |
|---|---|---|
| `GET /api/v1/tenant/context` | Thành viên active | Workspace, vai trò, chi nhánh hiện tại, membership và billing snapshot |
| `POST /api/v1/tenant/switch-property` | Thành viên có quyền ở chi nhánh | Chuyển organization/property trong phạm vi được cấp |
| `GET /api/v1/tenant/members` | Owner / Admin / Manager | Danh sách thành viên và phạm vi chi nhánh |
| `POST /api/v1/tenant/invitations` | Owner / Admin | Tạo lời mời, token chỉ hiển thị một lần; mặc định giới hạn vào chi nhánh hiện tại |
| `POST /api/v1/invitations/accept` | Public, có rate limit | Chấp nhận token, tạo tài khoản hoặc thêm membership hiện hữu |
| `PATCH /api/v1/tenant/members/:id` | Owner / Admin theo quy tắc role | Đổi vai trò hoặc khóa thành viên; chỉ owner quản lý owner/admin |
| `GET /api/v1/tenant/properties` | Thành viên active | Danh sách chi nhánh được phép truy cập |
| `POST /api/v1/tenant/properties` | Owner / Admin | Tạo chi nhánh, áp dụng hạn mức gói |
| `GET`, `PUT /api/v1/tenant/settings` | Đọc: thành viên; ghi: Owner / Admin / Manager; riêng `allowed_origins`: Owner / Admin | Cài đặt chi nhánh và allowlist origin HTTPS cho widget |
| `GET`, `POST /api/v1/tenant/channels` | Đọc: thành viên; ghi: Owner / Admin | Danh sách/kết nối Messenger, Instagram, Zalo OA; Zalo bắt buộc App ID dạng số |
| `PATCH /api/v1/tenant/channels/:id` | Owner / Admin | Bật/tắt kênh hoặc cập nhật Zalo App ID |
| `GET /api/v1/tenant/billing` | Thành viên active | Gói, trạng thái, hạn mức và mức sử dụng |
| `GET /api/v1/tenant/invoices` | Owner / Admin | Hóa đơn của doanh nghiệp |

Webhook Meta/Zalo trả HTTP 2xx sau khi event đã được ghi thành durable job `channel.accept-inbound`; worker xử lý message và outbox ở nền. Response dùng trường `queued`, không phải xác nhận rằng AI đã trả lời khách. Event lặp được deduplicate theo provider message ID.

### Vai trò workspace

- `owner`: toàn quyền workspace, billing và quản trị viên.
- `admin`: quản trị doanh nghiệp, nhân viên và chi nhánh nhưng không được thay đổi owner/admin.
- `manager`: vận hành được các chi nhánh được cấp và xem thành viên.
- `agent`: xử lý hội thoại/nghiệp vụ trong phạm vi chi nhánh được cấp.
- `viewer`: chỉ xem các phần được backend cho phép.

Mọi route nghiệp vụ lấy `property_id` từ tenant context của phiên, không tin property id do client tự gửi. `membership_properties` là allowlist chi nhánh cho member; owner/admin được quyền truy cập toàn bộ chi nhánh của organization. Origin widget được cấu hình ở `PUT /api/v1/tenant/settings` bằng `allowed_origins` (mảng hoặc chuỗi phân tách dòng/dấu phẩy); chỉ origin HTTPS chính xác, không có path/query/hash. Manager được sửa cài đặt cửa hàng nhưng không được sửa danh sách origin.

## 3. Platform Admin và thuê bao SaaS

Các API Platform Admin yêu cầu tài khoản đã được bootstrap vào `svc_platform.platform_admins`; role owner của một workspace không tự động trở thành Platform Admin.

| API | Mục đích |
|---|---|
| `GET /api/v1/platform/organizations` | Danh sách doanh nghiệp và tình trạng thuê bao |
| `POST /api/v1/platform/organizations` | Tạo doanh nghiệp/chi nhánh đầu tiên, tùy chọn tạo lời mời owner |
| `GET /api/v1/platform/metrics` | Tổng hợp doanh nghiệp, user, hội thoại và tin inbound |
| `GET /api/v1/platform/plans` | Danh sách gói và hạn mức |
| `PATCH /api/v1/platform/organizations/:id/subscription` | Điều chỉnh plan/status thuê bao |

Hiện tại đã có subscription records, trial, usage ledger, hạn mức và hóa đơn nội bộ. **Chưa tích hợp cổng thanh toán thuê bao recurring và đối soát webhook billing**, nên trạng thái paid/active ở đây cần do Platform Admin cấp cho đến khi provider billing được triển khai. QR VietQR cho đơn F&B là nghiệp vụ khác, không phải thanh toán phí SaaS.

---

## 4. Lỗi

Mọi lỗi trả về dạng:

```json
{ "error": "Thông báo lỗi (thường là tiếng Việt, đưa thẳng lên màn hình được)" }
```

| Mã | Nghĩa |
|---|---|
| 400 | Dữ liệu gửi lên sai hoặc thiếu |
| 401 | Sai mã xác thực |
| 404 | Không tìm thấy (cuộc chat, đơn, đặt bàn, câu mẫu…) |
| 409 | Xung đột nghiệp vụ (hết bàn, đơn không gắn cuộc chat, quán chưa cài tài khoản ngân hàng) |
| 413 / 415 | Tệp quá lớn / sai loại tệp |
| 429 | Khách gửi quá nhanh (widget) |
| 502 | Gửi tin sang kênh (Messenger/Zalo…) thất bại, hoặc bản đồ cần trình duyệt lấy giúp (xem 6.3) |

---

## 5. Hệ thống

### `GET /version`
Không cần xác thực. Cho biết web đang chạy bản nào và AI có hoạt động không.

```json
{ "commit": "local", "ai": "gemini", "last_error": null, "last_ok": null }
```

- `ai`: `"gemini"` khi có khoá AI, `"none"` khi chưa có (AI trả lời bằng câu soạn sẵn).
- `last_error`: lỗi gần nhất khi gọi AI, hoặc `null`.

### `GET /health`
Health check không cần xác thực. Trả `200 {"status":"ok"}` khi truy vấn database thành công; trả `503 {"status":"unavailable"}` khi database chưa sẵn sàng.

### `GET /robots.txt` và `GET /sitemap.xml`
Hai endpoint không cần xác thực. `robots.txt` cho phép crawler tải trang và asset giao diện, đồng thời chặn `/api/` và `/media/`. Sitemap chỉ liệt kê trang gốc vì ChatOS là cổng làm việc nội bộ. Trên Render, domain lấy từ `RENDER_EXTERNAL_URL`; dùng domain riêng thì đặt `PUBLIC_BASE_URL`.

---

## 6. Widget chat của khách

Header: `x-hostia-key`.

### `GET /api/v1/widget/config`
Thông tin quán để widget hiển thị.

```json
{ "property": { "id": "uuid", "name": "ChatOS Bistro", "slug": "…", "address": "…", "check_in_time": null, "check_out_time": null, "currency": "VND", "palette": { "primary": "#123D45", "accent": "#C76A42", "background": "#F4F2EC" } } }
```

### `POST /api/v1/chat/message`
Khách gửi một tin. AI trả lời ngay trong phản hồi (nếu cuộc chat không bị nhân viên tạm dừng AI).

Gửi:
```json
{ "external_user_id": "mã-phiên-khách", "message": "tối nay 7h còn bàn 2 ng ko", "guest_name": "Lan", "external_message_id": "tuỳ chọn, chống gửi trùng" }
```
- Bắt buộc: `external_user_id`, `message`.
- Giới hạn: 30 tin/phút mỗi khách, 120 tin/phút mỗi IP → quá thì `429`.

Nhận:
```json
{
  "conversation_id": "uuid",
  "message": { "role": "ai", "content": "Dạ tối nay 7 giờ quán còn bàn cho 2 người ạ…" },
  "inbound_message": { "id": 1, "role": "guest", "content": "…", "created_at": "…" },
  "ai_reply": { "id": 2, "role": "ai", "content": "…" },
  "action": "…"
}
```

### `GET /api/v1/chat/messages`
Widget hỏi tin mới từ quán (nhân viên / AI gửi sau).

Tham số (query): `conversation_id` (bắt buộc), `external_user_id` (bắt buộc), `after` (id tin cuối đã có, mặc định 0), `changed_after` (ISO, tuỳ chọn: lấy thêm tin cũ vừa bị sửa / thu hồi / thả cảm xúc, kể cả tin của chính khách).

Nhận: mảng tối đa 50 tin
```json
[{ "id": 3, "role": "staff", "content": "…", "attachments": [], "created_at": "…", "recalled_at": null, "edited_at": null, "reaction": "❤️", "guest_reaction": null, "changed_at": null }]
```
`reaction` = cảm xúc quán thả, `guest_reaction` = cảm xúc khách thả.

### `POST /api/v1/chat/messages/:id/reaction`
Khách thả / bỏ cảm xúc trên khung chat web. Chỉ thả được vào tin trong cuộc chat của chính mình.

Gửi: `{ "conversation_id": "…", "external_user_id": "…", "emoji": "👍" }` (một trong ❤️ 😆 😮 😢 😠 👍; `null` để bỏ)

Nhận: `{ "id": 3, "reaction": null, "guest_reaction": "👍" }`. Lỗi: `400` cảm xúc lạ, `401` sai khoá, `404` không phải tin của khách này, `409` tin đã thu hồi, `429` bấm quá nhanh.

---

## 7. Hộp thư nhân viên

Header: `x-staff-token`.

### 7.1 Cuộc chat

#### `GET /api/v1/inbox/conversations`
Danh sách cuộc chat, mới nhất trước, tối đa 50.

Query (đều tuỳ chọn): `channel` (`messenger` | `instagram` | `zalo` | `web` | `all`), `status` (`ai` | `human`), `q` (tìm theo tên, SĐT, nội dung), `cursor` (ISO `last_message_at` của dòng cuối, để tải trang sau).

Mỗi dòng gồm: `id, channel, external_user_id, guest_display_name, guest_avatar_url, mode ("ai"|"human"), is_pinned, preview, unread_count, last_read_at, last_message_at, created_at, needs_staff_at, needs_staff_reason, ai_resumed_at, last_staff_at, qr_sent, order_code, guest_language`.

#### `GET /api/v1/inbox/conversations/:id/messages`
Tin nhắn của một cuộc chat, cũ → mới. Query: `limit` (1–100, mặc định 50), `before` (ISO, để tải tin cũ hơn).

Mỗi tin: `id, role ("guest"|"ai"|"staff"), content, translation_vi, transcript, direction ("in"|"out"), external_message_id, delivery_status, error, attachments, sender_name, reply_to_message_id, created_at, recalled_at, edited_at, reaction` (cảm xúc quán đã thả: một trong ❤️ 😆 😮 😢 😠 👍, hoặc `null`).

#### `POST /api/v1/inbox/conversations/:id/messages`
Nhân viên gửi tin cho khách (qua đúng kênh của khách).

Gửi: `{ "text": "Dạ quán còn bàn ạ", "reply_to": 12 }` (`reply_to` tuỳ chọn). Nhận `201` với tin vừa gửi; `502` nếu kênh từ chối (tin vẫn lưu, `delivery_status: "failed"`).

Gửi tin xong, AI tạm dừng ở cuộc chat này một lúc để không chen lời nhân viên.

#### `POST /api/v1/inbox/conversations/:id/attachments`
Gửi ảnh / tệp. Body là **dữ liệu tệp thô**, `content-type` là loại tệp (vd. `image/png`). Query: `filename`, `caption`. Tối đa 20 MB. Nhận `201` với tin vừa gửi. URL media mặc định hết hạn sau 365 ngày (`MEDIA_URL_TTL_DAYS`, tối đa 3650 ngày).

#### `DELETE /api/v1/inbox/media/:token`
Thu hồi URL bearer của media thuộc chi nhánh hiện tại. Quyền: Owner / Admin / Manager. Nhận `{ "revoked": true }`; URL đã thu hồi hoặc không thuộc chi nhánh trả `404`. File hết hạn sẽ được worker dọn khỏi storage theo lịch.

#### `POST /api/v1/inbox/conversations/:id/read`
Đánh dấu đã đọc. Nhận `{ "id", "unread_count": 0, "last_read_at" }`.

#### `POST /api/v1/inbox/conversations/:id/pin`
Gửi `{ "pinned": true }`. Nhận `{ "id", "is_pinned", "last_message_at" }`.

#### `DELETE /api/v1/inbox/conversations/:id`
Xoá cuộc chat. Nhận `{ "deleted": true, "id": "uuid" }`.

#### `POST /api/v1/inbox/conversations/:id/translate`
Dịch câu nhân viên định gửi. Gửi `{ "text": "…", "language": "en" }` (`en` | `ko` | `zh` | `ja`). Nhận `{ "translation": "…" }`.

### 7.2 Chuyển AI ↔ nhân viên

#### `GET /api/v1/inbox/conversations/:id/handoff`
#### `POST /api/v1/inbox/conversations/:id/handoff`
Gửi `{ "to": "staff", "reason": "Khách phàn nàn" }` hoặc `{ "to": "ai" }`.

- `to: "staff"`: AI ngừng trả lời. Có `reason` thì bật cờ "Cần nhân viên".
- `to: "ai"`: AI trả lời lại (nút "🤖 AI trả lời tiếp"). Nếu tin cuối là của khách, AI trả lời tin đó ngay.

Nhận:
```json
{ "id": "uuid", "mode": "ai", "handled_by": "ai", "ai_resumed_at": "…", "unread_count": 0, "last_message_preview": "…", "last_message_at": "…", "needs_staff_at": null, "needs_staff_reason": null }
```

`POST …/takeover` (= `to: "staff"`) và `POST …/release` (= `to: "ai"`) là lối cũ, vẫn chạy.

### 7.3 Sửa / thu hồi / xoá tin

| API | Việc |
|---|---|
| `PATCH /api/v1/inbox/messages/:id` | Sửa nội dung, gửi `{ "text": "…" }` |
| `POST /api/v1/inbox/messages/:id/recall` | Thu hồi (khách cũng không thấy nữa) |
| `DELETE /api/v1/inbox/messages/:id` | Ẩn phía nhân viên (khách vẫn thấy) |
| `PUT /api/v1/inbox/messages/:id/reaction` | Thả cảm xúc như Messenger, gửi `{ "emoji": "❤️" }` (một trong ❤️ 😆 😮 😢 😠 👍); `{ "emoji": null }` để bỏ. Mỗi tin một cảm xúc của quán, tự gửi sang Messenger / Instagram / Zalo của khách. Kênh báo lỗi thì vẫn lưu và trả thêm `channel_error`. Lỗi: `400` cảm xúc lạ, `404` không có tin, `409` tin đã thu hồi |

### 7.4 Tích hợp AI và hồ sơ khách

#### `POST /api/v1/inbox/conversations/:id/analyze`
Nút **"✦ Tích hợp"**: AI đọc lại cả cuộc chat, tóm tắt, điền thông tin khách và giỏ món. **Không** tự lên đơn, gửi QR hay đặt shipper.

```json
{ "summary": { "…": "…" }, "profile": { "full_name": "…", "phone": "…", "address": "…" }, "cart": [{ "menu_item_id": "uuid", "name": "Phở bò tái", "price": 65000, "qty": 1 }] }
```

#### `GET /api/v1/inbox/conversations/:id/summary`
Tóm tắt AI gần nhất; chưa có → `404`.

#### `GET /api/v1/inbox/conversations/:id/suggest`
Nhận `{ "suggestions": [], "summary": { … } | null }`.

#### `GET /api/v1/inbox/conversations/:id/profile`
#### `PUT /api/v1/inbox/conversations/:id/profile`
Đọc / lưu hồ sơ khách. Gửi (các trường đều tuỳ chọn):
```json
{ "full_name": "Trần Thu Trang", "phone": "+84912345678", "country": "VN", "address": "12 Lê Lợi, Q1", "notes": "Ít cay, dị ứng đậu phộng" }
```
`country` phải là mã 2 chữ (ISO-3166). Nhận hồ sơ đầy đủ:
```json
{ "conversation_id": "uuid", "full_name": "…", "phone": "…", "country": "VN", "address": "…", "notes": "…", "filled_by": { "full_name": "staff" }, "missing": ["address"], "integrated_at": "…", "updated_at": "…" }
```
(Còn vài trường của bản khách sạn cũ: `id_type, id_front, id_back, check_in_date, check_out_date, room_type_id, adults`; quán ăn không dùng.)

### 7.5 Câu trả lời mẫu (⚡ Mẫu trả lời nhanh)

| API | Gửi | Nhận |
|---|---|---|
| `GET /api/v1/inbox/quick-replies` | | `[{ "id": 1, "title": "Wifi", "text": "…", "created_at": "…" }]` |
| `POST /api/v1/inbox/quick-replies` | `{ "title": "Wifi", "text": "Dạ wifi quán là…" }` (`text` bắt buộc, tối đa 2000 ký tự) | `201` + câu mẫu |
| `DELETE /api/v1/inbox/quick-replies/:id` | | `{ "deleted": true }` |

Câu mẫu chỉ được chèn vào ô nhắn; nhân viên tự bấm gửi.

### 7.6 Câu hỏi AI chưa trả lời được

| API | Việc |
|---|---|
| `GET /api/v1/inbox/open-questions` | Danh sách câu khách hỏi mà AI chưa biết |
| `POST /api/v1/inbox/open-questions/:id/answer` | Chủ quán trả lời `{ "answer": "…" }` → AI học luôn; các câu cùng chủ đề cũng được đóng |
| `POST /api/v1/inbox/open-questions/:id/send` | Gửi câu trả lời đó cho khách (chỉ khi nhân viên bấm) |

### 7.7 Cập nhật trực tiếp (realtime)

#### `GET /api/v1/inbox/stream`
Server-Sent Events. Giữ kết nối mở, mỗi 25 giây có dòng `: heartbeat`.

```
event: message.created
data: { "id": 5, "conversation_id": "uuid", "role": "guest", "content": "…" }
```

Các sự kiện: `message.created`, `conversation.updated`, `conversation.deleted` (và các sự kiện đơn / tin khác do server phát).

---

## 8. Quán ăn: thực đơn, đơn món, giao hàng, đặt bàn

Header: `x-staff-token`.

Trạng thái dùng chung:

| Loại | Giá trị |
|---|---|
| Hình thức đơn (`fulfillment`) | `takeaway` (mang về), `delivery` (giao), `dine_in` (ăn tại quán) |
| Trạng thái đơn (`status`) | `confirmed`, `preparing`, `ready`, `delivering`, `completed`, `cancelled` |
| Thanh toán (`payment_status`) | `unpaid`, `qr_sent`, `paid` |
| Đặt bàn (`status`) | `booked`, `seated`, `completed`, `cancelled`, `no_show` |

### 8.1 Thông tin quán

- `GET /api/v1/inbox/menu`: thực đơn, mảng `{ id, name, category, price, … }`.
- `GET /api/v1/inbox/shop`: `{ name, address, open_time: "07:00", close_time: "22:00", delivery_fee, ship_price: { … } }`.

### 8.2 Đơn món

#### `GET /api/v1/inbox/conversations/:id/fnb`
Đơn và đặt bàn mới nhất của cuộc chat: `{ "order": { … } | null, "booking": { … } | null }`.

#### `POST /api/v1/inbox/conversations/:id/orders`
Lên đơn (nút "Lên đơn & tạo QR").

```json
{
  "fulfillment": "delivery",
  "items": [{ "menu_item_id": "uuid", "qty": 2, "note": "ít cay" }],
  "guest_name": "Sơn",
  "guest_phone": "0901222333",
  "address": "12 Lê Lợi, Q1",
  "delivery_fee": 25000,
  "delivery_km": 3.2,
  "date": "2026-12-21",
  "time": "19:00"
}
```
- Bắt buộc: `items` (ít nhất 1 món), `guest_name`, `guest_phone`. Đơn `delivery` cần thêm `address`.
- Giá món lấy từ thực đơn trên server, không lấy giá gửi lên.
- `date` + `time` tuỳ chọn (giờ khách hẹn); phải nằm trong giờ mở cửa.

Nhận `201` với đơn: `{ id, code: "DON-XXXXXX", status, payment_status, fulfillment, items, subtotal, total, address, wanted_at, … }`.

#### `PATCH /api/v1/inbox/orders/:id`
Sửa đơn. Gửi các trường cần đổi: `status`, `fulfillment`, `items`, `address`, `shipper_name`, `shipper_phone`, `notes`. Nhận đơn đã sửa.

#### `POST /api/v1/inbox/orders/:id/paid`
Nút "✓ Đã nhận tiền". Đánh dấu `paid` và nhắn khách một lần là đã nhận tiền. Nhận đơn.

#### `GET /api/v1/inbox/orders/:id/qr`
Dữ liệu QR VietQR: `{ order_id, code, amount, description, qr_data_url, bank: { name, account, holder } }`. Quán chưa cài ngân hàng → `409`.

#### `POST /api/v1/inbox/orders/:id/send-bill`
Nút "📤 Gửi khách": gửi ảnh bill (QR + chi tiết đơn). Body là **ảnh thô** (`image/png` hoặc `image/jpeg`, tối đa 8 MB). Nhận `{ "message": { … }, "order": { … payment_status: "qr_sent" } }`.

#### `POST /api/v1/inbox/orders/:id/send-qr`
Gửi QR dạng tin nhắn (cách cũ, không kèm ảnh bill). Nhận `{ message, order }`.

### 8.3 Bản đồ giao hàng

#### `POST /api/v1/inbox/maps/suggest`
Gửi `{ "q": "383 Nguyễn Trãi" }` (có thể là link Google Maps hoặc toạ độ). Tìm được mọi nước, ưu tiên gần quán. Nhận mảng gợi ý `{ place_id, main, secondary, address, approx? }` (`approx: true` = vị trí ước lượng theo số nhà bạn gõ).

#### `POST /api/v1/inbox/maps/quote`
Gửi `{ "place_id": "…", "address": "…" }`. Nhận `{ address, km, minutes, fee, shop: { lat, lon }, to: { lat, lon } }` (`shop` / `to` để ghim bản đồ).

Xa hơn 50 km (`SHIP_PRICE.maxKm`) hoặc không có đường bộ: `fee: null, out_of_zone: true` (ngoài vùng giao, không tự tính tiền). Ở nước khác thì `km` là đường chim bay, `minutes: null, straight_line: true`.

**Khi bản đồ chặn máy chủ:** cả hai trả `502 { "need": ["https://…"] }`. Trình duyệt tự mở các link đó, rồi gửi lại cùng yêu cầu kèm `"fetched": { "<link>": <json> }`. Tối đa 3 vòng.

(`GET` cùng đường dẫn với query `q` / `place_id`, `address` vẫn chạy nhưng không có cơ chế lấy giúp.)

### 8.4 Đặt bàn

#### `GET /api/v1/inbox/tables`
Query: `date`, `time`, `party_size` (1–50), `area` (tuỳ chọn). Nhận `{ date, time, party_size, available, areas: [...], tables: [{ id, code, area, seats }] }`.

#### `POST /api/v1/inbox/conversations/:id/bookings`
```json
{ "date": "2026-12-22", "time": "19:00", "party_size": 4, "area": "Sân vườn", "guest_name": "Lan", "guest_phone": "0912345678", "notes": "Sinh nhật" }
```
Bắt buộc: `date`, `time`, `party_size`, `guest_name`, `guest_phone`. Hết bàn → `409`. Nhận `201` với đặt bàn `{ id, code: "BAN-XXXXXX", status: "booked", party_size, booked_at, table_code, … }`.

#### `PATCH /api/v1/inbox/bookings/:id`
Gửi `{ "status": "seated" }` và/hoặc `{ "notes": "…" }`. Nhận đặt bàn đã sửa.

---

## 9. Webhook kênh (Meta, Zalo gọi vào)

| API | Ai gọi | Ghi chú |
|---|---|---|
| `GET /api/v1/webhooks/meta` | Meta lúc cài webhook | Trả lại `hub.challenge` nếu `hub.verify_token` đúng; sai → `403` |
| `POST /api/v1/webhooks/meta` | Messenger / Instagram | Kiểm chữ ký; nhận `{ "success": true, "processed": 1, "reactions": 0 }`. Sự kiện `message_reactions` (khách thả cảm xúc) lưu vào `guest_reaction` |
| `POST /api/v1/webhooks/zalo` | Zalo OA | Tìm OA theo `oa_id`, kiểm chữ ký; nhận `{ "success": true, "processed": 1, "reactions": 0 }`. Sự kiện `user_reacted_message` lưu vào `guest_reaction` |

Tin khách từ mọi kênh đi chung một đường: lưu tin → AI trả lời (nếu không tạm dừng) → phát sự kiện `message.created`.

---

## 10. Chỉ có ở bản chạy thử (không có trên web thật)

| API | Việc |
|---|---|
| `POST /api/v1/inbox/dev/reset` | Làm lại dữ liệu demo |
| `POST /api/v1/inbox/dev/simulate` | Giả một tin khách: `{ "channel": "zalo", "text": "…", "sender_name": "Khách demo" }` |
| `GET /api/v1/inbox/dev/migrations` | Danh sách migration đã chạy |

## 11. Tệp tĩnh

`GET /` (trang ChatOS), `/chatos.js`, `/chatos.css`, `/widget.js`, `/brand/:name`, `/flags/:name`, `/media/:name` (ảnh / tệp đã gửi trong chat).
