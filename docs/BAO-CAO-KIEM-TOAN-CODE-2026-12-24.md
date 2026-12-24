# Báo cáo kiểm toán mã nguồn ChatOS SaaS

**Ngày:** 24/12/2026  
**Phạm vi:** `Orchestrated-Service-Tech-saas-platform.zip` và các thay đổi sửa lỗi trong lượt kiểm toán này.  
**Kết luận:** Đã rà soát mã nguồn, sửa các lỗi logic có thể xác định an toàn và bổ sung regression test. Chưa đủ bằng chứng để chứng nhận production vì không thể chạy TypeScript typecheck, Vitest, Vite build, Docker build hoặc migration trên PostgreSQL thật trong môi trường hiện tại.

## 1. Kiểm tra đã chạy

| Kiểm tra | Kết quả |
|---|---|
| `npm run check:frontend` | Đạt: 26 file nguồn và bundle ChatOS được kiểm tra cú pháp |
| `npm run check:architecture` | Đạt: 43 migration được đăng ký, các thành phần SaaS/worker/bootstrap/UI hiện diện |
| `npm run check:saas:contract` | Đạt: 20 operation tenant/platform được mô tả trong API contract |
| TypeScript parser độc lập | Đạt: 93 file `.ts/.tsx`, 0 lỗi phân tích cú pháp |
| `node --check` | Đạt: 34 file `.js/.mjs`, 0 lỗi cú pháp |
| JSON | Đạt: 8 file hợp lệ |
| CSS | Đạt: 15 file, ngoặc khối cân bằng |
| HTML | Đạt: 6 file parse được |
| YAML | Đạt: 5 file hợp lệ |

### Kiểm tra chưa thể chạy

- `npm run typecheck`: không chạy được vì `node_modules` thiếu type definition `node` (`TS2688`).
- `npm test`: không chạy được vì không có executable `vitest` (`vitest: not found`).
- `npm run build:widget`: không chạy được vì không có executable `vite` (`vite: not found`).
- Không có Docker/psql khả dụng để build container hoặc chạy migration trên PostgreSQL thật.
- Không có credential sandbox Meta/Zalo/PayOS để xác minh webhook và gửi/nhận thật.

Lỗi trên là giới hạn môi trường kiểm thử; không được hiểu là test runtime đã đạt.

## 2. Lỗi đã phát hiện và sửa trong lượt kiểm toán

### Critical — Rò rỉ sự kiện hội thoại giữa tenant qua SSE

Luồng phát SSE trước đó không giới hạn sự kiện theo `propertyId`, có nguy cơ gửi sự kiện hội thoại của doanh nghiệp khác đến phiên nhân viên đã đăng nhập. Đã bổ sung `propertyId` vào event, phát sự kiện có scope và lọc stream theo tenant context. Cleanup stream chuyển sang vòng đời response `close/error`. Có regression test cho sự kiện của property khác.

### High — Bỏ qua quota khi nhân viên bật AI trả lời tiếp

Endpoint handoff sang AI có thể gọi LLM mà không reserve quota. Đã thêm `consumeAiQuota` với idempotency key dựa trên guest message và cập nhật mode hội thoại theo điều kiện nguyên tử để chặn hai request cùng resume.

### High — Hai request có thể giữ trùng một bàn

Trước đây kiểm tra chỗ trống và `INSERT` diễn ra tách rời. Hai request đồng thời có thể cùng chọn một bàn. Đã chuyển luồng đặt bàn vào transaction: khóa các bàn đủ điều kiện bằng `FOR UPDATE`, kiểm tra lại availability ở câu lệnh tiếp theo rồi mới insert. Đã thêm regression test concurrent booking; test runtime chưa chạy được do thiếu Vitest.

### High — Hai lần xác nhận thanh toán đồng thời có thể gửi tin nhắn trùng

Đã thêm `markOrderPaid`: chuyển trạng thái `unpaid/qr_sent -> paid` bằng một câu `UPDATE ... WHERE payment_status <> 'paid' RETURNING`. Chỉ request thắng chuyển trạng thái mới gửi thông báo cho khách. Đã sửa route và test gọi đồng thời hai request.

### High — AI resume và quota/entitlement không nhất quán

