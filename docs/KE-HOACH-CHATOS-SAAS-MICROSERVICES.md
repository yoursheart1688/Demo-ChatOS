# Kế hoạch sản phẩm ChatOS SaaS & kiến trúc Microservices

**Phiên bản:** 1.0  
**Ngày:** 24/12/2026  
**Phạm vi:** Kế hoạch sản phẩm, kiến trúc backend, bảo mật, vận hành và thương mại hóa. Chưa thay đổi mã nguồn ứng dụng.

---

## 1. Tầm nhìn và mục tiêu

Xây dựng ChatOS thành nền tảng SaaS B2B cho nhà hàng, quán cà phê, chuỗi F&B và đơn vị kinh doanh dịch vụ ăn uống tại Việt Nam.

**Định vị:** một nền tảng hợp nhất hội thoại đa kênh, AI chăm sóc khách, quản lý đơn/đặt bàn và vận hành nhiều chi nhánh.

Sản phẩm phải có khả năng:

- Phục vụ nhiều doanh nghiệp (tenant) trên cùng nền tảng nhưng cách ly dữ liệu tuyệt đối.
- Mỗi doanh nghiệp có nhiều chi nhánh, nhân viên, tài khoản kênh và chính sách AI riêng.
- Bán theo gói tháng/năm, đo được mức sử dụng và tự động áp dụng hạn mức.
- Chịu được webhook trùng, nhà cung cấp bên ngoài gián đoạn, worker chết và deploy lỗi.
- Theo dõi được hoạt động, chi phí AI, doanh thu SaaS, lỗi và lịch sử thao tác.
- Có thể tách từng domain thành microservice thực sự khi có nhu cầu tải, đội ngũ hoặc yêu cầu triển khai độc lập.

**Nguyên tắc đã giữ từ các yêu cầu trước:** giao diện nhân viên đăng nhập bằng username + password; không có trang đăng ký công khai. Tài khoản được tạo bởi quản trị nền tảng hoặc qua lời mời từ chủ doanh nghiệp.

## 2. Hiện trạng đã xác minh từ mã nguồn

Dự án đang có một nền móng tốt:

- Node.js 22+, TypeScript, Fastify 5.
- PostgreSQL/Supabase trong môi trường triển khai; PGlite cho local/test.
- 10 domain module: auth, shop, order, payment, shipping, booking, inbox, customer, channel, ai.
- Có schema `svc_*`, cổng `index.ts` và test ranh giới module.
- Có tích hợp AI provider, Messenger/Instagram/Zalo/web widget, VietQR, menu, order, booking.
- Có OpenAPI, migrations, GitHub Actions và tài liệu vận hành.

Tuy nhiên, cần gọi đúng tên kiến trúc: đây hiện là **modular monolith có ranh giới domain**, chưa phải 10 microservice độc lập. Các module vẫn được đăng ký vào cùng Fastify process và dùng một PostgreSQL.

### Các khoảng trống phải giải quyết trước khi bán nhiều khách hàng

1. `backend/src/server.ts` lấy một `property` mặc định theo slug `hostia-demo-homestay`, rồi truyền object này vào các route. Đây chưa phải cơ chế chọn tenant/location theo người dùng đang đăng nhập.
2. `svc_auth.staff_users` và `staff_sessions` hiện chưa có quan hệ membership/role rõ ràng tới doanh nghiệp và chi nhánh. Các tài khoản đăng nhập chưa có quyền khác nhau theo owner/manager/agent.
3. Hook xác thực hiện chuyển session hợp lệ thành `STAFF_TOKEN` chung cho các route inbox cũ. Điều này đủ cho ứng dụng đơn tenant hiện tại nhưng không đủ làm ranh giới quyền cho SaaS nhiều tenant.
4. `property_members` trong migration ban đầu dùng `auth.users` của Supabase, trong khi tài khoản nhân viên mới là bảng `staff_users` tự quản lý. Cần thiết kế lại quan hệ này, không thể mặc định hai hệ tài khoản đã liên thông.
5. `shared/events.ts` dùng `EventEmitter` trong bộ nhớ tiến trình. Khi chạy nhiều instance, instance khác không nhận sự kiện; không thể dùng nó làm event bus phân tán.
6. Rate limiter hiện có trạng thái trong bộ nhớ tiến trình. Khi scale nhiều instance, hạn mức không còn nhất quán.
7. Media/ảnh/tệp đang được lưu qua lớp file-store và có phần dữ liệu nằm trong PostgreSQL. Cần chuyển sang object storage riêng cho sản phẩm thương mại.
8. `payment` hiện là thanh toán đơn F&B/VietQR, chưa phải hệ thống thu phí thuê bao ChatOS. Hai domain phải tách riêng.
9. Chưa có subscription, entitlements, usage metering, onboarding doanh nghiệp, platform admin và audit log đầy đủ.

