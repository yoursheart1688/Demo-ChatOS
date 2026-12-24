# ChatOS SaaS — Full Source Audit

**Ngày:** 24/12/2026  
**Source audited:** `Orchestrated-Service-Tech-saas-platform` hardening archive, followed by this audit pass.  
**Kết luận:** Đã kiểm tra toàn bộ source tree, chạy các kiểm tra tĩnh khả dụng và sửa một số lỗi có bằng chứng. **Chưa đủ cơ sở để kết luận production-ready** vì thiếu PostgreSQL staging, provider sandbox và dependencies đầy đủ để chạy test/typecheck/build.

> **Follow-up reliability patch:** sau báo cáo này, source đã được cập nhật tới migration `0047_expire_legacy_media.sql`: webhook durable acceptance jobs, outbox consumer persist SSE idempotent, DB-backed rate limit, tenant widget origins, expiry/revocation cho media cũ và mới, Zalo App ID/timestamp normalization, và AI pricing unknown-state. Xem `docs/FIXES-2026-12-24.md` để biết kết quả mới nhất và các kiểm chứng còn thiếu.

## 1. Phạm vi

- 343 file dự án sau các thay đổi của lượt audit; không tính `node_modules`.
- 94 file TypeScript/TSX được transpile bằng TypeScript compiler toàn cục để kiểm tra cú pháp.
- 34 file JavaScript/MJS được chạy `node --check`.
- 24 file test Vitest.
- 45 migration SQL đã đăng ký trong `backend/src/db.ts`.
- 8 JSON và 5 YAML được parse.
- Rà soát sâu luồng tenant/RLS, bootstrap, auth/session, channel webhooks, AI usage/budget, outbound delivery, SSE, SSRF, worker/outbox, CI/deployment và cấu hình secrets.

## 2. Kết quả kiểm tra tự động

| Kiểm tra | Kết quả | Ghi chú |
|---|---|---|
| `scripts/check-architecture.mjs` | Đạt | 45 migration được đăng ký; static architecture assertions đạt |
| `scripts/check-saas-contract.mjs` | Đạt | 22 tenant/platform operations được mô tả trong API contract |
| `scripts/check-frontend-syntax.mjs` | Đạt | 26 source files và bundle ChatOS ghép thực tế |
| `node --check` | Đạt | 34 file JS/MJS |
| TypeScript `transpileModule` | Đạt cú pháp | 94 file, 0 syntax diagnostics; **không phải semantic typecheck** |
| JSON | Đạt | 8 file |
| YAML | Đạt | 5 file |
| Kiểm tra mẫu secret phổ biến | Không phát hiện | Không thấy private-key block hoặc chuỗi API key khớp các pattern đã quét; không thay thế secret scanner chuyên dụng |
| `npm run typecheck` | Chưa chạy được | Thiếu `@types/node`, TS2688 |
| `npm test -- --run` | Chưa chạy được | `vitest: not found` |
| `npm run build:widget` | Chưa chạy được | `vite: not found` |
| PostgreSQL migration/RLS integration | Chưa chạy | Không có PostgreSQL/psql/Docker trong môi trường audit |
| Meta/Zalo provider sandbox | Chưa chạy | Không có credentials/tài khoản OA/Page test |

Các static checks không chứng minh các route hoặc query chạy đúng ở runtime.

## 3. Lỗi đã phát hiện và sửa

### 3.1. RLS đệ quy và trusted system context

- Policy của `svc_tenant.organization_properties` có nhánh tra cứu `svc_shop.properties`, trong khi policy của `properties` lại tra cứu mapping. Điều này tạo vòng tham chiếu RLS.
- Thêm migration `0045_fix_recursive_tenant_rls.sql` để thay policy mapping bằng điều kiện system/platform-admin/organization scope; widget-key capability vẫn nằm ở policy của `properties`.
- Bổ sung trusted `system context` cho các luồng bootstrap property, seed/reset demo, backfill và lookup media token cần quyền hệ thống.
- Đăng ký migration 0045 trong migration registry và cập nhật static architecture checks.

### 3.2. SSRF khi mở link Google Maps

