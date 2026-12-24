# ChatOS SaaS — hardening database, AI budget và message delivery

**Cập nhật:** 24/12/2026  
**Source:** `Orchestrated-Service-Tech-saas-platform`  
**Migration mới nhất:** `0045_fix_recursive_tenant_rls.sql`

## Phạm vi đã triển khai

### 1. Database tenant isolation

- PostgreSQL dùng role runtime `chatos_app` (`NOLOGIN`, không `SUPERUSER`, `CREATEDB`, `CREATEROLE` hoặc `BYPASSRLS`). Runtime query/transaction chạy `SET LOCAL ROLE chatos_app` và set tenant context bằng transaction-local settings: property, organization, user, role, platform-admin, system và widget key.
- Bật và `FORCE ROW LEVEL SECURITY` cho operational tables ở schema `svc_*` và legacy `public`; bảng có `property_id` lọc trực tiếp, bảng liên kết dùng `conversation_id`, `guest_profile_id`, `room_type_id` hoặc `reservation_id`; bảng không có tenant locator bị khóa system-only.
- Tenant control-plane (organizations, branch grants, memberships, invitations, subscription, usage, audit, jobs, outbox) có policy theo organization; AI usage chỉ đọc được trong organization hiện hành; AI budget chỉ owner/admin được sửa. Catalog plan cho phép tenant đọc nhưng system/platform admin mới được ghi.
- `staff_users`: nhân viên chỉ đọc tài khoản là thành viên active của organization đang chọn; thao tác tạo/sửa account chỉ chạy dưới system context. `staff_sessions` system-only. Runtime role chỉ SELECT migration registry, không được sửa lịch sử migration.
- Sau khi migration 0044 áp dụng, seed chạy trong trusted system context để không bị RLS chặn hoặc phải hạ bảo vệ.

**Điều kiện bắt buộc:** RLS có hiệu lực trên PostgreSQL. PGlite local/test không chứng minh được policy, role và privilege tương đương production. Phải chạy migration trên Postgres staging, xác minh owner/role/`current_user`, quyền `SET ROLE`, `rolsuper` và `rolbypassrls`; production nên tách credential triển khai/migration khỏi credential runtime và giới hạn truy cập `DATABASE_URL`.

### 2. AI budget và usage ledger

- Mọi đường gọi reply, translation và transcription đều reserve quota trước provider call bằng transaction + idempotency key. Translation giới hạn 5.000 ký tự; transcription giới hạn audio 25 MB; prompt context bị giới hạn theo `AI_MAX_CONTEXT_CHARS`; có request timeout và per-conversation rate limit.
- Mỗi operation ghi organization/property/conversation, operation, provider/model, input/output tokens, audio bytes, status, idempotency key và USD cost estimate.
- Owner/admin cấu hình `monthly_limit_usd` và hard-limit trong workspace (`/workspace`); backend reserve `AI_MAX_REQUEST_COST_USD` cho mỗi provider round. Một reply reserve tối đa 5 round theo `MAX_PROVIDER_ROUNDS_PER_REPLY` để bao phủ tool calls; translation/transcription reserve 1 round. Actual cost được ước lượng từ `AI_MODEL_PRICING_JSON`.
- Provider xác nhận thất bại: giải phóng USD reserve nhưng vẫn ghi một AI credit attempt. Kết quả không rõ (`unknown`): giữ reserve, không gọi model lại với cùng idempotency key. Reservation treo quá 10 phút được cleanup thành `unknown`.
- Có kiểm soát chi phí theo tổ chức, nhưng số USD vẫn là ước lượng, không phải số thanh toán cuối cùng. Nếu pricing chưa cấu hình hoặc provider tính phí khác với mô hình token/audio, cần đối chiếu invoice thực tế. `AI_MAX_REQUEST_COST_USD` là mức reserve, không phải trần chi phí provider có thể vượt.

### 3. Webhook inbound và outbound delivery

- Webhook inbound xác thực/chuẩn hóa event, sau đó ghi message + unique idempotency key + durable `inbox.process-inbound` job trong cùng PostgreSQL transaction. Chỉ ACK provider sau khi commit; webhook trùng được trả kết quả duplicate. Khi provider có message ID, khóa replay dùng provider message ID; nếu thiếu thì dùng canonical payload hash.
- Worker dùng PostgreSQL jobs, lease, `FOR UPDATE SKIP LOCKED`, retry/backoff và dead-letter. Các job inbound/outbound của cùng conversation được claim tuần tự; không giữ DB transaction khi chờ LLM hoặc channel provider.
- Outbound message + durable delivery job được ghi cùng transaction. Trạng thái: `queued → sending → sent|failed|unknown`. `Idempotency-Key` cố định giúp client retry không sinh thêm message/job. Frontend ChatOS đã gửi stable key cho text, file và voice.
- Chỉ lỗi provider xác nhận chưa nhận (ví dụ HTTP 429 theo adapter) mới tự retry. Timeout, lỗi socket/5xx sau khi bắt đầu gửi, hoặc worker chết ở trạng thái `sending` chuyển `unknown` và không retry mù.
- Có endpoint `POST /api/v1/inbox/messages/{messageId}/reconcile` và nút trong UI cho owner/admin/manager. Chỉ đối soát `unknown`, có audit log; `resolution=sent` đánh dấu đã gửi, `resolution=not_sent` chuyển failed để nhân viên chủ động gửi thành tin mới. Endpoint đối soát không phát sinh lần gửi nào.