**Kết luận:** chưa nên tách server ngay. Làm multi-tenancy, authorization và reliability trước; sau đó tách các service có lý do vận hành thực tế.

## 3. Kiến trúc mục tiêu

### 3.1. Kiến trúc đích

```mermaid
flowchart TB
  C1[Staff Web App]
  C2[Customer Web Widget]
  C3[Meta / Instagram / Zalo]
  C4[Platform Admin]

  EDGE[CDN / WAF / TLS]
  GW[API Gateway / BFF]

  ID[Identity & Tenant]
  IN[Inbox & Conversation]
  CH[Channel Connectors]
  AI[AI Orchestrator]
  COM[Commerce: Menu / Order / Booking / Shipping]
  BILL[SaaS Billing & Usage]
  MEDIA[Media Service]
  NOTI[Notification Worker]

  BUS[Durable Event Bus / Job Queue]
  DB[(PostgreSQL - service-owned data)]
  REDIS[(Redis - cache / distributed limits)]
  OBJ[(Private Object Storage)]
  OBS[Logs / Metrics / Traces / Alerts]

  C1 --> EDGE
  C2 --> EDGE
  C3 --> EDGE
  C4 --> EDGE
  EDGE --> GW
  GW --> ID
  GW --> IN
  GW --> COM
  GW --> BILL
  GW --> MEDIA
  CH --> BUS
  IN --> BUS
  BUS --> AI
  BUS --> NOTI
  BUS --> COM
  ID --> DB
  IN --> DB
  CH --> DB
  AI --> DB
  COM --> DB
  BILL --> DB
  MEDIA --> OBJ
  GW --> REDIS
  ID --> OBS
  IN --> OBS
  CH --> OBS
  AI --> OBS
  COM --> OBS
  BILL --> OBS
```

### 3.2. Triển khai theo hai nấc

**Nấc A — Microservice-ready (bắt buộc cho pilot):**

- Giữ một repository và có thể giữ một app deployment ban đầu.
- Mỗi domain có interface/cổng riêng, schema riêng, migration riêng, API contract riêng.
- Không truy vấn trực tiếp bảng của domain khác.
- Giao tiếp nội bộ qua interface; các tác vụ bất đồng bộ đi qua outbox/queue.
- Mỗi request đều có `tenant_id`, actor, request ID và authorization context.
- Không tạo thêm service chỉ để có nhiều thư mục hoặc nhiều tên gọi.

**Nấc B — Microservices độc lập (khi đủ điều kiện):**

- Mỗi service có process, deployment, health/readiness, scaling, secrets và database ownership riêng.
- Không có foreign key xuyên database; dùng ID và domain events.
- Giao tiếp đồng bộ qua HTTP/gRPC với timeout/circuit breaker; giao tiếp bất đồng bộ qua message broker.
- Có retry, idempotency, dead-letter queue và tracing xuyên service.

### 3.3. Các service đích

| Service | Trách nhiệm | Ưu tiên tách |
|---|---|---:|
| Identity & Tenant | Login, session, organization, location, membership, RBAC | Cao |
| API Gateway / BFF | Routing, auth context, rate limit, response composition | Cao |
| Inbox | Conversation, message, assignment, handoff, SSE/realtime | Cao |
| Channel Connectors | Meta, Instagram, Zalo, webhooks, send/receive | Rất cao |
| AI Orchestrator | LLM routing, prompt, RAG, tool calls, AI usage, human handoff | Rất cao |
| Commerce | Shop/menu, order, booking, shipping và nghiệp vụ F&B | Trung bình |
| SaaS Billing & Usage | Plans, subscriptions, invoices, quotas, usage metering | Cao |
| Media | Upload, scan, private storage, signed URL, retention | Trung bình |
| Notification/Worker | Retry, reminders, outbound jobs, scheduled jobs | Cao |
| Platform Admin | Quản trị khách hàng, support, plan override, system status | Trung bình |

