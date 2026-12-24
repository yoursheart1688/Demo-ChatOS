# ChatOS SaaS — Hướng dẫn vận hành và triển khai

Tài liệu này là checklist để dựng môi trường staging/production từ source. Không dùng tài khoản demo để vận hành khách hàng.

## 1. Kiến trúc đang có

- Fastify API Gateway chạy web/API.
- Các domain `auth`, `tenant`, `platform`, `inbox`, `channel`, `ai`, `shop`, `order`, `booking`, `payment`, `shipping`, `customer` có module boundary và schema Postgres riêng theo domain.
- `worker` là tiến trình độc lập, dùng chung Postgres để claim job/outbox bằng transaction + `FOR UPDATE SKIP LOCKED`.
- Tenant context lấy từ session; tất cả legacy F&B route dùng `property` proxy theo tổ chức/chi nhánh đã được cấp quyền.
- Đây là **modular monolith + background worker**, chưa phải nhiều microservice độc lập. Có thể deploy API và worker riêng; việc tách domain thành service riêng cần thêm remote API/event broker, database ownership và contract tests.

## 2. Cấu hình môi trường

Bắt buộc cho production:

| Biến | Ý nghĩa |
|---|---|
| `NODE_ENV=production` | Bật chính sách production |
| `DATABASE_URL` | PostgreSQL/Supabase connection string; nên dùng pooler phù hợp. Runtime query sẽ `SET LOCAL ROLE chatos_app` sau migrations 0044–0046. |
| `STAFF_TOKEN` | Secret nội bộ ngẫu nhiên; không dùng `demo-staff` |
| `PUBLIC_BASE_URL` | Canonical URL, ví dụ `https://app.example.com` |
| `ALLOWED_ORIGIN` | Origin frontend được phép, phân tách bằng dấu phẩy; không gồm path |
| `CHANNEL_CREDENTIALS_ENCRYPTION_KEY` | Khóa 32-byte để mã hóa token Meta/Zalo trong DB |
| `MEDIA_URL_TTL_DAYS` | Thời hạn link media mới (mặc định 365 ngày; 1–3650). |
| `ZALO_WEBHOOK_MAX_SKEW_MS` | Cửa sổ chống replay timestamp Zalo (mặc định 5 phút). |

Tạo khóa channel credentials:

```bash
openssl rand -base64 32
```

Giữ khóa này trong secret manager. Không xoay khóa tùy tiện: dữ liệu `enc:v1` hiện phụ thuộc khóa đang dùng. Với credential cũ còn lưu plaintext từ phiên bản trước, backup database rồi chạy `npm run admin:encrypt-channel-credentials` một lần để mã hóa tại chỗ; lệnh không in giá trị credential. Khi cần xoay khóa phải triển khai quy trình decrypt bằng khóa cũ + encrypt bằng khóa mới trước khi thay secret.

TLS Postgres luôn xác minh chứng chỉ. Nếu CA của nhà cung cấp chưa nằm trong trust store Node, cung cấp **một** trong hai biến:

- `DATABASE_SSL_CA_BASE64`: nội dung PEM đã Base64.
- `DATABASE_SSL_CA_FILE`: đường dẫn tới PEM có trong container.

Không tắt `rejectUnauthorized` trong production.

AI provider keys (`GEMINI_API_KEY`, OpenAI/Anthropic keys) chỉ cần cấu hình những provider thực sự được bật. Google Maps key là tùy chọn theo tính năng bản đồ.

Các biến kiểm soát AI (cần đồng bộ giống nhau ở API và worker):

| Biến | Mặc định | Ý nghĩa |
|---|---:|---|
| `AI_MAX_REQUESTS_PER_CONVERSATION_PER_MINUTE` | `10` | Giới hạn tốc độ AI theo hội thoại. |
| `AI_MAX_CONTEXT_CHARS` | `16000` | Trần ký tự lịch sử hội thoại đưa vào prompt (4.000–40.000). |
| `AI_MAX_REQUEST_COST_USD` | `0.05` | Mức reserve USD cho một provider round. Một reply reserve tối đa 5 round để bao phủ chuỗi tool calls; translation/transcription reserve 1 round. |
| `AI_MODEL_PRICING_JSON` | `{}` | Bảng giá nội bộ theo model để ước tính USD từ token/audio; cập nhật khi đổi model hoặc bảng giá provider. |
| `LLM_BACKUP_MODEL` | `gemini-3.1-flash-lite` | Model dự phòng khi Gemini quá tải; cấu hình giống nhau ở API và worker. |

