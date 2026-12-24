# Thiết kế cơ sở dữ liệu ChatOS (ERD)

Mẫu chung cho backend. Lấy từ cấu trúc thật sau khi chạy hết 47 migration trong `backend/supabase/migrations/` (đến `0047_expire_legacy_media.sql`, ngày 24/12/2026).

- **Hệ quản trị:** PostgreSQL (Supabase trên web thật; PGlite khi chạy trên máy).
- **Mỗi domain một schema riêng** (migration `0036_service_schemas.sql`, xem [MICROSERVICES.md](MICROSERVICES.md)). Đây là modular monolith, chưa phải database ownership độc lập của từng microservice. Các ranh giới control-plane được kiểm tra bằng test:

| Schema | Service | Bảng |
|---|---|---|
| `svc_auth` | auth | staff_users, staff_sessions |
| `svc_tenant` | tenant | organizations, organization_properties, memberships, membership_properties, invitations |
| `svc_platform` | platform | plans, subscriptions, invoices, usage_events, ai_usage_events, ai_budgets, audit_logs, outbox_events, jobs, realtime_events, rate_limit_buckets |
| `svc_shop` | shop | properties, menu_items |
| `svc_order` | order | orders |
| `svc_booking` | booking | dining_tables, table_bookings |
| `svc_inbox` | inbox | conversations, messages, conversation_summaries, quick_replies, media_files |
| `svc_customer` | customer | guest_profiles, private_files (guest_companions: của bản khách sạn cũ, không còn dùng) |
| `svc_channel` | channel | channel_accounts |
| `svc_ai` | ai | kb_chunks, open_questions, ai_shorthand, review_pairs |
| `public` | bản khách sạn cũ (code đã xoá 22/12/2026) | room_types, rooms, reservations, payments… |

Migration `0046_runtime_reliability.sql` bổ sung:
- `svc_platform.realtime_events`: luồng sự kiện SSE dùng chung giữa API và worker; chỉ đọc theo property hiện tại.
- `svc_platform.rate_limit_buckets`: bộ đếm rate-limit cố định theo cửa sổ, lưu hash subject để không lưu IP/username thô.
- `svc_inbox.media_files.expires_at/revoked_at`: hết hạn/thu hồi link media.
- `svc_channel.channel_accounts.app_id`: định danh ứng dụng Zalo OA dùng khi xác minh webhook.
- `0047_expire_legacy_media.sql`: gán thời hạn 365 ngày cho media cũ chưa có `expires_at`; media mới dùng `MEDIA_URL_TTL_DAYS`.

Sơ đồ bên dưới ghi tên bảng không kèm schema; khoá ngoại chéo schema vẫn giữ ở giai đoạn 1.
- **Đổi cấu trúc:** chỉ bằng migration mới `00NN_ten.sql`, thêm tên vào danh sách trong `backend/src/db.ts`. Không sửa migration đã chạy.
- **Quy ước:** khoá chính `id uuid` (dữ liệu nghiệp vụ) hoặc `id bigint identity` (dữ liệu nhiều dòng như tin nhắn); tiền `bigint` theo đồng; giờ `timestamptz`; các bảng nghiệp vụ F&B có `property_id` (một chi nhánh = một property); dữ liệu control-plane dùng `organization_id` và membership.

Ký hiệu trong sơ đồ: `||--o{` = một – nhiều, `||--o|` = một – không hoặc một. `PK` khoá chính, `FK` khoá ngoại, `UK` duy nhất.

## 1. ERD phần đang dùng (quán ăn)