**Giới hạn nền tảng:** không thể hứa exactly-once tuyệt đối nếu provider đã nhận tin nhưng ACK bị mất và API provider không có idempotency/reconciliation tương ứng. Client bên ngoài ChatOS phải gửi `Idempotency-Key` cố định khi retry; bỏ header vẫn được hỗ trợ tương thích nhưng không có bảo đảm chống duplicate ở lớp HTTP.

## Cấu hình liên quan

| Biến | Mục đích |
|---|---|
| `AI_MAX_REQUESTS_PER_CONVERSATION_PER_MINUTE` | Giới hạn tốc độ AI theo hội thoại, mặc định 10 |
| `AI_MAX_CONTEXT_CHARS` | Giới hạn lịch sử được đưa vào prompt, mặc định 16.000 |
| `AI_MAX_REQUEST_COST_USD` | USD reserve mỗi provider call khi hard budget bật, mặc định 0.05 |
| `AI_MODEL_PRICING_JSON` | Bảng đơn giá USD theo model và token/audio; phải cập nhật từ bảng giá provider đã xác minh |
| `DATABASE_URL` | Kết nối Postgres; giữ secret này trong secrets manager, không đưa vào client/log |

Ví dụ `AI_MODEL_PRICING_JSON` trong `.env.example` chỉ là cấu trúc mẫu. Các giá trị `0` trong đó là placeholder, không dùng làm bảng giá production.

## Kiểm tra đã chạy trên source

- Architecture check: đạt; 45 migrations đã đăng ký, nhận diện tenant RLS, AI usage ledger, reconciliation và cleanup.
- Frontend syntax check: đạt; 26 file nguồn và bundle ChatOS ghép theo thứ tự chạy.
- SaaS OpenAPI contract check: đạt; 22 tenant/platform operations được đối chiếu.
- TypeScript syntax transpile: 94 file backend/frontend/scripts, 0 lỗi cú pháp (global TypeScript compiler; đây không phải typecheck).
- JavaScript `node --check`: đạt cho backend/frontend/scripts.
- YAML parse: `docs/openapi.yaml`, `render.yaml`, `compose.yaml`, CI workflow đều hợp lệ.
- Bổ sung regression tests cho outbound idempotency, reconciliation và AI budget ledger.

## Chưa thể xác nhận trong môi trường hiện tại

- Chưa chạy Vitest/runtime tests, full `tsc --noEmit`, Vite production build hoặc `npm run ci`: workspace thiếu `node_modules`, `@types/node`, `vitest` và `vite`.
- Chưa apply migration trên PostgreSQL/Supabase thật và chưa test trực tiếp RLS với hai tenant.
- Chưa có credentials sandbox Meta/Instagram/Zalo để test signature, duplicate webhooks, outbound 429/5xx/timeout và kiểm tra kết quả unknown.
- Chữ ký/canonicalization webhook Zalo còn cần fixture từ OA sandbox thật.

## Trình tự nghiệm thu staging trước production

1. `npm ci` trên CI sạch; chạy `npm run typecheck`, `npm test`, `npm run build:widget`, `npm run ci`.
2. Tạo Postgres staging sạch và một bản có dữ liệu nâng cấp; chạy migrations 0001–0045; kiểm tra `chatos_app` không owner/superuser/bypassrls và thử SQL đọc chéo hai tenant.
3. Test toàn bộ API, media, SSE, worker, retrieval và control-plane với hai organization; thử `RESET ROLE`/quyền trực tiếp theo threat model và tách credential runtime/migration.
4. Test webhook duplicate/replay, worker restart, provider 429, 5xx, timeout, process-kill ở trạng thái sending; xác minh mọi kết quả mơ hồ là `unknown` và không gửi lại tự động.
5. Chạy Meta/Zalo sandbox thật; xác minh signature, mapping provider message ID, policy retry và UI reconciliation.
6. Cấu hình dashboard/alert cho queue age, dead-letter, unknown outbound, AI spend/reservations, database pool và provider errors.

**Kết luận:** các thay đổi đã được đưa vào source và qua kiểm tra cú pháp/contract tĩnh. Chưa được gọi là production-ready cho tới khi các gate PostgreSQL, Vitest/typecheck/build và provider sandbox ở trên đạt.


## Full-source audit follow-up

- Added migration `0045_fix_recursive_tenant_rls.sql` to repair the `organization_properties` policy. The widget-key check belongs on `svc_shop.properties`; the mapping table policy now checks only system/platform/organization scope, avoiding a circular RLS reference.
- `propertyByPublicKey` resolves the property using its public widget key, then reads its organization mapping in a separate trusted system context.
- Server bootstrap property lookup, dev demo seed/reset, media capability-token lookup, and startup backfill now explicitly use trusted system context after PostgreSQL RLS is enabled.
- The architecture check now guards against the recursive policy and unscoped system bootstrap regressions.
- Google Maps short-link expansion now requires an exact HTTPS hostname allowlist, rejects user-info/deceptive hosts and non-Google redirects, and uses DNS-pinned public-IP requests with a response-size limit. Malformed percent escapes no longer break address lookup.
- AI reply hard-budget reservation now covers the maximum five tool-call rounds before the first provider request; providerAgent loops and the budget multiplier share `MAX_PROVIDER_ROUNDS_PER_REPLY`. Translation/transcription still reserve one provider round.
- Added regression assertions for `google.com@127.0.0.1`, deceptive Google subdomains, external redirect rejection and malformed URL escapes; the AI ledger test now checks the five-round reservation.
- These changes are statically checked; still run migrations and authorization tests on real PostgreSQL before production use.