Đã đồng bộ các trạng thái active, trialing, past_due trong grace period và canceled có `cancel_at_period_end` giữa resolver và quota checker. Đã thêm assertion hồi quy ở tenant tests.

### High — Lời mời có nguy cơ gắn quyền vào tài khoản người khác

Đã yêu cầu tài khoản tồn tại xác minh đúng username và mật khẩu hiện tại; truy vấn hiện lấy `password_hash`; từ chối tài khoản demo. Lời mời tạo workspace và owner invitation nằm trong cùng transaction để tránh workspace mồ côi.

### High — Phân quyền chi nhánh không đúng kỳ vọng

Đã chuẩn hóa owner/admin là quyền toàn workspace; manager/agent/viewer chịu giới hạn chi nhánh. Danh sách member được lọc theo vùng chi nhánh manager có thể quản lý; agent bị chặn thao tác quản trị không thuộc phạm vi công việc.

### High — Thiếu consumer outbox làm dead-letter hàng loạt

Inbound pipeline trước đó ghi event `inbox.message.received` dù worker không có consumer tương ứng. Đã bỏ producer chưa có consumer và để lại ghi chú rõ: chỉ bật phát event sau khi có consumer bền vững. Worker vẫn có cơ chế lease/retry/dead-letter cho các event được dùng sau này.

### High — Thiếu credential kênh trong production giả trạng thái gửi thành công

Meta/Zalo adapter trước đó có nhánh mock trả `sent` khi thiếu access token. Đã thay bằng trạng thái `failed` trong production, chỉ giữ mock ở môi trường không production và thêm regression test.

### High — DNS rebinding ở tải file âm thanh bên ngoài

Đã dùng safe fetch với resolve/pin IP công khai, chặn IP private/reserved và giới hạn byte/timeout; không theo redirect tùy ý.

## 3. Rủi ro và phần còn thiếu cần xử lý trước khi bán

Các mục dưới đây là vấn đề còn tồn tại hoặc chưa đủ bằng chứng để xác nhận an toàn. Không nên quảng bá bản hiện tại là production-ready.

### P1 — Dịch và chuyển giọng nói chưa được tính quota/usage

`translateMessageInBackground`, endpoint dịch thủ công và `transcribePending` có thể gọi nhà cung cấp AI mà không ghi nhận usage tương ứng với gói thuê bao. Endpoint dịch thủ công cũng cần giới hạn kích thước nội dung và rate limit. Điều này tạo khả năng phát sinh chi phí ngoài hạn mức.

**Cần làm:** thêm metric/price unit riêng cho translation và transcription; reserve usage nguyên tử trước khi gọi provider; đặt giới hạn ký tự, dung lượng audio, số tệp mỗi request và rate limit; thể hiện rõ usage trong Billing.

### P1 — Chưa có allowlist domain widget theo tenant

CORS hiện dựa trên `ALLOWED_ORIGIN` toàn cục. Khách hàng nhúng widget trên domain riêng sẽ cần cấu hình global, không có quản lý `widget_origins` theo tenant.

**Cần làm:** quản lý danh sách origin theo workspace/chi nhánh và tra cứu ở preflight theo `Origin`; chỉ phản hồi credential/header phù hợp cho origin đã xác minh.

### P1 — Xác minh chữ ký Zalo chưa được kiểm chứng với sự kiện OA thật

`zalo.ts` còn TODO về canonicalization `data` (raw JSON byte so với JSON được chuẩn hóa). Unit test chỉ xác minh cùng một giả định của code, chưa chứng minh tương thích với payload thật.

**Cần làm:** lấy webhook mẫu từ Zalo OA test app, xác minh công thức/chữ ký theo tài liệu chính thức và thêm fixture nguyên bản đã ẩn thông tin bí mật.

### P1 — Webhook đến đồng thời có thể kích hoạt nhiều lượt AI trên một hội thoại

`processInbound` lưu message trong transaction nhưng phần gọi `replyAsAi` chạy sau transaction; hai webhook cùng conversation có thể xử lý song song và tạo phản hồi không đúng thứ tự.

**Cần làm:** tạo per-conversation serialized queue/lease hoặc durable job theo `conversation_id`, giữ thứ tự message và idempotency; không giữ DB transaction trong lúc chờ LLM.