Ví dụ cấu trúc `AI_MODEL_PRICING_JSON` (đơn vị USD trên 1 triệu token / 1 GiB audio; không phải dữ liệu giá tự cập nhật):

```json
{
  "gpt-4o-mini": { "input_usd_per_million": 0, "output_usd_per_million": 0 },
  "claude-haiku-5-5": { "input_usd_per_million": 0, "output_usd_per_million": 0 },
  "gemini-3.5-flash-lite": { "input_usd_per_million": 0, "output_usd_per_million": 0 },
  "whisper-1": { "audio_usd_per_gb": 0 }
}
```

Thay số `0` bằng mức giá bạn đã xác minh với nhà cung cấp; không copy ví dụ zero vào production. Bản dịch dùng ước lượng token từ ký tự; transcription đo byte audio. Đối chiếu ledger với invoice provider mỗi tháng. Khi provider xác nhận thất bại, USD reserve được giải phóng nhưng AI credit attempt vẫn được ghi nhận; kết quả `unknown` giữ reserve để tránh chi tiêu vượt dự toán. Một reply có thể gọi model nhiều vòng khi dùng tools, nên backend reserve `AI_MAX_REQUEST_COST_USD × 5` trước khi gọi; vòng cuối được dành cho câu trả lời, tool call mới ở vòng cuối không được thực thi và sẽ chuyển nhân viên kiểm tra. Số vòng tối đa được chia sẻ giữa `agent.ts` và `ai-limits.ts`. Hard budget vẫn là cơ chế reserve chứ không phải cam kết hóa đơn tuyệt đối: request thực tế có thể vượt reserve nếu bảng giá/model/token/audio hoặc cách tính phí của provider khác với cấu hình.

## 3. Realtime, webhook và giới hạn tốc độ

- Inbound webhook phải được xác minh chữ ký, sau đó lưu normalized event thành job `channel.accept-inbound` có idempotency key trước khi trả HTTP 2xx. Worker nhận job theo thứ tự từng hội thoại, ghi message + `inbox.message.received` outbox event trong cùng transaction; outbox consumer tiếp tục hand-off AI thành job riêng. Provider retry không tạo message/job trùng. Legacy job đã lưu trước trường `inboundMessageKey` được worker gắn khóa dựa trên job ID để vẫn retry idempotent sau nâng cấp.
- Reaction webhook được đưa vào durable job queue và ACK chỉ sau khi job đã được lưu. Nếu DB không ghi được job, endpoint trả lỗi để provider retry; không ACK event chưa bền vững.
- Outbound dùng trạng thái `queued/sending/sent/failed/unknown`; không tự retry trạng thái `unknown` vì provider có thể đã nhận tin. Đối soát thủ công mới xác định kết quả mơ hồ.
- SSE production đọc `svc_platform.realtime_events` theo property + cursor, nên API và worker process riêng vẫn phát cùng một stream. Inbound notification được ghi idempotent từ transactional outbox; các projection cho thao tác khác ghi sau commit, thử lại 3 lần và log nếu vẫn lỗi. Event được giữ 7 ngày; client refetch dữ liệu khi kết nối lại để khôi phục trạng thái thay vì coi SSE là nguồn dữ liệu chính.
- Rate limit login, invitation và widget dùng bảng `svc_platform.rate_limit_buckets`, bộ đếm dùng chung giữa mọi API replica; nếu DB rate-limit không truy cập được, request bị từ chối an toàn.
- Owner/Admin cấu hình origin HTTPS chính xác theo chi nhánh tại Workspace → Cửa hàng → Website được phép nhúng Chat Widget. Global `ALLOWED_ORIGIN` không thay thế allowlist riêng này.
- Widget giữ tối đa 20 tin chưa nhận ACK trong `localStorage` theo public property key, thời hạn 24 giờ; khi tải lại trang sẽ thử lại bằng idempotency key cũ để tránh ghi trùng nếu server đã commit nhưng HTTP ACK bị mất. Nội dung chờ gửi được lưu ở browser storage dạng thường (không mã hóa bởi widget), vì vậy không nên dùng widget trên thiết bị công cộng/chia sẻ khi người dùng nhập dữ liệu nhạy cảm.
- Media URL mới hết hạn theo `MEDIA_URL_TTL_DAYS`; staff có quyền Owner/Admin/Manager có thể thu hồi URL bằng API `DELETE /api/v1/inbox/media/{token}`. Migration `0047` gán hạn 365 ngày từ `created_at` cho media cũ trước đây chưa có `expires_at`.