Không cần biến 10 module hiện tại thành 10 server ngay. Nhóm service trên là ranh giới triển khai mục tiêu; `payment` hiện tại của đơn hàng thuộc Commerce, còn `SaaS Billing` là domain độc lập.

## 4. Multi-tenancy — ưu tiên số 1

### 4.1. Domain model đề xuất

```text
platform_admins
organizations (tenant)
locations (chi nhánh; kế thừa property hiện tại nếu phù hợp)
users (tài khoản đăng nhập)
organization_memberships (user ↔ tenant + role)
location_memberships (user ↔ location, nếu cần giới hạn chi nhánh)
sessions
invitations
roles / permissions
```

Mỗi nghiệp vụ có ít nhất một `tenant_id`; dữ liệu vận hành theo chi nhánh có thêm `location_id` hoặc giữ `property_id` như khóa chi nhánh trong giai đoạn chuyển tiếp.

### 4.2. Quy tắc cách ly bắt buộc

- `tenant_id` phải được lấy từ session/membership đã xác thực, không tin tenant ID do browser gửi lên.
- Không có query business-data nào chạy nếu thiếu tenant context.
- Mọi query đọc/ghi phải lọc tenant; mọi unique constraint nghiệp vụ phải tính cả tenant/location thích hợp.
- Dùng composite foreign key khi hai bản ghi cùng tenant để ngăn liên kết chéo tenant.
- Dùng PostgreSQL Row-Level Security làm lớp bảo vệ thứ hai; app DB role không được bypass RLS trong hoạt động thông thường.
- Nếu dùng connection pool, tenant context phải được đặt trong transaction (`SET LOCAL`) và không rò sang request tiếp theo.
- Job, webhook, SSE, media token và background worker cũng phải mang tenant context.
- Có bộ test âm: tenant A không đọc, sửa, xóa, tải file, subscribe event hay gọi webhook của tenant B được.

### 4.3. Roles ban đầu

| Role | Phạm vi |
|---|---|
| Platform Super Admin | Toàn nền tảng, hỗ trợ và quản lý tenant |
| Organization Owner | Toàn bộ tenant, billing và mời nhân viên |
| Organization Admin | Cấu hình, nhân viên, kênh và dữ liệu tenant |
| Branch Manager | Quản lý các chi nhánh được cấp quyền |
| Agent / Staff | Hộp thư và tác vụ được phân công |
| Analyst / Read-only | Chỉ xem báo cáo được cấp |

Mọi endpoint phải kiểm tra permission ở backend. Ẩn nút trên frontend không được xem là phân quyền.

## 5. Identity, login và quản lý tài khoản

- Giữ trang login username + password; không có public sign-up.
- Tài khoản đầu tiên của doanh nghiệp được tạo bởi platform admin hoặc sales/onboarding; chủ doanh nghiệp mời nhân viên sau khi đăng nhập.
- Session nên chuyển sang cookie `HttpOnly`, `Secure`, `SameSite` phù hợp; có CSRF protection cho thao tác thay đổi dữ liệu. Tránh giữ bearer token dài hạn ở vùng JavaScript đọc được.
- Có revoke session theo thiết bị, logout mọi thiết bị, rotate session và chính sách hết hạn.
- Thêm MFA (TOTP/passkey) cho owner và platform admin.
- Password hashing dùng cấu hình đạt khuyến nghị OWASP; bảo vệ reset password bằng token một lần, hết hạn ngắn và không tiết lộ tài khoản có tồn tại hay không.
- Audit các hành động login fail/success, đổi mật khẩu, mời nhân viên, đổi role, đổi cấu hình kênh.
- `STAFF_TOKEN` chỉ tồn tại như credential nội bộ giữa hệ thống trong giai đoạn chuyển đổi; không dùng làm định danh/role của nhân viên và không gửi xuống browser.

## 6. Backend reliability và giao tiếp service

### 6.1. Event-driven workflows

Ví dụ inbound message:

1. Webhook nhận request, kiểm chữ ký và xác định channel account → tenant/location.
2. Ghi sự kiện inbound và idempotency key.
3. Trả ACK sớm cho Meta/Zalo.
4. Worker xử lý message, lưu hội thoại, gọi AI khi được phép.
5. Nếu cần nhân viên, phát sự kiện handoff.
6. Outbound worker gửi câu trả lời; cập nhật delivery status.
7. Retry có exponential backoff + jitter; lỗi cuối chuyển DLQ và có màn hình replay.