- Bộ lọc trước đó so khớp URL thô, có thể bị đánh lừa bởi user-info/host lookalike như `google.com@127.0.0.1`.
- Thêm kiểm tra URL bằng parser, HTTPS-only, exact hostname allowlist, chặn credentials/port bất thường và chỉ theo redirect tới Google Maps host.
- Thêm request helper DNS-resolve + IP validation + IP pinning để tránh DNS-rebinding giữa kiểm tra và kết nối.
- Chặn lỗi percent-encoding không hợp lệ làm route trả HTTP 500.

### 3.3. Dự trữ ngân sách AI thấp hơn số vòng model tối đa

- Một reply có thể gọi model nhiều vòng để xử lý tool calls. Reservation ban đầu chỉ theo một vòng không phản ánh worst case.
- Đồng bộ giới hạn vòng gọi của Anthropic/OpenAI/Gemini với `MAX_PROVIDER_ROUNDS_PER_REPLY = 5` và reserve tối đa năm lần `AI_MAX_REQUEST_COST_USD` cho một reply khi bật hard budget.
- Translation/transcription vẫn reserve theo một provider call.
- Bổ sung regression assertions cho reservation và giới hạn vòng gọi.

### 3.4. Phần hardening kế thừa từ bản trước

- Tenant-scoped RLS/runtime role, AI usage ledger, durable job lease/retry/dead-letter.
- Webhook inbound deduplication và outbound state machine `queued/sending/sent/failed/unknown`.
- Không tự retry khi provider outcome của outbound mơ hồ; cần reconciliation để không gửi trùng mù.
- Giới hạn `unknown` AI reservation cần đối soát sau thời gian chờ.

## 4. Rủi ro còn tồn tại — cần xử lý trước khi pilot/production

### P1 — Chưa thực thi RLS trên PostgreSQL thật

RLS migration 0044–0045 mới được rà tĩnh. PGlite không mô phỏng đầy đủ role, `FORCE ROW LEVEL SECURITY`, ownership, `SET ROLE` và quyền thực tế như PostgreSQL. Cần chạy cả fresh install và upgrade từ database đã ở 0044, kiểm tra role `chatos_app` không phải owner/superuser/BYPASSRLS, quyền `SET ROLE`, rồi chạy bộ test đọc/ghi chéo hai tenant bằng chính runtime credential. **Không đưa dữ liệu khách hàng thật vào trước bước này.**

### P1 — Chữ ký Zalo chưa được xác minh bằng payload OA thật

`backend/src/svc/channel/zalo.ts` còn TODO về cách canonicalize trường `data` khi tính `sha256(appId + data + timeStamp + OAsecretKey)`. Code hiện giả định raw request body chính là representation được ký. Unit test dựa trên cùng giả định không chứng minh tương thích với Zalo OA. Cần lấy webhook fixture nguyên bản từ OA sandbox, xác minh theo tài liệu/SDK chính thức trước khi bật production.

### P1 — SSE realtime chỉ là EventEmitter trong một process

`backend/src/shared/events.ts` giữ sự kiện trong EventEmitter cục bộ. API và worker chạy thành hai process/service riêng (`npm run worker`), do đó event do worker phát — ví dụ AI reply, outbound delivery, background translation/transcription — không tự tới SSE client đang kết nối API. Dữ liệu DB vẫn được lưu, nhưng UI có thể không cập nhật cho đến khi người dùng tải lại hoặc SSE reconnect. Cần PostgreSQL LISTEN/NOTIFY, Redis Pub/Sub hoặc realtime broker dùng chung, kèm test API/worker chạy ở hai process.

### P1 — Webhook còn xử lý đồng bộ phần lưu message/reaction trước ACK

Webhook route chờ `processInbound`/reaction handler xong mới trả response. Đã có durable inbound job cho AI processing nhưng chưa chuyển toàn bộ webhook receipt sang inbox table + ACK nhanh rồi worker xử lý mọi phần tiếp theo. Khi DB chậm hoặc webhook chứa nhiều event, provider có thể timeout và gửi lại. Cần kiểm thử duplicate/retry và cân nhắc enqueue raw verified event trong transaction rồi ACK ngay.

### P2 — Rate limiter là Map trong bộ nhớ

`backend/src/shared/security.ts` dùng `Map` riêng từng process. Khi deploy nhiều API replicas hoặc restart, bộ đếm không được chia sẻ và bị reset; hiệu quả chống brute-force/abuse giảm theo số replicas. Chuyển login, invitation, widget và public endpoint limits sang Redis/shared store hoặc gateway rate limit.