## 4. Khởi tạo Platform Admin lần đầu

Không có public signup hoặc public super-admin registration. Dùng CLI một lần, kết nối trực tiếp tới database production qua máy quản trị an toàn:

```bash
NODE_ENV=production \
DATABASE_URL='postgresql://...' \
PLATFORM_ADMIN_USERNAME='platform-owner' \
PLATFORM_ADMIN_EMAIL='ops@example.com' \
PLATFORM_ADMIN_PASSWORD='use-a-long-random-password-at-least-14-chars' \
npm run admin:create
```

CLI chạy migration nếu cần, tạo/cập nhật tài khoản và thu hồi session cũ. Không lưu mật khẩu admin vào Render environment lâu dài.

Sau đó:

1. Đăng nhập ChatOS bằng username/password.
2. Mở `/platform`.
3. Tạo organization, chi nhánh đầu tiên và email owner.
4. Copy link `/invite?token=...` được hiển thị một lần, gửi riêng cho chủ doanh nghiệp.
5. Chủ doanh nghiệp chấp nhận lời mời, tạo username/password, sau đó đăng nhập.
6. Owner mở `/workspace`, mời nhân viên, cấu hình branch và kênh.

Hệ thống chưa gửi email mời tự động; link token phải được người vận hành gửi qua kênh an toàn. Không ghi token mời vào ticket/log công khai.

## 5. Chạy local/staging bằng Docker Compose

Yêu cầu Docker Engine + Docker Compose plugin. Stack gồm PostgreSQL 16 + pgvector, API Gateway và worker chạy tách container, dùng volume `chatos-postgres` để giữ dữ liệu.

```bash
cp .env.docker.example .env
# Tạo POSTGRES_PASSWORD và STAFF_TOKEN riêng bằng: openssl rand -hex 32
# Tạo CHANNEL_CREDENTIALS_ENCRYPTION_KEY riêng bằng: openssl rand -base64 32
# Dán từng giá trị vào .env; không dùng lại secret giữa môi trường.
docker compose up --build -d
docker compose ps
```

Mở `http://localhost:3000`. API tự chạy migrations khi khởi động; worker cũng chờ database healthy rồi khởi chạy. Khởi tạo Platform Admin (đặt biến môi trường trong shell trước lệnh):

```bash
export PLATFORM_ADMIN_USERNAME='platform-owner'
export PLATFORM_ADMIN_EMAIL='ops@example.com'
export PLATFORM_ADMIN_PASSWORD='a-long-random-password-at-least-14-chars'
docker compose run --rm -e PLATFORM_ADMIN_USERNAME -e PLATFORM_ADMIN_EMAIL -e PLATFORM_ADMIN_PASSWORD api npm run admin:create
```

Nếu database có credential kênh plaintext cũ, backup volume/database rồi chạy:

```bash
docker compose run --rm api npm run admin:encrypt-channel-credentials
```

Dừng stack bằng `docker compose down`; dữ liệu vẫn còn trong volume. Chỉ xóa volume khi chủ động muốn xóa toàn bộ database: `docker compose down -v`. Compose này dành cho local/staging hoặc single-node deployment; production nhiều node cần managed Postgres, secret manager, backup/PITR, reverse proxy/TLS và giám sát.

## 5. Render và CI/CD

`render.yaml` định nghĩa:

- `yourshearth`: web service.
- `chatos-worker`: background worker chạy `npm run worker`.

Cả hai cần `DATABASE_URL` và CA cấu hình giống nhau. Web cần thêm `PUBLIC_BASE_URL`, `ALLOWED_ORIGIN`, `STAFF_TOKEN`, `CHANNEL_CREDENTIALS_ENCRYPTION_KEY` và các AI provider secrets cần dùng.

GitHub Actions chạy theo thứ tự:

1. `npm ci`
2. TypeScript typecheck
3. Vitest
4. Frontend syntax check
5. Architecture/migration/deploy wiring check
6. Widget build
7. Chỉ sau khi validate thành công trên branch `main`, gọi deploy hooks nếu secrets tồn tại.

Cần cấu hình GitHub Actions Secrets:

- `RENDER_DEPLOY_HOOK_URL`
- `RENDER_WORKER_DEPLOY_HOOK_URL`

Nếu không có deploy hook, CI vẫn chạy nhưng không triển khai. Không commit deploy hook vào repository.