```mermaid
erDiagram
    organizations ||--o{ organization_properties : contains
    properties ||--o| organization_properties : belongs_to
    organizations ||--o{ memberships : has
    staff_users ||--o{ memberships : joins
    memberships ||--o{ membership_properties : scoped_to
    properties ||--o{ membership_properties : grants
    organizations ||--o{ invitations : invites
    organizations ||--|| subscriptions : subscribes
    plans ||--o{ subscriptions : prices
    organizations ||--o{ usage_events : consumes
    organizations ||--o{ ai_usage_events : meters
    organizations ||--o| ai_budgets : limits
    organizations ||--o{ audit_logs : records
    organizations ||--o{ outbox_events : emits
    organizations ||--o{ jobs : schedules
    properties ||--o{ channel_accounts : "có kênh"
    properties ||--o{ conversations : "có"
    properties ||--o{ menu_items : "thực đơn"
    properties ||--o{ dining_tables : "bàn"
    properties ||--o{ orders : "đơn"
    properties ||--o{ table_bookings : "đặt bàn"
    properties ||--o{ quick_replies : "câu mẫu"
    properties ||--o{ open_questions : ""
    properties ||--o{ kb_chunks : "kiến thức AI"
    properties ||--o{ ai_shorthand : "chữ viết tắt"
    properties ||--o{ media_files : ""
    channel_accounts ||--o{ conversations : "nhận qua"
    conversations ||--o{ messages : "gồm"
    conversations ||--o| guest_profiles : "hồ sơ khách"
    conversations ||--o| conversation_summaries : "tóm tắt AI"
    conversations ||--o{ orders : "lên đơn"
    conversations ||--o{ table_bookings : "giữ bàn"
    conversations ||--o{ open_questions : "AI chưa biết"
    conversations ||--o{ media_files : "ảnh, tệp"
    conversations ||--o{ review_pairs : ""
    messages ||--o{ messages : "trả lời"
    messages ||--o{ kb_chunks : "AI học từ"
    dining_tables ||--o{ table_bookings : "xếp vào"
    staff_users ||--o{ staff_sessions : "phiên đăng nhập"

    organizations {
        uuid id PK
        text name
        text slug UK
        text status
    }
    organization_properties {
        uuid organization_id PK, FK
        uuid property_id PK, FK
        bool is_primary
    }
    memberships {
        uuid id PK
        uuid organization_id FK
        uuid user_id FK
        text role
        text status
    }
    membership_properties {
        uuid membership_id PK, FK
        uuid property_id PK, FK
    }
    invitations {
        uuid id PK
        uuid organization_id FK
        text email
        text role
        text token_hash UK
        timestamptz expires_at
    }
    plans {
        uuid id PK
        text code UK
        bigint price_monthly_vnd
        jsonb limits
    }
    subscriptions {
        uuid id PK
        uuid organization_id FK
        uuid plan_id FK
        text status
        timestamptz trial_ends_at
    }
    usage_events {
        bigint id PK
        uuid organization_id FK
        text metric
        int quantity
        text idempotency_key
    }
    ai_usage_events {
        bigint id PK
        uuid organization_id FK
        uuid property_id FK
        uuid conversation_id
        text operation
        text provider
        text model
        int input_tokens
        int output_tokens
        bigint audio_bytes
        numeric estimated_cost_usd
        text status "reserved, settled, failed, unknown"
        text idempotency_key UK
    }
    ai_budgets {
        uuid organization_id PK, FK
        numeric monthly_limit_usd
        bool hard_limit
        timestamptz updated_at
    }
    audit_logs {
        bigint id PK
        uuid organization_id FK
        text action
        jsonb metadata
    }
    outbox_events {
        bigint id PK
        uuid organization_id FK
        text event_type
        int attempts
        timestamptz dead_at
    }
    jobs {
        bigint id PK
        uuid organization_id FK
        text job_type
        text status
        int attempts
    }
    properties {
        uuid id PK
        text name
        text slug UK
        text address "điểm lấy hàng của shipper"
        uuid public_api_key UK "khoá cho widget"
        time open_time
        time close_time
        bigint delivery_fee
        text bank_bin "VietQR"
        text bank_account
        text bank_account_name
    }
    channel_accounts {
        uuid id PK
        uuid property_id FK
        text channel "messenger, instagram, zalo"
        text external_account_id "page id / OA id"
        text access_token
        text app_secret
        text status "active, disabled"
    }
    conversations {
        uuid id PK
        uuid property_id FK
        uuid channel_account_id FK
        text channel "web, zalo, messenger, instagram..."
        text external_user_id "id khách trên kênh"
        text mode "ai, human"
        text guest_display_name
        text last_message_preview
        timestamptz last_message_at
        int unread_count
        bool is_pinned
        timestamptz needs_staff_at "cờ Cần nhân viên"
        timestamptz ai_resumed_at "bấm AI trả lời tiếp"
    }
    messages {
        bigint id PK
        uuid conversation_id FK
        text role "guest, ai, staff, tool"
        text direction "in, out"
        text content
        jsonb attachments
        text delivery_status "queued, sending, sent, delivered, read, failed, unknown"
        text outbound_idempotency_key UK
        text inbound_idempotency_key UK
        int send_attempts
        timestamptz send_started_at
        bigint reply_to_message_id FK
        timestamptz recalled_at
        timestamptz edited_at
        timestamptz hidden_at
        text reaction "cảm xúc quán thả"
        text guest_reaction "cảm xúc khách thả"
        timestamptz reaction_at
        timestamptz created_at
    }
    guest_profiles {
        uuid conversation_id PK, FK
        uuid property_id FK
        text full_name
        text phone
        char country "ISO 2 chữ"
        text address
        text notes "ghi chú nội bộ"
        jsonb filled_by "ai / staff theo từng trường"
        timestamptz integrated_at "lần đầu bấm Tích hợp"
    }
    conversation_summaries {
        uuid conversation_id PK, FK
        text headline
        text intent
        jsonb details
        text next_action
        text sentiment
    }
    menu_items {
        uuid id PK
        uuid property_id FK
        text category
        text name
        bigint price
        int sort
        bool is_active
    }
    dining_tables {
        uuid id PK
        uuid property_id FK
        text code "mã bàn"
        text area "Trong nhà, Sân vườn..."
        int seats
        bool is_active
    }
    orders {
        uuid id PK
        uuid property_id FK
        uuid conversation_id FK
        text code UK "DON-XXXXXX"
        text fulfillment "takeaway, delivery, dine_in"
        text status "confirmed ... completed, cancelled"
        jsonb items "món, số lượng, giá lúc đặt"
        bigint subtotal
        bigint delivery_fee
        bigint total
        numeric delivery_km
        text guest_name
        text guest_phone
        text address
        text shipper_name
        text payment_status "unpaid, qr_sent, paid"
        timestamptz paid_at
        text source "ai_chat, staff..."
    }
    table_bookings {
        uuid id PK
        uuid property_id FK
        uuid conversation_id FK
        uuid table_id FK
        text code UK "BAN-XXXXXX"
        int party_size
        timestamptz booked_at
        int duration_minutes
        text status "booked, seated, completed, cancelled, no_show"
        text guest_name
        text guest_phone
    }
    quick_replies {
        bigint id PK
        uuid property_id FK
        text title
        text text
    }
    open_questions {
        bigint id PK
        uuid property_id FK
        uuid conversation_id FK
        text question
        text topic
        text status "open, answered"
        text answer
    }
    kb_chunks {
        bigint id PK
        uuid property_id FK
        text source
        text content
        vector embedding
        bigint source_message_id FK
    }
    ai_shorthand {
        bigint id PK
        uuid property_id FK
        text term UK "theo quán"
        text meaning
    }
    media_files {
        text token PK
        uuid property_id FK
        uuid conversation_id FK
        text mime
        bigint byte_size
        bytea data
    }
    staff_users {
        uuid id PK
        text username UK "unique, case-insensitive"
        text email UK
        text password_hash "scrypt"
        text display_name
    }
    staff_sessions {
        text token_hash PK "sha256"
        uuid user_id FK
        timestamptz expires_at
    }
    review_pairs {
        bigint id PK
        uuid conversation_id FK
        text guest_text
        text ai_draft
        text staff_text
    }
```

