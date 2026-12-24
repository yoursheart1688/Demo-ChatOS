# Kiến trúc domain services và lộ trình microservices của ChatOS

ChatOS hiện là **modular monolith + background worker**, không phải 10 microservices độc lập. Các domain `auth`, `tenant`, `platform`, `shop`, `order`, `payment`, `shipping`, `booking`, `inbox`, `customer`, `channel`, `ai` được tách module và schema dữ liệu; API Gateway đăng ký các route trong cùng một tiến trình Fastify. Worker chạy ở tiến trình/service riêng và dùng Postgres để xử lý durable jobs.

**Giai đoạn hiện tại:**
- API Gateway và các domain nghiệp vụ chạy chung một web service; worker deploy độc lập.
- PostgreSQL dùng schema theo domain (`svc_auth`, `svc_inbox`, `svc_tenant`, `svc_platform`…), không phải database riêng cho từng service.
- Một số tích hợp control-plane (auth ↔ tenant, inbox ↔ usage/outbox, tenant ↔ user/shop/channel/billing) vẫn đọc/ghi schema domain khác. Các ngoại lệ này được khai báo trong `backend/tests/boundaries.test.ts`; chưa đủ điều kiện để gọi là độc lập hoàn toàn.
- Ranh giới module/public `index.ts`, schema ownership và test kiến trúc là bước đệm. Muốn tách thành microservices thật phải bổ sung remote service contracts, database ownership, event broker, idempotent consumers, auth nội bộ, retry/timeouts, observability và quy trình migration dữ liệu.
- Chi tiết vận hành SaaS, tenant provisioning, worker, billing limits và các hạng mục chưa xong xem `docs/SAAS-OPERATIONS.md`.

## 1. Sơ đồ tổng thể

```mermaid
flowchart LR
    subgraph Client["Người dùng"]
        STAFF["Trang nhân viên<br/>ChatOS"]
        WIDGET["Widget chat<br/>trên web quán"]
        META["Messenger / Instagram<br/>(Meta webhook)"]
        ZALO["Zalo OA<br/>(webhook)"]
    end

    GW["API Gateway<br/>backend/src/server.ts + backend/src/gateway<br/>(định tuyến, gộp dữ liệu)"]

    STAFF --> GW
    WIDGET --> GW
    META --> GW
    ZALO --> GW

    subgraph Services["Domain modules (same Fastify process)"]
        AUTH["auth"]
        TENANT["tenant"]
        PLATFORM["platform"]
        SHOP["shop"]
        ORDER["order"]
        PAY["payment"]
        SHIP["shipping"]
        BOOK["booking"]
        INBOX["inbox"]
        CUST["customer"]
        CHAN["channel"]
        AI["ai"]
    end

    GW --> AUTH & TENANT & PLATFORM & SHOP & ORDER & PAY & SHIP & BOOK & INBOX & CUST & CHAN & AI

    subgraph DB["Postgres: mỗi service một schema"]
        D1[("svc_auth")]
        DT[("svc_tenant")]
        DP[("svc_platform")]
        D2[("svc_shop")]
        D3[("svc_order")]
        D5[("svc_booking")]
        D6[("svc_inbox")]
        D7[("svc_customer")]
        D8[("svc_channel")]
        D9[("svc_ai")]
    end

    AUTH --> D1
    TENANT --> DT
    PLATFORM --> DP
    SHOP --> D2
    ORDER --> D3
    BOOK --> D5
    INBOX --> D6
    CUST --> D7
    CHAN --> D8
    AI --> D9

    SHIP -. "OpenStreetMap<br/>(Photon + OSRM)" .-> EXT1(("Bản đồ"))
    PAY -. "VietQR" .-> EXT2(("Ngân hàng"))
    AI -. "Gemini / Claude / OpenAI" .-> EXT3(("Mô hình AI"))
    CHAN -. "Graph API / Zalo API" .-> EXT4(("Kênh chat"))
```

- `payment` và `shipping` **chưa có bảng riêng**: payment tính QR từ đơn, shipping tính đường đi và tiền ship qua bản đồ.
- Bảng của bản khách sạn cũ (phòng, đặt phòng, payOS) vẫn còn trong database ở schema `public`, nhưng code đã xoá (22/12/2026): không service nào đọc / ghi các bảng này.