Render web/worker được đặt plan `starter` để tránh dùng dịch vụ free/sleep cho production. Kiểm tra giá, region, database connection limit và ngân sách trước khi deploy blueprint.

## 6. Tenant và quyền truy cập

- `owner`: toàn quyền workspace, branch, nhân sự, kết nối kênh; có thể quản lý admin/owner. Thay đổi trạng thái/vai trò membership được serialize theo organization row lock để tránh đồng thời hạ quyền tất cả owner.
- `admin`: vận hành workspace; không thể tự cấp hoặc thay đổi quyền owner/admin.
- `manager`: xem nhân sự và cập nhật thông tin chi nhánh trong quyền được cấp.
- `agent`: được tạo/cập nhật hội thoại, đơn hàng và đặt bàn trong các branch được cấp quyền; hiện chưa có assignment theo từng hội thoại hoặc hàng đợi agent.
- `viewer`: chỉ đọc; request thay đổi bị chặn ở auth hook trên toàn bộ legacy F&B routes và SaaS APIs (ngoại lệ: logout, login, chấp nhận invitation và chuyển branch).
- Một invitation có token một lần, hết hạn sau 7 ngày. Tài khoản mới tạo username/password; tài khoản đã có phải xác thực đúng username và mật khẩu hiện tại trước khi nhận membership.
- Invitation không chọn branch sẽ mặc định cấp branch đang hoạt động, không cấp tất cả.
- Re-invitation thay thế danh sách branch grants cũ nhưng không tự nâng/hạ vai trò của membership đang active; đổi role phải qua API quản lý thành viên.
- Không có implicit membership khi login. Không có đăng ký công khai.
- Tài khoản demo mặc định bị từ chối login khi `NODE_ENV=production`.

Các policy này không thay thế audit bảo mật độc lập. Trước khi mở rộng, cần kiểm thử tenant isolation bằng tài khoản thuộc hai organization khác nhau trên staging.

## 7. Gói, quota và billing

Các gói `trial`, `starter`, `growth`, `scale` và mức giá trong migration là cấu hình khởi tạo để test product packaging, chưa phải bảng giá thương mại cuối cùng.

Hiện có:

- Organization subscription và trial 14 ngày.
- Mọi request phiên nhân viên đều kiểm tra entitlement: `active` còn kỳ, `trialing` chưa hết hạn, `past_due` có grace period 3 ngày, hoặc `canceled` nhưng còn kỳ đã trả phí thì được ghi dữ liệu. Gói hết hiệu lực vẫn xem được workspace/billing nhưng các mutation bị chặn bằng HTTP 402. Platform Admin không bị áp dụng giới hạn tenant.
- Giới hạn branch, seat, channel, inbound messages và AI replies.
- Usage ledger idempotent.
- AI quota được reserve atomically trước mọi đường gọi reply/translation/transcription; cùng một idempotency key không được gọi lại khi trạng thái là reserved/settled/unknown.
- Có `ai_usage_events` và `ai_budgets`: theo dõi model/provider, token/audio, chi phí ước tính, trạng thái và hạn mức USD theo tenant. Owner/admin xem và cập nhật budget trong `/workspace`.
- Tính năng nhân viên bấm **Tích hợp** cũng được tính usage: trích xuất thông tin liên hệ (`contact_facts`) và gợi ý giỏ hàng (`cart_draft`) reserve tối đa 3 provider rounds mỗi thao tác trước khi gọi; không còn đường gọi model ẩn ngoài usage ledger. Khi không cấu hình provider, chế độ mock vẫn tiêu thụ AI credit theo chính sách nhưng không reserve USD external cost.
- Tin thoại có kết quả transcription không chắc chắn được giữ cho nhân viên xem/nghe lại, nhưng marker transcript không được đưa vào lịch sử AI, không kích hoạt AI reply và không dùng để tự tạo profile/cart.
- Invoice schema và platform-admin plan/status controls. Khi Platform Admin chuyển thuê bao sang `active`, API mở kỳ tháng/năm mới; chuyển sang `trialing` mở trial 14 ngày. Với `canceled`, có thể chọn `cancel_at_period_end` để giữ quyền đến hết kỳ. Các thao tác này là override vận hành thủ công, chưa thay thế billing provider.

**Chưa có thanh toán thuê bao đầu-cuối**: chưa tích hợp checkout/callback/đối soát nhà cung cấp thanh toán cho invoice ChatOS. Module `payment` hiện tại phục vụ QR/thanh toán đơn hàng F&B, không phải thu tiền thuê bao SaaS. Không đánh dấu invoice paid chỉ dựa vào redirect phía trình duyệt.