### P2 — Outbox domain event chưa có consumer nghiệp vụ

`writeOutboxEvent()` hiện không có call-site trong source và không thấy handler `onDomainEvent()` thực tế đăng ký ngoài test. Worker có bộ khung claim/dispatch/retry/DLQ, nhưng không nên xem đây là event bus đang phục vụ domain workflows. Inbound/outbound hiện dùng durable jobs trực tiếp; khi thêm domain outbox producer phải thêm consumer idempotent, schema versioning và contract tests trước.

### P2 — Widget origin chưa được quản lý theo tenant

Migration legacy có `properties.allowed_origins`, nhưng CORS ở `backend/src/server.ts` hiện dựa vào danh sách global `ALLOWED_ORIGIN`. Điều này không đủ cho SaaS mà mỗi tenant nhúng widget trên domain riêng. Cần xác minh public key ↔ tenant ↔ Origin ở backend, quản lý origin đã xác minh theo tenant và kiểm thử preflight/credential; không dùng wildcard để giải quyết.

### P2 — Media URL là bearer capability không có expiry riêng

`/media/:token` dùng token ngẫu nhiên mạnh và truy vấn trong system context. Đây là capability URL; nếu bị lộ qua log/chat/referrer thì có thể truy cập cho đến khi media bị xóa. Cân nhắc signed URL thời hạn ngắn, revoke/expiry và chính sách cache phù hợp trước khi dùng cho dữ liệu nhạy cảm.

### P2 — AI cost ledger vẫn là ước tính phụ thuộc pricing config

`AI_MODEL_PRICING_JSON` là cấu hình optional. Nếu thiếu hoặc không khớp model name, ledger giữ lại khoản reserve thay vì có cost thực tế. Reservation 5 vòng giúp kiểm soát worst-case ở mức ứng dụng nhưng không phải cam kết tuyệt đối về hóa đơn provider; cần điền bảng giá hiện hành, theo dõi usage dashboard của provider và đối soát hóa đơn. Một provider call có thể có retry nội bộ như Gemini fallback.

### P2 — Billing SaaS chưa có payment lifecycle đầy đủ

Source có plans/subscriptions/usage/invoices foundation nhưng chưa có checkout/recurring payment, webhook thanh toán SaaS có signature verify, reconciliation, refund và invoice-payment state machine. Thanh toán QR đơn F&B không thay thế SaaS subscription billing.

## 5. Các lưu ý triển khai

1. Tách credential migration khỏi runtime credential; runtime không nên kết nối bằng role sở hữu bảng hoặc superuser. Migration 0044 cần quyền quản trị đủ để tạo/grant role.
2. Chạy staging PostgreSQL tương đương production, apply migration 0001–0045 trên DB sạch và DB upgrade từ 0044.
3. Test tenant A/B trên API, SQL trực tiếp qua runtime role, media, SSE, queue, AI retrieval và mọi branch/role.
4. Test webhook fixture thật, chữ ký, duplicate delivery, timeout/retry, provider outage, worker crash/restart và DLQ replay.
5. Chạy `npm ci` từ lockfile trong CI sạch; sau đó bắt buộc `npm run typecheck`, `npm test`, `npm run build:widget`, `npm run ci` và Docker build.
6. Bật shared rate limit và cross-process realtime trước khi scale API/worker thành nhiều instance.
7. Cấu hình `AI_MODEL_PRICING_JSON` theo giá/model đang sử dụng; thử quota hard limit, failed/unknown provider result, multi-tool reply và reconciliation.
8. Dùng production secrets manager; `.env.example` chỉ là mẫu. Không đưa `.env`, `.data`, database dump hoặc log có PII vào artifact.

## 6. Kết luận audit

Source hiện có nền tảng multi-tenant, RBAC, quota AI, PostgreSQL-backed jobs và outbound reconciliation tốt hơn bản ban đầu. Trong lượt audit này đã sửa lỗi RLS đệ quy/bootstrap context, SSRF Maps và under-reservation AI. Tuy nhiên **chưa xác minh được RLS ở PostgreSQL runtime, chữ ký Zalo OA, cross-process SSE và rate limiting phân tán**. Đây là các rủi ro còn lại phải giải quyết/kiểm thử trước khi đưa ChatOS SaaS vào pilot với dữ liệu và khách hàng thật.