### P1 — Gửi tin outbound chưa có cơ chế retry bền vững

`sendOutbound` ghi message `queued`, gọi adapter đồng bộ rồi cập nhật kết quả. Nếu provider nhận tin nhưng process chết trước khi cập nhật DB, trạng thái có thể mắc ở `queued`; nếu provider lỗi tạm thời thì chưa có worker retry/reconcile chuẩn cho mọi kênh.

**Cần làm:** durable outbound job, idempotency/provider message ID, trạng thái `sending/sent/failed/unknown`, retry có backoff và reconciliation để tránh gửi trùng.

### P1 — Cách ly tenant vẫn chủ yếu ở application layer

Các query/service sử dụng `property_id` và tenant context, nhưng chưa có một lớp PostgreSQL RLS đầy đủ áp dụng nhất quán cho schema vận hành mới khi backend kết nối bằng credential có quyền cao.

**Cần làm:** bổ sung DB-level defense-in-depth: RLS theo tenant/property, transaction-local tenant context, test cross-tenant trực tiếp ở cấp DB; rà các bảng liên kết và background worker.

### P2 — Rate limit trong bộ nhớ tiến trình

Rate limit hiện là Map trong process. Khi chạy nhiều API replicas, mỗi replica có bộ đếm riêng và restart sẽ reset.

**Cần làm:** dùng Redis/shared store hoặc gateway rate limiting cho login, invitation, widget, translation, webhook và API công khai.

### P2 — Chưa có email provider cho lời mời

Hiện token invitation được trả một lần trong API để chủ doanh nghiệp chia sẻ thủ công.

**Cần làm:** tích hợp email provider, template có thời hạn, trạng thái gửi/lỗi, resend/revoke và audit event.

### P2 — Billing thuê bao chưa kết nối cổng thanh toán SaaS

Đã có plan/subscription/usage/invoice foundation; thanh toán QR cho đơn F&B không phải thanh toán thuê bao ChatOS. Chưa có checkout, recurring payment, webhook xác nhận giao dịch hay quy trình đối soát thuê bao.

**Cần làm:** chọn nhà cung cấp billing/payment, webhook signature + idempotency, cập nhật subscription có audit, retry/reconciliation và hóa đơn phù hợp yêu cầu pháp lý.

### P2 — Chưa phải microservices độc lập

Hệ thống hiện vẫn là modular monolith Fastify cộng worker tách tiến trình; các domain vẫn chia sẻ một PostgreSQL. Outbox/EventBus chưa có consumer nghiệp vụ thực tế.

**Cần làm:** chỉ tách Channel/AI/Billing khi có bounded context, ownership dữ liệu, API/event contract, deploy độc lập và observability; không tạo service rỗng.

## 4. Ghi chú đánh giá

- Frontend `is_platform_admin` được `/auth/me` trả trong cả `user` và `tenant`; việc chuẩn hóa frontend đọc từ `tenant` không phải một lỗi backend.
- Không thể xác nhận giao diện trực quan trên nhiều viewport ở lượt kiểm toán này.
- Không thể kết luận mọi đường code là bug-free khi chưa chạy đầy đủ dependency, test, DB integration và provider sandbox.

## 5. Khuyến nghị điều kiện nghiệm thu production

1. `npm ci` thành công từ lockfile trong CI sạch.
2. `npm run typecheck`, `npm test`, `npm run build:widget` và `npm run ci` đều xanh.
3. Apply toàn bộ migration trên PostgreSQL staging mới và trên bản nâng cấp từ dữ liệu cũ.
4. Chạy test cách ly tenant, RBAC, race-condition booking/payment, webhook retry và outbound idempotency.
5. Test Meta/Zalo/PayOS bằng sandbox và widget trên domain khách hàng thật.
6. Test backup/restore, rate limit phân tán, quan sát lỗi/trace và kịch bản database/network/provider mất kết nối.

**Kết luận cuối:** Đã sửa một số lỗi bảo mật và race condition có thể xác định từ mã nguồn; các kiểm tra cú pháp/contract hiện đạt. Tuy nhiên còn các hạng mục P1 ở billing AI, CORS widget, xác minh Zalo, xử lý webhook đồng thời và outbound retry. Chưa đủ điều kiện xác nhận thương mại production.