## 8. Webhook và kênh

- Webhook inbound xác minh chữ ký (provider adapter), chuẩn hóa sự kiện và ghi normalized payload + durable `channel.accept-inbound` job + idempotency key vào PostgreSQL trước khi trả success ACK. Worker sau đó ghi message + `inbox.message.received` outbox event trong cùng transaction. Khi provider có message ID, khóa dựa trên ID đó; nếu không có ID nhưng có timestamp ổn định, khóa dựa trên timestamp + payload. Nếu provider không cung cấp cả hai, hệ thống tạo UUID và lưu trong job để retry nội bộ không nhân đôi; trong trường hợp đó không thể phân biệt tuyệt đối một webhook provider gửi lại với hai tin giống hệt nhau hợp lệ.
- Worker xử lý `channel.accept-inbound` tuần tự theo external conversation key, ghi message + `inbox.message.received` outbox event trong transaction. Outbox consumer dùng stable event key để persist `message.created`/`conversation.updated` vào SSE stream rồi enqueue `inbox.process-inbound`, được tuần tự theo `conversationId`; mọi job có lease, retry và dead-letter. Không giữ DB transaction trong lúc gọi AI/provider. Nếu AI đã chạy nhưng kết quả chưa được lưu, hệ thống không gọi lại mù; hội thoại được gắn cờ để nhân viên kiểm tra.
- Outbound được ghi message + job trong cùng transaction. API trả trạng thái `queued`; worker cập nhật `sending` → `sent` / `failed` / `unknown`. `Idempotency-Key` từ client giúp retry HTTP không tạo thêm message. Client tích hợp ngoài phải gửi key ổn định cho mọi lần retry của cùng một thao tác; nếu bỏ header thì compatibility mode không thể bảo đảm chặn bản tin trùng. File/voice client giữ key ổn định trong lần retry.
- Chỉ lỗi chắc chắn retry an toàn (ví dụ HTTP 429 theo adapter) mới được tự retry có backoff. Timeout, mất socket, lỗi 5xx sau khi bắt đầu gửi hoặc worker chết khi trạng thái `sending` chuyển thành `unknown`; không tự gửi lại vì provider có thể đã nhận tin.
- `unknown` cần đối soát với Meta/Zalo/provider hoặc nhân viên kiểm tra trước khi replay. Owner/admin/manager có thể dùng nút đối soát ở từng tin hoặc `POST /api/v1/inbox/messages/{messageId}/reconcile` với `resolution=sent|not_sent`; thao tác này chỉ cập nhật trạng thái, không gửi lại. Chỉ sau khi xác nhận chắc chắn `not_sent`, nhân viên mới chủ động soạn/gửi thành tin mới. Không thể cam kết exactly-once đồng nhất trên mọi Send API; mục tiêu là durable queue nội bộ và chặn retry mù gây gửi trùng.

- Channel credentials được AES-256-GCM mã hóa khi lưu nếu `CHANNEL_CREDENTIALS_ENCRYPTION_KEY` được đặt.
- Messenger/Instagram cần cấu hình callback URL, verify token và Meta app subscription/permission theo tài khoản thật.
- Zalo OA cần cấu hình ứng dụng, webhook và chữ ký theo quy định hiện hành của Zalo.
- Website widget dùng public key; snippet lấy `data-key` từ `/widget.js`. Không bao giờ đưa access token/app secret vào snippet.
- Cần kiểm tra webhook signature, replay/idempotency và chính sách retry bằng credentials sandbox trước khi nhận traffic thật.

## 9. Worker và độ tin cậy

Worker hiện xử lý durable jobs trong Postgres, lease, retry exponential backoff, dead-letter status, cleanup và trial expiry. Monitor bảng:

- `svc_platform.jobs`: `queued`, `processing`, `failed`, `dead`; xem queue age, attempts, `last_error` và conversation đang bị chặn bởi job trước.
- Các thao tác thay đổi trạng thái hội thoại (AI side-effect tools, staff takeover/send, AI enqueue cuối cùng và outbound provider delivery) dùng cùng khóa advisory theo conversation trên PostgreSQL. Lock được giữ qua bước kiểm tra quyền điều khiển và enqueue/gửi để tránh race AI–nhân viên giữa nhiều API/worker instance. PGlite chỉ có mutex trong một process; không dùng PGlite multi-process cho staging/production.
- `svc_inbox.messages`: lọc outbound `delivery_status in ('queued','sending','unknown','failed')`; `unknown` cần đối soát, không retry tự động.
- `svc_platform.ai_usage_events`: theo dõi số record `reserved` quá 10 phút, `unknown`, token/audio và estimated cost theo tenant/model.
- `svc_platform.outbox_events`: pending/retry/processed; `dead_at` đánh dấu sự kiện hết lượt retry. Kiểm tra `last_error` để biết consumer nào chưa được đăng ký.

