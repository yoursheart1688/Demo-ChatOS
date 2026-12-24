# ChatOS SaaS implementation report

**Ngày:** 24/12/2026  
**Cơ sở:** `Orchestrated-Service-Tech-audited.zip`  
**Định hướng:** SaaS F&B multi-tenant; quản trị tài khoản theo lời mời; kiến trúc modular monolith + worker, sẵn sàng tách domain khi đạt điều kiện.

> **Reliability follow-up 24/12/2026:** báo cáo này là snapshot triển khai ban đầu. Source hiện đã tiếp tục tới migration `0047_expire_legacy_media.sql`: webhook nhận event vào durable queue trước ACK, outbox consumer hand-off AI và persist SSE idempotent, rate limit dùng PostgreSQL, widget origins theo tenant, media cũ/mới có expiry, và AI pricing không hợp lệ chuyển sang `unknown`. Xem `docs/FIXES-2026-12-24.md` và `docs/SAAS-OPERATIONS.md` để biết trạng thái mới nhất.

## 1. Những gì đã được xây trong source

### SaaS identity và tenant

- Organization/workspace, branch/property, membership và grant theo chi nhánh.
- Session được ánh xạ tới organization/branch và role; API F&B lấy property từ request-scoped tenant context.
- Bỏ implicit membership khi login. Có tài khoản hợp lệ nhưng không có membership active thì không truy cập được workspace.
- Không có public signup endpoint; account được tạo qua lời mời một lần hoặc lệnh bootstrap Platform Admin. Tài khoản đã tồn tại phải xác minh username/mật khẩu hiện tại mới được nhận membership.
- Role: `owner`, `admin`, `manager`, `agent`, `viewer`; viewer bị chặn mọi mutation. Agent chỉ được thao tác hội thoại/đơn hàng/đặt bàn theo allowlist trong các branch được cấp quyền, không được quản trị kênh, quick replies hoặc xóa dữ liệu. Chưa có phân công/assignment theo từng hội thoại; các API workspace tiếp tục kiểm tra role tại từng route. Owner mới có thể quản lý owner/admin.
- Chuyển branch chỉ khi membership có quyền. Lời mời mặc định scope vào branch hiện tại; re-invitation thay thế grant cũ nhưng không tự đổi role của membership đang active. Kiểm tra xung đột email/username được tách độc lập khi nhận lời mời; thay đổi vai trò/chủ sở hữu serialize theo organization lock để tránh race condition làm mất owner cuối cùng.
- Migration legacy chỉ ánh xạ tài khoản demo/legacy vào workspace tương ứng, không cấp owner toàn cục cho mọi workspace.

### Onboarding và quản trị

- `Dockerfile` + `compose.yaml`: chạy PostgreSQL/pgvector, API và worker thành các container độc lập trên local/staging.
- `/platform`: console cho Platform Admin để xem metrics, danh sách doanh nghiệp, tạo organization/branch và tùy chọn tạo owner invitation.
- `/invite`: chấp nhận invitation token dùng một lần; nhân viên tạo username/password trong luồng invitation, không phải đăng ký tự do.
- `/workspace`: workspace console cho branch, members, invitations, kênh, store settings, plan/usage.
- `npm run admin:create`: bootstrap Platform Admin từ môi trường bảo mật, không có public super-admin signup.

### Kênh và secrets

- Workspace có API để quản lý Messenger, Instagram, Zalo OA channel accounts và bật/tắt kênh.
- Access token, app secret và verify token được mã hóa AES-256-GCM khi ghi nếu `CHANNEL_CREDENTIALS_ENCRYPTION_KEY` đã cấu hình. Có CLI `npm run admin:encrypt-channel-credentials` để chuyển credential plaintext cũ sang ciphertext sau khi backup database.
- Backend không trả credential bí mật trong API danh sách hoặc API kết nối.
- Website widget hiện hữu giữ nguyên public-key flow.