### 6.2. Bắt buộc có

- Transactional outbox: ghi thay đổi nghiệp vụ và event trong cùng transaction.
- Inbox/deduplication: xử lý webhook hoặc event trùng một cách idempotent.
- Idempotency key cho gửi tin, tạo order, tạo payment, tạo booking và webhook billing.
- Timeout cho mọi HTTP/LLM/provider call.
- Retry chỉ cho lỗi tạm thời; không retry mù các lỗi 4xx nghiệp vụ.
- Circuit breaker/bulkhead cho provider ngoài.
- DLQ, replay tool và dashboard job.
- Distributed rate limiter thay cho Map trong bộ nhớ khi chạy nhiều instance.
- Outbox/queue phải giữ được dữ liệu khi app restart hoặc deploy.

Giai đoạn đầu có thể dùng PostgreSQL outbox + một job runner/Redis queue. Khi tách service thực sự, chọn broker bền vững như NATS JetStream hoặc RabbitMQ sau một spike kỹ thuật; chỉ chọn một broker chính, không triển khai cả hai nếu không có nhu cầu.

## 7. Data platform và file storage

- PostgreSQL managed ở region phù hợp với khách hàng và yêu cầu pháp lý; schema/service ownership rõ ràng.
- Migrations có version, lock, backup trước migration rủi ro, kiểm tra backward compatibility và quy trình rollback.
- Dùng expand → backfill → switch reads/writes → contract; không đổi lớn schema và code trong cùng một bước khó rollback.
- Index theo tenant/location và pattern truy vấn thực tế; có query plan review cho inbox và reporting.
- Ảnh, audio, PDF và tài liệu chuyển sang private object storage (S3-compatible/R2/Supabase Storage); DB chỉ lưu metadata + object key.
- File được kiểm MIME/extension/size, chống path traversal, có signed URL thời hạn ngắn, retention và deletion lifecycle.
- Backup database tự động, PITR khi gói hỗ trợ; backup object storage và kiểm thử restore định kỳ.
- Đặt mục tiêu RPO/RTO bằng văn bản trước khi chọn gói hạ tầng; không quảng cáo SLA khi chưa có monitoring và năng lực hỗ trợ tương ứng.

## 8. AI platform — chất lượng và kiểm soát chi phí

- Mỗi tenant có knowledge base, prompt, tone, menu, chính sách và cấu hình riêng.
- Retrieval/vector search bắt buộc lọc theo tenant/location; test chéo tenant.
- Không dùng hội thoại của khách hàng A để trả lời hoặc huấn luyện cho khách hàng B nếu không có căn cứ và đồng ý phù hợp.
- Có provider adapter cho Gemini/OpenAI/Anthropic; model routing và fallback cấu hình được.
- Timeout, token limits, per-tenant budgets, per-conversation rate limits và circuit breaker.
- Ghi usage theo tenant: model, input/output tokens, latency, success/fail, cost estimate; che/redact dữ liệu nhạy cảm trong log.
- AI tool calls có quyền hạn tối thiểu; hành động có hệ quả tài chính (chốt đơn, xác nhận thanh toán, hủy booking) phải theo quy tắc xác nhận rõ ràng.
- Có human handoff, câu trả lời dự phòng và màn hình review câu trả lời AI.
- Phát hành prompt theo version; có regression dataset và đánh giá chất lượng trước khi đưa prompt/model mới lên production.
- Cho phép BYOK (khách tự nhập API key) ở gói phù hợp; mã hóa secret bằng KMS/envelope encryption, không lưu plain text.

## 9. Kết nối kênh và tích hợp bên ngoài

### Channel lifecycle

- Mỗi channel account thuộc một tenant và location.
- Lưu token/secret đã mã hóa; có trạng thái kết nối, thời điểm hết hạn, reconnect flow và health indicator.
- Quản lý webhook verify/signature, subscription, provider API version và quyền truy cập.
- Có sandbox/test mode; webhook fixtures; kiểm tra chữ ký và replay attack.
- Không giả định tất cả kênh có cùng khả năng sửa/thu hồi tin nhắn; capability matrix theo provider.
- Có idempotency theo provider event/message ID; bảo toàn thứ tự cần thiết.
- Lưu consent, nguồn dữ liệu và sự kiện khách yêu cầu xóa/ẩn theo chính sách.