Outbox là bảng lưu sự kiện bền vững trong PostgreSQL. Worker chỉ đánh dấu `published_at` khi có consumer được đăng ký; sự kiện chưa có consumer sẽ retry và chuyển `dead_at` sau số lần thử tối đa (migration `0042_outbox_dead_letters.sql`) và chỉ worker giữ lease mới được acknowledge/retry (migration `0043_outbox_lease_owner.sql`). Hiện chưa có external broker; consumer nội bộ `inbox.message.received` đã được đăng ký trong worker và chuyển event thành durable job `inbox.process-inbound`. Các job được deduplicate theo message ID và xử lý tuần tự theo conversation. Nếu handler lỗi quá retry budget, event/job chuyển dead-letter; cần monitor và replay có kiểm soát. Đây vẫn là modular-monolith event pipeline trong PostgreSQL, chưa phải event bus phân tán độc lập.

## 10. Production go-live checklist

- [ ] Domain + HTTPS + DNS + `PUBLIC_BASE_URL` đúng.
- [ ] `ALLOWED_ORIGIN` chỉ chứa origin được duyệt.
- [ ] PostgreSQL backup/PITR đã bật và đã thử restore.
- [ ] `STAFF_TOKEN`, CA, channel key và provider keys đã đưa vào secret manager.
- [ ] Platform Admin đã bootstrap bằng CLI.
- [ ] Hai organization thử nghiệm không đọc được dữ liệu của nhau ở API, SQL trực tiếp dưới role runtime, widget, SSE, media và AI retrieval.
- [ ] RLS 0044–0047 chạy thành công trên PostgreSQL staging; kiểm tra `current_user`, quyền `SET ROLE`, `rolsuper`/`rolbypassrls` của `chatos_app`, quyền sở hữu bảng và mọi worker/CLI với đúng system context. Production nên tách credential chạy migration khỏi credential runtime.
- [ ] Owner/admin/manager/agent/viewer được kiểm tra theo đúng quyền.
- [ ] Nếu yêu cầu phân công hội thoại, queue và SLA theo từng agent: triển khai và kiểm thử assignment trước khi bật tính năng này cho khách hàng.
- [ ] Meta/Zalo webhook verify, duplicate event và retry đã test trên provider sandbox; Zalo cần fixture OA thật để xác nhận chữ ký.
- [ ] Worker chạy ổn định; đã test restart khi job processing.
- [ ] AI cost, quota, distributed rate limit và log redaction được theo dõi; model pricing table đã đối chiếu invoice provider; hard budget reserve đã được hiệu chỉnh theo model/tool thật.
- [ ] Webhook duplicate/replay, worker crash ở trạng thái sending, provider 429/5xx/timeout và message `unknown` đã được kiểm thử với sandbox thật.
- [ ] Privacy Policy, Terms, DPA, data retention và incident response được rà soát pháp lý.
- [ ] Có hỗ trợ khách hàng, quy trình hoàn tiền/hủy gói và SLA được công bố.
- [ ] Đã hoàn thành `npm run ci` trên CI với database/test fixtures thật.

## 11. Các hạng mục còn lại trước khi mở bán công khai

1. SaaS payment provider: checkout, webhook signature, idempotency, reconciliation, refunds và invoice state machine.
2. Email transactional provider cho invite, xác minh địa chỉ và billing notices.
3. Broker phân tán nếu cần tách service/scale worker nhiều node.
4. Kiểm thử integration thật với Meta, Instagram, Zalo sandbox và widget từ domain ngoài.
5. Central observability, alerting, SLO, backup restore drills, load test và security penetration test.
6. Quản trị quyền nâng cao (custom roles), export/delete dữ liệu tenant và hỗ trợ compliance.
7. Public marketing/pricing site và onboarding tự phục vụ nếu chọn mô hình self-service sau này.

Không nên mở self-service signup hoặc thu phí thật trước khi các mục 1, 2, 4 và go-live checklist đã được đóng.
