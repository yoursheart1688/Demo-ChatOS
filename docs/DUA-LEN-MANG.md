# Triển khai ChatOS SaaS: Render + Supabase

Render chạy web, Supabase giữ toàn bộ dữ liệu (chat, đơn, ảnh, tin thoại). File `render.yaml` đã ghi sẵn cách cài và chạy.

## Bước 1 — Supabase (nơi giữ dữ liệu)
1. Vào https://supabase.com, tạo tài khoản → **New project**.
2. Region: **Singapore**. Đặt mật khẩu database **chỉ gồm chữ và số** (ký tự đặc biệt dễ làm hỏng chuỗi kết nối), lưu lại.
3. Nếu có mục **Data API**, tắt đi (web không dùng).
4. Tạo xong, bấm **Connect** → chọn **Session pooler** → chép chuỗi `postgresql://...`. Thay `[YOUR-PASSWORD]` bằng mật khẩu ở trên.
   Không dùng "Direct connection" nếu môi trường Render của bạn không có IPv6.
5. Vào **Database → Settings → SSL Configuration**, tải CA certificate. Nếu Node không xác minh được chứng chỉ bằng trust store mặc định, mã hóa file PEM sang Base64 (`base64 -w0 prod-ca-2021.crt` trên Linux; PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("prod-ca-2021.crt"))`) và thêm biến `DATABASE_SSL_CA_BASE64` vào Render. App mặc định xác minh chứng chỉ TLS; không tắt xác minh để chữa lỗi kết nối.

## Bước 2 — Render (nơi chạy web + worker)
1. Vào https://render.com, đăng nhập bằng **GitHub**.
2. **New → Blueprint** → chọn repo `Orchestrated-Service-Tech` (cho phép Render đọc repo nếu được hỏi).
3. Blueprint tạo hai service: `yourshearth` (web) và `chatos-worker` (background worker). Cả hai phải dùng cùng `DATABASE_URL` và `DATABASE_SSL_CA_BASE64` nếu CA riêng được yêu cầu.
4. Điền `PUBLIC_BASE_URL`, `ALLOWED_ORIGIN`, `CHANNEL_CREDENTIALS_ENCRYPTION_KEY`, `STAFF_TOKEN`, `DATABASE_URL`; thêm các AI provider keys và Maps key nếu dùng. Xem bảng biến tại `docs/SAAS-OPERATIONS.md`.
5. Bấm **Apply**. Cần dùng compute plan trả phí cho web và worker chạy liên tục; đừng chuyển dữ liệu khách thật lên cấu hình preview/free.
6. Bootstrap Platform Admin bằng CLI từ máy quản trị có quyền truy cập database (`npm run admin:create`), sau đó tạo organization và owner invitation ở `/platform`. Không có đăng ký công khai.
7. Màn đăng nhập dùng **Tên đăng nhập + Mật khẩu**. Hai tài khoản demo `dang`/`thanh` bị chặn trong production; tạo platform admin và owner thực bằng CLI/lời mời.

**Đừng tạo Postgres trên Render:** bản miễn phí ở đó hết hạn sau 30 ngày.

## Bước 3 — Kiểm tra

Các endpoint vận hành: `/health` (health check), `/robots.txt` và `/sitemap.xml` (sitemap được tạo theo `PUBLIC_BASE_URL` hoặc domain hosting). Sitemap hiện chỉ liệt kê trang gốc vì ứng dụng là một cổng làm việc nội bộ.
1. Mở web: phải thấy trang đăng nhập ChatOS với hai trường **Tên đăng nhập** và **Mật khẩu**; không có nút đăng ký.
2. Đăng nhập, mở một chat, tab Món: có thực đơn.
3. Gửi ảnh và tin thoại, tải lại trang: vẫn còn.

## Giới hạn và lưu ý vận hành
- `render.yaml` dùng compute plan trả phí cho cả web và worker. Kiểm tra giá, region, CPU/RAM và ngân sách hiện hành trong Render trước khi apply Blueprint.
- `KEEP_AWAKE` không thay thế SLA hoặc compute plan; production nên giữ `KEEP_AWAKE=0`.
- Supabase Free có database 500 MB; vì ứng dụng lưu ảnh/tin thoại trong database, dung lượng media cũng chiếm quota DB. Project Free có thể bị pause sau một tuần hoạt động database thấp. Trước khi đưa dữ liệu thật vào sử dụng, cần có kế hoạch backup/restore và theo dõi dung lượng.
- Web API và worker là hai tiến trình riêng, dùng chung Postgres. Chưa scale nhiều web/worker replica trước khi kiểm thử concurrency, rate limit, lock semantics, event idempotency và kết nối DB.
- Đây là modular monolith + worker, chưa phải nhiều microservice độc lập; xem `docs/MICROSERVICES.md`.

Khi vận hành thật: dùng compute plan Render trả phí, Supabase plan có backup/retention phù hợp, đặt `KEEP_AWAKE=0`, kiểm tra backup restore định kỳ và giám sát `/health`. Dữ liệu DB không cần đổi schema chỉ vì nâng compute plan.

Tài liệu chính thức: [Render Free instances](https://render.com/docs/free), [Render deploy hooks](https://render.com/docs/deploy-hooks), [Supabase Free project pausing](https://supabase.com/docs/guides/platform/free-project-pausing), [Supabase pricing](https://supabase.com/pricing).

## CI/CD và cập nhật web

GitHub Actions (`.github/workflows/ci-cd.yml`) chạy typecheck, Vitest, frontend syntax, architecture/migration checks và widget build. Render Blueprint đặt `autoDeployTrigger: off`; deployment chỉ được kích hoạt qua deploy hooks sau CI.

1. Trong Render, tạo Deploy Hook cho `yourshearth` và `chatos-worker`.
2. Trong GitHub repo, thêm secrets `RENDER_DEPLOY_HOOK_URL` và `RENDER_WORKER_DEPLOY_HOOK_URL`.
3. Pull Request chỉ validate; merge vào `main` mới kích hoạt deploy sau khi job validate thành công.
4. Kiểm tra `/health`; xác nhận worker log có dòng `started` và bảng `svc_platform.jobs` không tích tụ job failed/dead.

## Biến khác (không bắt buộc)
| Biến | Khi nào cần |
|---|---|
| `PUBLIC_BASE_URL` | Dùng tên miền riêng, vd. `https://chat.example.com`. Trên Render tự lấy địa chỉ `onrender.com`. |
| `ALLOWED_ORIGIN` | Origin frontend được phép; nhiều origin cách nhau bằng dấu phẩy. Production phải khai báo rõ. |
| `CHANNEL_CREDENTIALS_ENCRYPTION_KEY` | Khóa 32-byte Base64/hex dùng mã hóa token Meta/Zalo. Bắt buộc trước khi lưu credential thật. |
| `RENDER_WORKER_DEPLOY_HOOK_URL` | GitHub Actions secret để deploy worker sau CI. |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | Dùng AI khác Gemini. |

Không đưa mật khẩu hay khoá nào lên GitHub hoặc gửi qua chat.

## Giới hạn gửi tin
Mỗi khách 30 tin/phút, mỗi IP 120 tin/phút. Sửa trong `backend/src/svc/inbox/widget-routes.ts`.
