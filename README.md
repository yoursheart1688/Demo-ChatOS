# ChatOS (OSTAI)

Hộp thư hợp nhất cho quán F&B: khách nhắn qua Messenger / Instagram / Zalo / widget web, AI trả lời, nhân viên tiếp quản khi cần.

**Thành viên mới:** đọc [docs/CAU-TRUC-DU-AN.md](docs/CAU-TRUC-DU-AN.md) (file nào làm gì) và [docs/LAM-VIEC-NHOM.md](docs/LAM-VIEC-NHOM.md) (cách làm việc nhóm). Mục lục tài liệu: [docs/README.md](docs/README.md).

## Chạy

```bash
npm install
npm run dev            # http://localhost:3000, mặc định hiển thị đăng nhập username + password
npm start              # bản chính thức, cần DATABASE_URL + STAFF_TOKEN; xem docs/DUA-LEN-MANG.md
npx tsc --noEmit -p .  # kiểm tra kiểu
npm test               # test, chạy lần lượt từng file
npm run format         # căn lề code (Prettier)
npm run build:widget   # build khung chat khách → frontend/public/widget.js
```

Cấu hình trong `.env` (mẫu: `.env.example`). Không bao giờ ghi key thật vào `.env.example`.

## Thư mục

| Đường dẫn | Nội dung |
|---|---|
| `backend/src/server.ts` | Cổng chính: khởi động Fastify, đăng ký API, phục vụ trang web |
| `backend/src/svc/<service>/` | các domain module (auth, tenant, platform, shop, order, payment, shipping, booking, inbox, customer, channel, ai). Hiện là modular monolith + worker, chưa phải microservices độc lập. Xem [docs/MICROSERVICES.md](docs/MICROSERVICES.md) |
| `backend/src/gateway/` | API gộp dữ liệu nhiều service + ghép file giao diện nhân viên |
| `backend/src/shared/` | Dùng chung: bảo mật, lỗi, request context, durable jobs, secrets, kho file |
| `backend/supabase/migrations/` | Cấu trúc database (PGlite khi dev, Postgres khi có `DATABASE_URL`) |
| `backend/tests/` | Test tự động (Vitest) |
| `frontend/index.html` | Cổng đăng nhập |
| `frontend/workspace/` | Workspace quản trị doanh nghiệp, nhân sự, chi nhánh và kênh |
| `frontend/platform/` | Console quản trị toàn nền tảng |
| `frontend/invite/` | Chấp nhận lời mời một lần; không có public signup |
| `frontend/chatos/js/`, `css/` | Giao diện nhân viên, mỗi file một phần màn hình; server ghép thành `/chatos.js`, `/chatos.css` |
| `frontend/widget/widget.ts` | Khung chat của khách (nguồn) |
| `frontend/public/` | Logo, cờ, `widget.js` (bản build) |
| `docs/` | Tài liệu |
| `.data/` | Dữ liệu local (DB, ảnh), không commit |

## Tenant isolation, AI budget và message delivery

Bản cập nhật kỹ thuật ngày 24/12/2026 bổ sung RLS ở PostgreSQL, AI usage ledger/budget, durable inbound/outbound jobs và quy trình đối soát tin outbound chưa rõ kết quả. Đọc [docs/HARDENING-2026-12-24.md](docs/HARDENING-2026-12-24.md) và [docs/SAAS-OPERATIONS.md](docs/SAAS-OPERATIONS.md) trước khi triển khai staging. Những kiểm tra tĩnh không thay thế test PostgreSQL, Vitest, typecheck và provider sandbox; chưa coi là production-ready cho tới khi go-live checklist đạt.

## API sửa / thu hồi / xoá tin nhắn

Cần header `x-staff-token`. `:id` là mã tin nhắn.

| API | Tác dụng |
|---|---|
| `PATCH /api/v1/inbox/messages/:id` với `{ "text": "…" }` | Sửa nội dung; khách thấy "Đã chỉnh sửa" |
| `POST /api/v1/inbox/messages/:id/recall` | Thu hồi: xoá nội dung ở cả hai bên |
| `DELETE /api/v1/inbox/messages/:id` | Chỉ ẩn phía nhân viên, khách vẫn thấy |
| `PUT /api/v1/inbox/messages/:id/reaction` với `{ "emoji": "❤️" }` | Thả cảm xúc (`null` để bỏ), tự gửi sang Messenger / Instagram / Zalo |
| `POST /api/v1/inbox/messages/:id/reconcile` | Owner/admin/manager đối soát tin outbound `unknown`; chỉ cập nhật trạng thái, không gửi lại |
| `POST /api/v1/chat/messages/:id/reaction` (khung chat web) | Khách thả cảm xúc |