Điều kiện thương mại: hoàn tất yêu cầu app review, quyền và chính sách của Meta/Zalo cùng hướng dẫn kết nối cho khách hàng; không coi API key developer của đội dự án là tích hợp đã sẵn sàng bán đại trà.

## 10. SaaS Billing và monetization

Tách thành service/bounded context riêng; không dùng bảng `orders` hoặc `payment` cho thu phí thuê bao.

### Data model

```text
plans
plan_features / entitlements
subscriptions
subscription_items
invoices
billing_payment_attempts
billing_webhook_events
usage_events
usage_daily_rollups
coupons / trials (nếu cần)
```

### Gói sản phẩm đề xuất để thử nghiệm

| Gói | Khách hàng | Giới hạn để xác định khi pilot |
|---|---|---|
| Starter | Quán nhỏ | 1 chi nhánh, số nhân viên/kênh/hội thoại/AI credits giới hạn |
| Growth | Nhà hàng đang phát triển | Nhiều nhân viên, nhiều kênh, AI và báo cáo nâng cao |
| Business | Chuỗi F&B | Nhiều chi nhánh, phân quyền nâng cao, export, API và hỗ trợ ưu tiên |
| Enterprise | Khách hàng lớn | SLA theo hợp đồng, cấu hình riêng, SSO/retention/integration riêng |

Chưa chốt giá cho đến khi phỏng vấn khách hàng và tính cost-to-serve. Các đơn vị đo nên thử nghiệm: số chi nhánh, số nhân viên, channel accounts, số cuộc hội thoại, AI credits/tokens và storage.

### Quy tắc billing

- Có trial, active, past_due, grace_period, suspended, canceled.
- Webhook thanh toán có verify signature, event deduplication và reconciliation.
- Không khóa/xóa dữ liệu khách ngay khi thanh toán trễ; có grace period, cảnh báo và chế độ read-only theo hợp đồng.
- Có trang hóa đơn, lịch sử thanh toán, thay đổi gói, hủy/gia hạn và tải dữ liệu.
- Thanh toán đơn ăn/uống của nhà hàng với khách cuối và thanh toán phí SaaS với ChatOS phải khác bảng, khác webhook secret, khác báo cáo và khác quyền truy cập.

## 11. Platform Admin và trải nghiệm người dùng

### Các giao diện

1. **Marketing website:** giới thiệu sản phẩm, bảng giá, tính năng, tài liệu, chính sách, liên hệ/demo.
2. **Staff application:** login username/password, inbox, AI, menu/order/booking và analytics.
3. **Tenant settings:** doanh nghiệp, chi nhánh, nhân viên, phân quyền, kết nối kênh, knowledge base, AI budgets, subscription.
4. **Platform admin:** tenant list, trạng thái thanh toán, usage, health, impersonation có kiểm soát/audit, support tickets, feature flags và incidents.

### Sitemap/SEO

- Sitemap chỉ dành cho website marketing và tài liệu công khai.
- Dashboard, login, API, tenant data và các trang riêng tư phải `noindex`/được bảo vệ; không dùng sitemap để liệt kê màn hình nội bộ.
- Có sitemap index nếu nội dung marketing/help lớn; canonical URL, robots và structured data phù hợp.

## 12. Security, privacy và compliance

### Kỹ thuật

- Lập threat model cho tenant isolation, account takeover, webhook spoofing, SSRF, file upload, prompt injection, secret leakage và abuse.
- Dùng OWASP ASVS 5.0 làm checklist verification; lấy Level 2 làm baseline mục tiêu cho ứng dụng xử lý dữ liệu doanh nghiệp, điều chỉnh theo risk assessment.
- Kiểm tra dependency, secret scanning, SAST, container scanning và SBOM trong CI.
- TLS, secrets manager, encryption at rest, mã hóa channel tokens/API keys và log redaction.
- Audit log append-only cho hành động nhạy cảm.
- Penetration test độc lập trước khi đưa khách hàng có dữ liệu thật lên diện rộng.

### Việt Nam