## 2. Từ điển dữ liệu (bảng đang dùng)

Cột in đậm là bắt buộc (`not null`). Xoá một quán (`properties`) thì mọi dữ liệu của quán bị xoá theo (`on delete cascade`).

### properties: thông tin quán
| Cột | Kiểu | Ghi chú |
|---|---|---|
| **id** | uuid | Khoá chính |
| **name**, **slug**, **address** | text | `slug` duy nhất; `address` là điểm shipper lấy hàng |
| **public_api_key** | uuid | Duy nhất; widget gửi trong header `x-hostia-key` |
| **open_time**, **close_time** | time | Mặc định 07:00–22:00; đặt bàn / hẹn giờ phải nằm trong khung này |
| **delivery_fee** | bigint | Phí ship mặc định, ≥ 0 |
| bank_bin, bank_account, bank_account_name, bank_name | text | Tài khoản nhận tiền để tạo VietQR |
| **timezone**, **currency** | text | Asia/Ho_Chi_Minh, VND |
| (cột của bản khách sạn) | | `check_in_time, check_out_time, hold_minutes, max_discount_pct, deposit_pct, payos_config, allowed_origins` |

### channel_accounts: tài khoản kênh (Fanpage, Instagram, Zalo OA)
| Cột | Kiểu | Ghi chú |
|---|---|---|
| **id** | uuid | |
| **property_id** | uuid → properties | |
| **channel** | text | `messenger`, `instagram`, `zalo` |
| **external_account_id** | text | Page id / OA id; webhook tìm tài khoản theo cột này |
| **display_name** | text | |
| access_token, app_secret, verify_token | text | Bí mật của kênh, không trả ra API |
| **status** | text | `active`, `disabled` |