## 2. Danh sách service

| Service | Lo việc gì | Dữ liệu riêng (schema.bảng) | API của service | Gọi tới service |
|---|---|---|---|---|
| **auth** | Đăng nhập nhân viên bằng username + mật khẩu, phiên đăng nhập 30 ngày, chặn dò mật khẩu; không có đăng ký công khai | `svc_auth.staff_users`, `svc_auth.staff_sessions` | `POST /api/v1/auth/login`, `GET /api/v1/auth/me`, `POST /api/v1/auth/logout` | (không) |
| **shop** | Thông tin quán (giờ mở cửa, tiền ship mặc định, tài khoản ngân hàng), thực đơn, tính giá món ở server | `svc_shop.properties`, `svc_shop.menu_items` | `GET /api/v1/inbox/menu`, `GET /api/v1/inbox/shop` | shipping |
| **order** | Đơn món (mang về / giao / tại quán), trạng thái đơn, trạng thái thanh toán của đơn, đọc món từ lời khách | `svc_order.orders` | `POST /api/v1/inbox/conversations/:id/orders`, `PATCH /api/v1/inbox/orders/:id` | shop, inbox |
| **payment** | Mã VietQR + bill, nội dung chuyển khoản, gửi bill / QR cho khách, đánh dấu đã nhận tiền | (chưa có bảng riêng) | `GET /api/v1/inbox/orders/:id/qr`, `POST …/send-bill`, `POST …/send-qr`, `POST …/paid` | order, customer, shop, inbox |
| **shipping** | Gợi ý địa chỉ, quãng đường từ quán, tiền ship kiểu Grab | (không lưu dữ liệu) | `GET/POST /api/v1/inbox/maps/suggest`, `GET/POST /api/v1/inbox/maps/quote` | ai (chuẩn hoá chữ) |
| **booking** | Bàn của quán, tìm bàn trống, giữ bàn, đổi trạng thái đặt bàn | `svc_booking.dining_tables`, `svc_booking.table_bookings` | `GET /api/v1/inbox/tables`, `POST /api/v1/inbox/conversations/:id/bookings`, `PATCH /api/v1/inbox/bookings/:id` | shop, inbox |
| **inbox** | Hội thoại, tin nhắn, đường đi của một tin (nhận → AI → gửi trả), tóm tắt, mẫu trả lời nhanh, file đính kèm, dịch, chép lời tin thoại, widget chat, sự kiện trực tiếp | `svc_inbox.conversations`, `messages`, `conversation_summaries`, `quick_replies`, `media_files` | 27 API `/api/v1/inbox/conversations…`, `/messages…`, `/quick-replies…`, `/stream`, widget `/api/v1/chat/*`, `/api/v1/widget/config` | ai, channel, customer, order, booking, shop, shipping |
| **customer** | Hồ sơ khách (tên, SĐT, quốc gia, địa chỉ, ghi chú), ảnh giấy tờ (tự xoá đúng hạn) | `svc_customer.guest_profiles`, `guest_companions`, `private_files` | `GET/PUT /api/v1/inbox/conversations/:id/profile` | inbox |
| **channel** | Kết nối Messenger, Instagram, Zalo, web: nhận webhook, kiểm tra chữ ký, gửi tin ra kênh | `svc_channel.channel_accounts` | `GET/POST /api/v1/webhooks/meta`, `POST /api/v1/webhooks/zalo` | inbox |
| **ai** | Trợ lý AI trả lời khách, công cụ đặt món / đặt bàn, đọc chữ viết tắt, học câu trả lời của chủ quán, câu hỏi chờ chủ quán | `svc_ai.kb_chunks`, `open_questions`, `ai_shorthand`, `review_pairs` | `GET /api/v1/inbox/open-questions`, `POST …/:id/answer`, `POST …/:id/send` | inbox, order, booking, shop, customer, shipping |
| **tenant** | Organization, branch access, membership, invitation, tenant context, onboarding, usage metering | `svc_tenant.*` | `/api/v1/tenant/*`, `/api/v1/invitations/*` | auth, shop, channel, platform |
| **platform** | Platform admin, plans, subscriptions, invoices, usage, audit, outbox, jobs | `svc_platform.*` | `/api/v1/platform/*` | tenant, auth, inbox |