Cần tư vấn pháp lý trước launch để xác định vai trò của ChatOS và từng khách hàng (bên kiểm soát/xử lý dữ liệu), mục đích xử lý, thông báo/đồng ý, lưu trữ, xóa, quyền của chủ thể dữ liệu, chia sẻ với Meta/Zalo/LLM provider, chuyển dữ liệu xuyên biên giới và hợp đồng xử lý dữ liệu.

Các văn bản cần đưa vào legal checklist:

- Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15, hiệu lực 01/01/2026.
- Nghị định 356/2025/NĐ-CP hướng dẫn Luật Bảo vệ dữ liệu cá nhân, hiệu lực 01/01/2026.
- Luật Trí tuệ nhân tạo số 134/2025/QH15, hiệu lực 01/03/2026.
- Luật Thương mại điện tử số 122/2025/QH15, hiệu lực 01/07/2026; cần đánh giá phạm vi áp dụng dựa trên cách ChatOS cung cấp widget/đặt hàng/kết nối người mua và nhà bán.

Không kết luận chỉ dựa trên tên gọi SaaS. Phạm vi nghĩa vụ cụ thể phải được luật sư/đơn vị compliance rà theo cách xử lý dữ liệu và mô hình kinh doanh thực tế.

## 13. CI/CD, infrastructure và observability

### Environments

- `local`: PGlite/test fixtures và mock provider.
- `staging`: gần giống production, dùng test tenant/channel credentials.
- `production`: database, object storage, queue và secrets riêng; không dùng demo seed hoặc dev reset.

### Pipeline

1. Format/lint/typecheck.
2. Unit + integration tests.
3. Tenant isolation and authorization tests.
4. OpenAPI contract validation + generated client drift check.
5. Dependency/security scanning + secret scan.
6. Build frontend/widget/backend Docker image.
7. Migration compatibility check.
8. Deploy staging → smoke tests → manual/automated approval → production.
9. Post-deploy health checks; rollback strategy and migration compatibility.

### Observability

- Structured logs với `request_id`, `trace_id`, `tenant_id` (không ghi PII nhạy cảm), `service`, `version`.
- OpenTelemetry traces qua gateway → service → queue → LLM/provider.
- Metrics: request rate/error/latency, queue depth/age, webhook lag, AI token/cost, DB pool, storage, billing errors.
- Alert theo symptom: login failures, webhook backlog, provider outage, DB saturation, error budget.
- Status page và incident runbook; không chỉ có một endpoint `/health`.

### Hạ tầng tối thiểu trước pilot

- Managed PostgreSQL có backup/PITR phù hợp.
- App runtime trả phí hoặc container platform ổn định; không dùng Render Free làm production.
- Redis/queue khi bắt đầu xử lý job phân tán.
- Private object storage.
- Domain, TLS, DNS, CDN/WAF.
- Error monitoring, logs, metrics và alerts.
- Secrets manager và tách credentials theo environment.

## 14. Roadmap triển khai

Thời lượng dưới đây là timebox kế hoạch để ước lượng phạm vi, không phải cam kết tiến độ. Chỉ chuyển phase khi tiêu chí nghiệm thu đạt.

### Phase 0 — Product discovery & architecture (1–2 tuần)

**Deliverables:**
- Product Requirement Document (PRD) cho nhóm khách hàng đầu tiên.
- User flows: platform admin, owner, manager, staff, customer.
- Domain model và ERD multi-tenant.
- Architecture Decision Records (ADR) cho database, queue, storage, auth, deployment.
- Threat model và data inventory.
- Kế hoạch chuyển dữ liệu từ 1 property hiện tại sang 1 tenant + 1 location.

**Gate:** xác định ICP, MVP scope, channel integrations và cách thu tiền.

### Phase 1 — SaaS foundation & tenant isolation (2–4 tuần)

**Deliverables:**
- Tenant, location, user, memberships, roles, sessions, invitations.
- Username/password login giữ nguyên UI; account provisioning không có public sign-up.
- Tenant context middleware và permission policy.
- Tenant-scoped DB queries, RLS và audit log.
- Migration/backfill dữ liệu hiện tại.
- Tests chứng minh tenant A không truy cập tenant B.

**Gate:** 0 test cross-tenant leak; không route nghiệp vụ nào dùng `property` global mặc định để xác định tenant người dùng.

### Phase 2 — Backend reliability (2–3 tuần)