**Giới hạn:** mã nguồn có cấu hình và persistence kênh, nhưng mỗi provider vẫn cần credentials thật, cấu hình ứng dụng/webhook/permission của Meta hoặc Zalo và kiểm thử sandbox. Không tuyên bố đã xác thực kết nối tài khoản provider thật.

### Subscription, usage và quota

- Plans `trial`, `starter`, `growth`, `scale` là dữ liệu khởi tạo; chưa phải bảng giá thương mại được phê duyệt.
- Subscription, trial 14 ngày, invoices, usage events và audit logs.
- Hạn mức branch, seats, channels, inbound messages và AI replies.
- AI quota được reserve trong transaction và có idempotency key; inbound quota cho phép xử lý tin nhắn chạm đúng ngưỡng, không bị hụt một lượt.
- Entitlement được đánh giá theo từng request: subscription active/trial còn hạn, past_due có grace period 3 ngày, canceled-at-period-end còn kỳ được trả phí; khi hết hiệu lực, mutation bị chặn HTTP 402 nhưng workspace/billing vẫn đọc được. Platform Admin không bị áp quota tenant.
- Platform Admin có API cập nhật plan/status thuê bao; kích hoạt lại mở kỳ billing mới, trial reset 14 ngày và hỗ trợ hủy vào cuối kỳ. Đây là thao tác thủ công, chưa có provider tự thu phí.

**Giới hạn:** chưa có checkout, recurring billing, webhook chữ ký nhà cung cấp, reconciliation, refund hoặc invoice-payment state machine cho tiền thuê bao ChatOS. Entitlement hiện thực thi theo trạng thái subscription đã ghi trong DB; chưa có payment provider để tự động chuyển trạng thái này. Payment/VietQR hiện hữu phục vụ đơn hàng F&B, không phải SaaS billing.

### Worker và outbox

- Worker chạy độc lập bằng `npm run worker`.
- Durable jobs dùng PostgreSQL, lease, `FOR UPDATE SKIP LOCKED`, retry và dead-letter; lease hết hạn sau lần thử cuối được chuyển sang dead-letter thay vì chạy vượt retry budget.
- Scheduled jobs dọn dữ liệu cũ và hết hạn trial.
- Outbox events có retry budget, `dead_at`, `last_error`; worker không đánh dấu đã publish nếu chưa có consumer.
- Migration `0042_outbox_dead_letters.sql` thêm max attempts và trạng thái dead-letter; `0043_outbox_lease_owner.sql` bảo vệ ownership của outbox lease.

**Giới hạn:** hiện chưa có Kafka/NATS/RabbitMQ và chưa có consumer nghiệp vụ cho `inbox.message.received`; event không có consumer sẽ được giữ lại, retry rồi chuyển dead-letter thay vì bị mất âm thầm. Muốn microservices độc lập phải thêm broker, consumers idempotent, schema versioning và remote service contracts.

### Nền tảng triển khai

- CI workflow chạy dependency install, TypeScript typecheck, Vitest, frontend syntax, architecture check và widget build.
- Render blueprint định nghĩa web API và worker thành hai dịch vụ riêng, dùng paid always-on plan.
- Deploy hooks chỉ gọi sau khi validation thành công và cần cấu hình GitHub Secrets.
- `/health`, `/robots.txt`, `/sitemap.xml`; OpenAPI được cập nhật cho tenant, invite, billing và Platform Admin API.
- Tài liệu vận hành, ERD, API contract và kiến trúc đã được đồng bộ với 47 migrations.

### Hardening bổ sung trong bản cập nhật 24/12/2026