### conversations: một khách trên một kênh
| Cột | Kiểu | Ghi chú |
|---|---|---|
| **id** | uuid | |
| **property_id** | uuid → properties | |
| channel_account_id | uuid → channel_accounts | Null với chat website |
| **channel** | text | `web, zalo, messenger, instagram, whatsapp, telegram, voice` |
| **external_user_id** | text | Id khách trên kênh |
| **mode** | text | `ai` (AI trả lời) / `human` (nhân viên giữ) |
| guest_display_name, guest_avatar_url | text | |
| last_message_at, last_message_preview | | Sắp xếp và hiện dòng xem trước |
| **unread_count**, last_read_at | | |
| **is_pinned** | boolean | |
| needs_staff_at, needs_staff_reason | | Cờ "Cần nhân viên" |
| ai_resumed_at | timestamptz | Lúc bấm "AI trả lời tiếp"; tin nhân viên trước mốc này không còn chặn AI |
| guest_id, assigned_to | uuid | Bản cũ, không dùng |

### messages: tin nhắn
| Cột | Kiểu | Ghi chú |
|---|---|---|
| **id** | bigint | Tăng dần; widget lấy tin mới theo `id > after` |
| **conversation_id** | uuid → conversations | |
| **role** | text | `guest`, `ai`, `staff`, `tool` |
| **direction** | text | `in` (khách gửi) / `out` (quán gửi) |
| **content** | text | |
| **attachments** | jsonb | Mảng ảnh / tệp / thẻ thanh toán |
| **delivery_status** | text | `queued, sent, delivered, read, failed` |
| external_message_id, error, sender_name | text | `external_message_id` chống nhận trùng |
| reply_to_message_id | bigint → messages | Trả lời một tin |
| translation_vi, transcript | text | Bản dịch tiếng Việt, chữ từ tin thoại |
| tool_name, tool_payload | | AI gọi công cụ nào, với dữ liệu gì |
| recalled_at, edited_at, hidden_at | timestamptz | Thu hồi / sửa / ẩn phía nhân viên |
| reaction | text | Cảm xúc quán thả cho tin (❤️ 😆 😮 😢 😠 👍), null = chưa thả. Tự gửi sang Messenger / Instagram / Zalo |
| guest_reaction | text | Cảm xúc khách thả (khung chat web, Messenger, Instagram, Zalo), null = chưa thả |
| reaction_at | timestamptz | Lần đổi cảm xúc gần nhất (khung chat web dựa vào để tải lại) |

### guest_profiles: hồ sơ khách (1–1 với conversation)
| Cột | Kiểu | Ghi chú |
|---|---|---|
| **conversation_id** | uuid → conversations | Khoá chính |
| **property_id** | uuid → properties | |
| full_name, phone, address | text | |
| country | char(2) | ISO-3166, vd. `VN` |
| notes | text | Ghi chú nội bộ (ít cay, dị ứng…) |
| **filled_by** | jsonb | Trường nào do AI hay nhân viên điền |
| integrated_at | timestamptz | Lần đầu bấm "✦ Tích hợp" |
| (cột bản khách sạn) | | `id_type, id_front_file_id, id_back_file_id, id_consent_at, check_in_date, check_out_date, room_type_id, adults` |

### menu_items: thực đơn
`id` uuid · **property_id** · **category** · **name** · description · **price** bigint · **sort** int · **is_active** boolean.

### dining_tables: bàn
`id` uuid · **property_id** · **code** · **area** · **seats** int · **is_active**.