Lỗi: `400` mã tin sai hoặc nội dung trống, `401` thiếu/sai token, `404` không có tin, `409` không được phép (tin của khách, tin đã thu hồi, sửa tin có tệp, tin đã gửi qua kênh ngoài).

Sự kiện SSE: `message.updated` khi sửa / thu hồi, `message.deleted` khi xoá phía nhân viên.

## API chuyển hội thoại (AI ↔ nhân viên)

Mọi API inbox cần header `x-staff-token` lấy từ phiên đăng nhập (hoặc khóa nội bộ `STAFF_TOKEN` khi gọi từ dịch vụ tin cậy). Màn đăng nhập mặc định hoạt động cả ở môi trường dev; chỉ bật demo bypass local bằng `CHATOS_DEV_BYPASS=1`.

Mỗi hội thoại có một người xử lý:
- `ai` — AI tự trả lời khách.
- `staff` — AI im lặng, nhân viên trả lời qua `POST /api/v1/inbox/conversations/:id/messages`.

### Xem ai đang xử lý

```
GET /api/v1/inbox/conversations/:id/handoff
```

### Chuyển

```
POST /api/v1/inbox/conversations/:id/handoff
Content-Type: application/json

{ "to": "staff", "reason": "Khách muốn đổi đơn" }   // reason tuỳ chọn
{ "to": "ai" }
```

- `to: "staff"` → AI ngừng trả lời. Nếu có `reason`, hội thoại được gắn cờ 🔔 "Cần nhân viên" kèm lý do (tối đa 200 ký tự).
- `to: "ai"` → AI trả lời lại; cờ "Cần nhân viên" được tắt.

Kết quả (cả GET và POST):

```json
{
  "id": "…", "mode": "human", "handled_by": "staff",
  "needs_staff_at": "2026-12-15T12:00:00Z", "needs_staff_reason": "Khách muốn đổi đơn",
  "unread_count": 0, "last_message_preview": "…", "last_message_at": "…"
}
```

Lỗi: `400` khi `to` sai, `401` thiếu/sai token, `404` không có hội thoại.

Mỗi lần chuyển phát sự kiện `conversation.updated` trên `GET /api/v1/inbox/stream` (SSE) để mọi màn hình inbox cập nhật ngay.

Lối tắt cũ vẫn chạy: `POST …/:id/takeover` (= `to: "staff"`), `POST …/:id/release` (= `to: "ai"`).

Ngoài ra AI tự gắn cờ "Cần nhân viên" khi gặp câu nó không trả lời được (không đổi người xử lý); cờ tự tắt khi nhân viên nhắn khách.


## Giao diện và CI/CD

- Màn hình nhân viên đăng nhập bằng **username + password**; không có đăng ký công khai.
- CSS được ghép tự động từ `frontend/chatos/css/`; sửa file nguồn, không sửa file bundle.
- GitHub Actions chạy typecheck, test, kiểm tra cú pháp JavaScript frontend, kiểm tra migration/architecture, đối chiếu OpenAPI với route SaaS và build widget. Cấu hình `RENDER_DEPLOY_HOOK_URL` và `RENDER_WORKER_DEPLOY_HOOK_URL` trong GitHub Actions Secrets để deploy web/worker sau CI.
- Khởi tạo Platform Admin qua `npm run admin:create`; Platform Admin tạo organization và owner invitation tại `/platform`. Owner quản trị workspace tại `/workspace`.
- Worker chạy riêng bằng `npm run worker`. Cấu hình môi trường và checklist production tại [docs/SAAS-OPERATIONS.md](docs/SAAS-OPERATIONS.md).
- `GET /health`, `/robots.txt` và `/sitemap.xml` phục vụ health check và crawler.


Vận hành bảo mật kênh: sau khi backup database và cấu hình `CHANNEL_CREDENTIALS_ENCRYPTION_KEY`, chạy `npm run admin:encrypt-channel-credentials` một lần để mã hóa credential plaintext được lưu từ phiên bản cũ. Xem `docs/SAAS-OPERATIONS.md`.


Chạy API và worker cùng PostgreSQL/pgvector bằng Docker: sao chép `.env.docker.example` thành `.env`, điền secret rồi chạy `docker compose up --build -d`. Xem `docs/SAAS-OPERATIONS.md` để bootstrap Platform Admin và vận hành.