- Migration `0044_tenant_rls_ai_delivery.sql` + `0045_fix_recursive_tenant_rls.sql`: runtime role `chatos_app`, `FORCE ROW LEVEL SECURITY` trên operational/control-plane tables, explicit policy cho `staff_users`/`staff_sessions`, AI usage/budget ledger và inbound/outbound idempotency fields.
- PostgreSQL query/transaction đặt `SET LOCAL ROLE chatos_app`, truyền tenant context bằng `set_config(..., true)`; seed sau migration chạy system context để không bypass RLS vô tình.
- Reply, translation, transcription reserve AI credit trước provider call; usage ledger ghi provider/model/token/audio/estimated USD, idempotency key, `reserved/settled/failed/unknown`; workspace có budget control theo tenant.
- Inbound webhook dùng provider message ID làm replay key khi có, ghi message + durable job chung transaction rồi ACK; worker tuần tự theo conversation.
- Outbound message + delivery job được lưu chung transaction; trạng thái `queued/sending/sent/failed/unknown`; retry tự động chỉ với lỗi adapter xác định retryable; kết quả mơ hồ không retry mù. Owner/admin/manager có API và UI để đối soát `unknown` thành sent/failed; thao tác không phát sinh lần gửi mới.
- Hệ thống chủ động gắn cờ nhân viên nếu AI đã chạy nhưng chưa lưu được kết quả, tránh gọi model lần nữa và tính phí/gửi câu trả lời trùng. Cleanup đánh dấu reservation AI bị treo quá 10 phút thành `unknown` để ledger không giữ trạng thái `reserved` vô hạn; provider xác nhận thất bại sẽ giải phóng USD reserve, nhưng credit attempt vẫn được ghi nhận.
- Full-source audit follow-up: migration 0045 removes recursive RLS between properties and organization_properties; bootstrap, public media capability lookup, demo seed/reset and backfill run under explicit system context. Google Maps short-link expansion now enforces exact HTTPS host allowlists, rejects deceptive/user-info hosts and non-Google redirects, and pins the request to validated public DNS addresses. Malformed encoded links no longer throw from coordinate parsing.
- AI reply hard-budget now reserves for up to five provider rounds used by tool execution; the max-round constant is shared with providerAgent loops. Translation and transcription continue to reserve one call. Regression checks were added for deceptive Maps URLs and five-round USD reservations.

**Giới hạn:** không thể bảo đảm exactly-once tuyệt đối với Meta/Zalo khi provider có thể nhận tin nhưng ACK bị mất. Trường hợp mơ hồ phải đối soát trước khi replay; client bên ngoài cũng phải gửi `Idempotency-Key` cố định cho retries. RLS cần PostgreSQL staging/production thật và kiểm tra privilege; PGlite local không chứng minh RLS. Chi phí USD là ước tính theo `AI_MODEL_PRICING_JSON` và reserve `AI_MAX_REQUEST_COST_USD`, không thay thế invoice đối soát.

## 2. Kiến trúc thực tế

**Hiện tại:** modular monolith + background worker. Domain modules có schema/module boundary trong cùng một tiến trình Fastify; worker là tiến trình deploy riêng dùng chung PostgreSQL. Đây chưa phải hệ microservices độc lập với database ownership riêng, broker và deployment từng domain.

**Lộ trình tách:** Channel ingress → AI worker → Notifications → Billing → Identity/Tenant → Inbox/Commerce; chỉ tách khi có contract, owner dữ liệu, telemetry, retry/idempotency, migration plan và rollback.

## 3. Kiểm tra đã thực hiện trong môi trường tạo bản