### orders: đơn món
| Cột | Kiểu | Ghi chú |
|---|---|---|
| **id** | uuid | |
| **property_id** | uuid → properties | |
| conversation_id | uuid → conversations | Xoá chat thì đơn giữ lại (set null) |
| **code** | text | `DON-XXXXXX`, khách đọc mã này |
| **fulfillment** | text | `takeaway`, `delivery`, `dine_in` |
| **status** | text | `confirmed, preparing, ready, delivering, completed, cancelled` |
| **items** | jsonb | `[{menu_item_id, name, price, qty, note}]`, chụp giá lúc đặt |
| **subtotal**, **delivery_fee**, **total** | bigint | `total` = tiền món (ship tính riêng) |
| delivery_km | numeric(6,2) | |
| guest_name, guest_phone, address | text | |
| wanted_at | timestamptz | Giờ khách hẹn |
| shipper_name, shipper_phone | text | |
| **payment_status** | text | `unpaid, qr_sent, paid` |
| qr_sent_at, paid_at | timestamptz | |
| notes | text | |
| **source** | text | `ai_chat, ai_voice, staff, web_form` |
| **created_at**, **updated_at** | timestamptz | |

### table_bookings: đặt bàn
| Cột | Kiểu | Ghi chú |
|---|---|---|
| **id** | uuid | |
| **property_id**, conversation_id | uuid | conversation set null khi xoá chat |
| table_id | uuid → dining_tables | |
| **code** | text | `BAN-XXXXXX` |
| **party_size** | int | 1–50 |
| **booked_at** | timestamptz | |
| **duration_minutes** | int | Thời gian giữ bàn, để tính bàn trùng giờ |
| area, guest_name, guest_phone, notes | text | |
| **status** | text | `booked, seated, completed, cancelled, no_show` |
| **source** | text | Như `orders.source` |

### staff_users, staff_sessions: đăng nhập nhân viên
| Bảng | Cột | Ghi chú |
|---|---|---|
| staff_users | **id** uuid, **username** (unique, case-insensitive), **email** (duy nhất), **password_hash**, display_name, created_at | Đăng nhập bằng username; username cũ được backfill từ phần trước `@` trong email. Mật khẩu lưu dạng `scrypt$N$salt$hash`, không lưu mật khẩu gốc |
| staff_sessions | **token_hash** (PK), **user_id** → staff_users, created_at, **expires_at** | Chỉ lưu sha256 của mã phiên; hạn 30 ngày; xoá tài khoản thì phiên bị xoá theo |

### Bảng phụ cho AI và nhân viên
| Bảng | Cột chính | Dùng để |
|---|---|---|
| conversation_summaries | **conversation_id** (PK), headline, intent, details, questions, concerns, next_action, sentiment | Thẻ "AI tóm tắt khách" |
| open_questions | id, conversation_id, question, topic, status (`open`/`answered`), answer | Câu AI chưa biết, chờ chủ quán trả lời |
| kb_chunks | id, source, content, embedding (vector), source_message_id | Kiến thức AI học từ chủ quán / nhân viên |
| ai_shorthand | id, **term** (duy nhất theo quán), meaning, example | Chữ viết tắt AI tự học |
| quick_replies | id, title, text | Mẫu trả lời nhanh |
| review_pairs | guest_text, ai_draft, staff_text, edited | So bản nháp AI với câu nhân viên gửi thật |
| media_files | **token** (PK), conversation_id, mime, byte_size, data (bytea) | Ảnh / tệp trong chat, phục vụ qua `/media/:token` |
| webhook_events | provider + event_id (PK), payload | Chống xử lý trùng webhook |
| hostia_migrations | name, applied_at | Migration đã chạy |

## 3. Bảng của bản khách sạn cũ (còn trong DB, code đã xoá)

```mermaid
erDiagram
    properties ||--o{ room_types : ""
    room_types ||--o{ rooms : ""
    room_types ||--o{ rate_calendar : "giá theo ngày"
    room_types ||--o{ room_type_media : ""
    properties ||--o{ guests : ""
    properties ||--o{ services : ""
    properties ||--o{ property_members : "nhân sự"
    reservations ||--o{ reservation_rooms : ""
    reservations ||--o{ reservation_services : ""
    reservations ||--o{ payments : ""
    reservations ||--o{ agreements : ""
    rooms ||--o{ reservation_rooms : ""
    services ||--o{ reservation_services : ""
    conversations ||--o{ reservations : ""
    conversations ||--o{ private_files : "ảnh giấy tờ"
    conversations ||--o{ guest_companions : ""
```

Giữ để không vỡ dữ liệu cũ. Backend mới không nên ghi vào các bảng này; muốn xoá thì làm migration riêng sau khi chắc không còn dùng.