**Deliverables:**
- Outbox + worker + idempotency + retry/DLQ.
- Webhook ACK nhanh và xử lý nền.
- Distributed rate limits.
- Cross-instance realtime (Redis/NATS), không dùng riêng EventEmitter trong process.
- Object storage và signed media URLs.
- Timeout/circuit breaker cho AI/channel providers.

**Gate:** test webhook trùng, worker restart, queue retry và multi-instance realtime.

### Phase 3 — SaaS control plane & billing (2–3 tuần)

**Deliverables:**
- Platform admin tạo tenant và mời owner.
- Tenant settings, staff management, role management.
- Plans, entitlements, subscriptions, invoices, usage metering.
- Billing webhook verify/dedup/reconcile.
- Usage enforcement và grace period.

**Gate:** có thể onboarding tenant, thay gói, thu tiền thử nghiệm và xem được usage/cost.

### Phase 4 — Pilot F&B (2–4 tuần)

**Deliverables:**
- Onboarding 3–5 doanh nghiệp thiết kế pilot.
- Kết nối kênh theo quy trình chính thức.
- AI knowledge base theo tenant, human handoff và safe actions.
- Runbooks cho support, reconnect kênh, webhook replay và dữ liệu.
- E2E test và load test cơ bản.

**Gate:** khách hàng hoàn thành onboarding không cần sửa DB thủ công; không lẫn dữ liệu; support xử lý được sự cố thường gặp.

### Phase 5 — Extract true microservices & scale (sau pilot)

Thứ tự xem xét:

1. Channel webhooks/connectors — traffic và retry độc lập.
2. AI workers — giới hạn concurrency, model cost, timeout và scaling độc lập.
3. Notifications/background jobs — lịch chạy và retry riêng.
4. Identity/Tenant — ranh giới bảo mật quan trọng, có thể tách khi auth/session ổn định.
5. Inbox/Commerce — chỉ tách khi tải, ownership team hoặc release cadence cần thiết.
6. SaaS Billing — tách riêng khi cần payment workflows/reporting/compliance độc lập.

Mỗi lần tách phải có benchmark, ADR, contract test, migration plan, rollback và dashboard trước khi chuyển traffic.

## 15. Tiêu chí nghiệm thu sản phẩm thương mại

### Bảo mật và dữ liệu

- Tenant A không thể đọc/sửa/xóa dữ liệu tenant B ở API, SQL, media, SSE, queue, logs và AI retrieval.
- Owner không thể tự cấp quyền platform admin.
- Mọi thao tác nhạy cảm đều có audit trail.
- Có quy trình export/delete tenant và retention policy.
- Secrets không xuất hiện trong response/log/source control.

### Độ tin cậy

- Webhook/event xử lý idempotent.
- Provider outage không làm mất webhook; có retry + DLQ + replay.
- Có backup và đã diễn tập restore.
- Có health/readiness, metrics, alert và incident runbook.
- Có staging/prod isolation và rollback được.

### Thương mại

- Platform admin có thể tạo tenant và gán plan.
- Tenant owner có thể mời nhân viên và kết nối kênh.
- Usage hiển thị rõ và enforcement theo plan.
- Có billing lifecycle, invoice/payment history và xử lý quá hạn.
- Có terms of service, privacy notice, DPA, SLA/support policy và quy trình hoàn/hủy theo chính sách.

### Trải nghiệm

- Login không có đăng ký công khai.
- Onboarding rõ ràng, có checklist trạng thái kết nối kênh.
- Responsive, accessibility cơ bản, empty/loading/error states đầy đủ.
- Tài liệu hướng dẫn cho owner và agent.

## 16. Chỉ số cần đo

- Time-to-first-value: từ tạo tenant đến nhận tin nhắn đầu tiên.
- Channel connection success rate.
- Webhook processing latency và retry rate.
- AI containment / handoff rate, AI response latency, thumbs up/down.
- Conversations per tenant, monthly active locations/users.
- AI cost per tenant và gross margin per plan.
- Trial-to-paid conversion, churn, expansion revenue.
- Support ticket volume và time-to-resolution.

Chưa đặt cam kết uptime, giá bán hay SLA trước khi có dữ liệu pilot và chi phí vận hành thật.

## 17. Những thứ cần chuẩn bị

### Quyết định từ chủ dự án