- 45 migration có tên trong migration registry của `backend/src/db.ts`.
- `scripts/check-saas-contract.mjs`: đạt, 22 operations tenant/platform được đối chiếu với route registration.
- `scripts/check-architecture.mjs`: đạt; kiểm tra migration registry, SaaS files, hai CLI vận hành và projection subscription entitlement trong session context.
- `Dockerfile`, `compose.yaml`, `.dockerignore` và `.env.docker.example` đã bổ sung; cấu hình Compose được parse YAML.
- `scripts/check-frontend-syntax.mjs`: đạt, 26 source files và bundle ChatOS ghép thực tế.
- RBAC agent/viewer, quota inbound chạm ngưỡng, entitlement hết hạn, invitation xác thực tài khoản cũ và worker retry/dead-letter đã có test hồi quy; chưa thể thực thi Vitest do thiếu package cục bộ.
- TypeScript `transpileModule`: 92 tệp backend source + test, 0 lỗi cú pháp/transpile. Có regression assertion yêu cầu tài khoản có subscription còn hiệu lực phải nhận `tenant.subscription_active=true`.
- Bộ test hiện có 24 tệp; đã bổ sung test hồi quy cho agent role, quota inbound và lease job hết hạn; runtime test chưa chạy được.
- `docs/openapi.yaml`, `render.yaml`, `compose.yaml`, `.github/workflows/ci-cd.yml`, `.github/dependabot.yml`: parse YAML thành công.
- `package.json`, `tsconfig.json`: parse JSON thành công; tổng cộng 8 JSON và 5 YAML được parse thành công. 31 tệp JavaScript backend/frontend/scripts qua `node --check`.
- YAML workflow đã được đối chiếu cú pháp và xác nhận `actions/checkout@v7`, `actions/setup-node@v7`; Render blueprint dùng `autoDeployTrigger: off` để deploy hook của CI kiểm soát thời điểm triển khai.
- Thêm test hồi quy cho tenant isolation, invitation re-grant và outbox dead-letter; kiểm tra TypeScript syntax cho các test này.

## 4. Kiểm tra chưa chạy được

Môi trường đóng gói không có dependencies cục bộ đầy đủ:

- `npm run typecheck` dừng vì không tìm thấy `@types/node` (`TS2688`).
- `npm test` dừng vì `vitest` chưa được cài.
- `npm run build:widget` dừng vì `vite` chưa được cài.
- `npm ci --offline` không thể cài dependency do cache thiếu `yargs-parser@18.1.3` (`ENOTCACHED`); registry không truy cập được trong phiên làm việc.
- Do đó chưa chạy migrations thật trên Supabase/PostgreSQL, chưa thực thi test PGlite/Vitest và chưa chạy `vite build` hoàn chỉnh. Docker Engine không có trong môi trường kiểm tra nên chưa build/run image hoặc Compose stack.
- Không có tài khoản/credentials provider thật để kiểm thử Meta, Instagram, Zalo hoặc luồng gửi email.
- Không có payment provider SaaS để kiểm thử thu phí recurring.
- Không có trình duyệt thực/production staging trong môi trường này để nghiệm thu visual hoặc tải.

Các kiểm tra cú pháp/tĩnh không thay thế typecheck hoặc runtime tests.

## 5. Bắt buộc trước khi bán thương mại

1. Cài dependencies và chạy toàn bộ `npm run ci` trên CI thật; sửa mọi type/test/build regression còn lại.
2. Deploy staging PostgreSQL riêng; chạy toàn bộ migration 0001–0045 và rehearsal backup/restore.
3. Chạy tenant-isolation tests trên hai organization với đầy đủ role và mọi endpoint F&B; thêm penetration test/BOLA/IDOR review.
4. Kết nối Meta/Zalo sandbox, kiểm chữ ký, retry, replay, duplicate webhook và gửi tin hai chiều.
5. Chọn SaaS billing provider; triển khai checkout, webhook signature, idempotency, reconciliation, refunds và invoice ledger.
6. Cấu hình transactional email cho invite, verification và billing notice; token mời hiện phải chia sẻ thủ công.
7. Bổ sung dashboard/alert cho jobs, outbox dead-letter, AI spend, DB pool, webhook failures và tenant quotas.
8. Hoàn thiện backup/PITR, retention/export/delete data, privacy policy, terms, DPA, incident response và đánh giá pháp lý.
9. Pilot với 3–5 nhà hàng, đo chi phí AI/kênh/hạ tầng và xác nhận bảng giá trước khi mở public onboarding.

**Kết luận:** source hiện có SaaS foundation và luồng workspace/platform/invitation có thể tiếp tục kiểm thử staging. Chưa thể coi là production-approved hoặc sẵn sàng thu tiền thật cho đến khi các kiểm tra runtime, provider integrations, billing và go-live checklist hoàn tất.