## 4. Quy tắc cho backend

1. **Luôn lọc theo `property_id`** trong mọi truy vấn của nhân viên, kể cả khi đã có `id`.
2. **Tiền là số nguyên đồng** (`bigint`), không dùng số thực.
3. **Giá món lấy từ `menu_items` trên server** lúc lên đơn rồi chụp vào `orders.items`; không tin giá client gửi.
4. **Không tự đổi trạng thái tiền:** `payment_status = 'paid'` chỉ đặt khi nhân viên bấm "Đã nhận tiền".
5. **Thông tin cá nhân** (`guest_profiles`, `orders.guest_phone`, `messages`) chỉ trả qua API có `x-staff-token`.
6. **Đổi cấu trúc** bằng migration mới, viết kiểu `if not exists` để chạy lại không lỗi.


## 2. Tenant isolation và AI/delivery ledger (migrations 0044–0047)

- PostgreSQL runtime sử dụng role `chatos_app` không có `SUPERUSER`, `CREATEROLE`, `CREATEDB` hoặc `BYPASSRLS`; mỗi query/transaction đặt `SET LOCAL ROLE chatos_app` và truyền `app.property_id`, `app.organization_id`, `app.user_id`, `app.is_platform_admin`, `app.is_system` bằng transaction-local settings.
- RLS được bật và `FORCE` trên các bảng nghiệp vụ F&B, bảng legacy `public`, tenant registry, control-plane, AI usage và budget. Bảng thiếu tenant locator bị fail-closed (system-only); widget chỉ được tra cứu property/organization bằng public key phù hợp.
- `svc_auth.staff_users` cho phép đọc hồ sơ của thành viên trong organization đang chọn; tạo/sửa user chỉ trong system context. `staff_sessions` chỉ được đọc/ghi trong system context. Role ứng dụng chỉ được đọc `public.hostia_migrations`, không được sửa migration registry.
- `svc_platform.ai_usage_events` lưu mỗi operation với provider/model/token/audio/cost estimate/status/idempotency key; `ai_budgets` lưu hạn mức USD tháng và cờ hard limit, chỉ owner/admin được sửa. Catalog `svc_platform.plans` đọc được trong tenant nhưng chỉ system/platform admin được thay đổi.
- `svc_inbox.messages` có khóa idempotency inbound/outbound cùng trạng thái `queued`, `sending`, `sent`, `failed`, `unknown` để hỗ trợ replay/đối soát an toàn.

**Lưu ý:** RLS migrations 0044–0047 chỉ được cưỡng chế trên PostgreSQL. PGlite local không thực thi role `chatos_app`/RLS như Postgres, nên không dùng kết quả local để kết luận cách ly dữ liệu đã đạt. Chạy migration trên PostgreSQL staging thật, xác minh quyền sở hữu bảng, `current_user`, quyền `SET ROLE` và `rolsuper`/`rolbypassrls`; giới hạn nghiêm ngặt `DATABASE_URL` và ưu tiên credential runtime riêng với credential migration.


## 3. Runtime reliability (migration 0046)

- `svc_platform.realtime_events`: event stream có `event_key`, property scope và cursor ID để SSE chia sẻ dữ liệu giữa API/worker replicas; inbound message projection được persist idempotent qua outbox consumer; các event khác là projection best-effort và client phải refetch khi reconnect; cleanup sau 7 ngày.
- `svc_platform.rate_limit_buckets`: fixed-window counters dùng chung, chỉ system context được truy cập; subject được SHA-256 trước khi lưu.
- `svc_inbox.media_files.expires_at/revoked_at`: expiration và thu hồi public bearer URL. Migration `0047_expire_legacy_media.sql` gán hạn 365 ngày từ `created_at` cho các dòng legacy trước đây chưa có `expires_at`; media mới dùng `MEDIA_URL_TTL_DAYS`.
- `svc_channel.channel_accounts.app_id`: binding Zalo OA webhook với App ID đã cấu hình, kết hợp timestamp freshness để chống replay.

Migration 0046 không chứng minh RLS của Postgres bằng PGlite; migration 0047 đưa các URL media cũ vào cùng chính sách hết hạn. Cần chạy trên PostgreSQL staging với đúng role `chatos_app`, xác nhận SSE cursor và shared limiter qua hai process khác nhau, kiểm tra origin theo hai tenant, và xác minh Zalo bằng fixture OA thật.