- Chọn ICP đầu tiên: quán đơn lẻ, nhà hàng nhiều chi nhánh hay chuỗi.
- Chọn kênh bắt buộc có ở MVP: Messenger, Instagram, Zalo, website.
- Chọn phạm vi MVP: inbox + AI + order hay phải có booking/shipping ngay.
- Quyết định có cho khách tự đăng ký không: kế hoạch này mặc định **không có public sign-up**, onboarding do platform admin/sales thực hiện.
- Chọn gói/metric thử nghiệm và chính sách dùng AI.
- Xác nhận dữ liệu demo hiện tại được chuyển thành tenant pilot hay phải làm sạch hoàn toàn.

### Tài khoản/hạ tầng

- GitHub organization/repository và branch protection.
- Domain chính, ví dụ `chatos.vn` (chỉ là gợi ý, cần kiểm tra khả dụng trước khi mua).
- Domain app/admin tách khỏi marketing site nếu cần.
- Managed Postgres, object storage, queue/cache, hosting trả phí.
- Secrets manager, monitoring/error tracking.
- Meta Developer App, quyền Instagram/Messenger, Zalo OA developer access và tài khoản thanh toán doanh nghiệp.
- Tài khoản email gửi lời mời, hóa đơn và cảnh báo.

### Nhân sự tối thiểu

- Product owner/domain expert F&B.
- Backend engineer chịu trách nhiệm tenant/auth/data/events.
- Frontend engineer cho console/onboarding/admin.
- QA automation cho tenant isolation, integration và E2E.
- DevOps/Security (có thể part-time ở giai đoạn đầu).
- Tư vấn pháp lý/kế toán để rà hợp đồng, dữ liệu cá nhân, thuế và hóa đơn.

## 18. Quyết định kiến trúc đề xuất

1. **Không viết lại toàn bộ dự án.** Giữ Fastify/TypeScript và 10 domain module hiện có; refactor bằng adapter, interface và migration có kiểm soát.
2. **Không tách 10 service ngay.** Hoàn thiện modular boundaries và tenant isolation; sau đó tách Channel, AI workers và Notifications trước vì có lý do tải/retry rõ.
3. **Không dùng một `STAFF_TOKEN` chung làm authorization.** Mọi request phải gắn user + tenant + permission; service-to-service có machine identity riêng.
4. **Tách SaaS Billing khỏi F&B Order Payment.** Khác mục đích, quyền, webhook và báo cáo.
5. **Không dùng hosting/database free cho dữ liệu khách hàng thật.** Chỉ dùng staging/preview; production cần backup, monitoring và plan hỗ trợ phù hợp.
6. **Không launch rộng khi chưa có tenant-isolation tests và quy trình restore.** Đây là hai điều kiện go/no-go.

---

## Nguồn kỹ thuật và pháp lý để tham chiếu

- [OWASP ASVS 5.0.0](https://asvs.owasp.org/) — baseline kiểm thử bảo mật ứng dụng.
- [OpenTelemetry](https://opentelemetry.io/docs/what-is-opentelemetry/) — tracing, metrics và logs theo hướng vendor-neutral.
- [AWS Transactional Outbox Pattern](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html) — tránh dual-write không nhất quán giữa DB và event broker.
- [Supabase Row Level Security](https://supabase.com/features/row-level-security) — tham chiếu cho lớp cách ly dữ liệu ở DB.
- [OWASP ASVS Downloads](https://asvs.owasp.org/downloads/) — checklist stable release.
- [Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15](https://vanban.chinhphu.vn/default.aspx?docid=214590&pageid=27160) — hiệu lực 01/01/2026.
- [Nghị định 356/2025/NĐ-CP](https://chinhphu.vn/?classid=0&docid=216387&pageid=27160) — hướng dẫn thi hành Luật Bảo vệ dữ liệu cá nhân.
- [Luật Trí tuệ nhân tạo 134/2025/QH15](https://vanban.chinhphu.vn/?docid=216334&orggroupid=1&pageid=27160) — hiệu lực 01/03/2026.
- [Luật Thương mại điện tử 122/2025/QH15](https://chinhphu.vn/?classid=1&docid=216503&orggroupid=1&pageid=27160) — hiệu lực 01/07/2026.

*Đây là kế hoạch kỹ thuật/sản phẩm, không thay thế tư vấn pháp lý hoặc kiểm toán bảo mật độc lập.*