**API Gateway** (`backend/src/server.ts` + `backend/src/gateway/`):
- Đăng ký API của mọi service và phục vụ trang web.
- Chỉ có một API gộp dữ liệu: `GET /api/v1/inbox/conversations/:id/fnb`, lấy đơn mới nhất (order) và đặt bàn mới nhất (booking) của một cuộc chat.
- Gateway **không đọc database**.

## 3. Cấu trúc thư mục

```
backend/src/
  server.ts                     API Gateway: khởi động, đăng ký API của các service, phục vụ trang web
  gateway/composite-routes.ts   API gộp dữ liệu nhiều service
  gateway/frontend-assets.ts    Ghép giao diện nhân viên (frontend/chatos) thành /chatos.js, /chatos.css
  db.ts                         Kết nối Postgres / PGlite + chạy migration
  shared/                       Dùng chung, không có dữ liệu riêng: bảo mật, lỗi, sự kiện trực tiếp, kho file, http
  svc/<service>/
    index.ts                    CỔNG VÀO: service khác chỉ được import từ đây
    routes.ts                   API của service
    *.ts                        Logic + truy vấn vào schema svc_<service>
backend/supabase/migrations/0036_service_schemas.sql   Tạo schema và chuyển bảng về đúng service
backend/tests/boundaries.test.ts                       Test khoá ranh giới giữa các service
```

## 4. Luật ranh giới (test tự kiểm tra)

1. **Mỗi service chỉ đọc ghi schema của mình.** Ví dụ `svc/payment` muốn biết tên khách thì gọi `getProfile()` của customer, không `join` bảng `guest_profiles`.
2. **Gọi service khác chỉ qua `index.ts` của nó.** Không import thẳng file bên trong service khác.
3. **Gateway, server và `shared/` không đụng database.**
4. **Gộp dữ liệu nhiều service thì gọi từng service rồi ghép kết quả.** Ví dụ danh sách chat: inbox lấy hội thoại, rồi hỏi theo lô `orderBadges()` (order), `bookingBadges()` (booking), `profileBadges()` (customer).
5. **Đổi cấu trúc dữ liệu chỉ bằng migration mới.** Bảng mới phải nằm trong schema của service sở hữu.

Chạy `npx vitest run backend/tests/boundaries.test.ts` để kiểm tra. Test liệt kê đúng file nào đang đọc bảng của ai.

## 5. Lộ trình tách thành microservices thật

Không tách tất cả cùng lúc khi chưa có nhu cầu tải/đội ngũ vận hành. Đề xuất theo thứ tự:

| Thứ tự | Domain | Điều kiện trước khi tách |
|---|---|---|
| 1 | Channel ingress | Webhook signature, raw payload retention, idempotency và durable queue đã test |
| 2 | AI worker | Quota reservation, cost attribution, timeouts, fallback và prompt/version tracking |
| 3 | Notification | Email/SMS provider, retry, template version, delivery receipts |
| 4 | Billing | Provider checkout/webhook, reconciliation, immutable invoice/payment ledger |
| 5 | Identity/Tenant | Token verification nội bộ, organization context, permission contract và cache invalidation |
| 6 | Commerce/Inbox | Event contract ổn định, outbox consumers idempotent, data export/migration rehearsal |

Mỗi lần tách phải có contract test, versioned API/event schema, database ownership rõ, read/write migration plan, rollback, tracing và dashboards. Không cho service mới truy cập trực tiếp database của service khác.

**Hạ tầng hiện tại chưa có broker phân tán**: bảng outbox + worker là nền tảng nội bộ trong PostgreSQL. Khi cần nhiều consumer/service độc lập, chọn NATS/RabbitMQ/Kafka theo throughput và yêu cầu ordering; không gọi bảng outbox là Kafka/NATS.


Các endpoint vận hành của gateway: `GET /health`, `GET /robots.txt`, `GET /sitemap.xml`. Sitemap chỉ liệt kê đường dẫn gốc của cổng nhân viên; các API và tài nguyên nội bộ được khai báo Disallow trong robots.txt.
