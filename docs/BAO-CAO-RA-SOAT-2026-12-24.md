# Báo cáo rà soát kỹ thuật toàn dự án

**Ngày:** 24/12/2026  
**Nguồn:** `Orchestrated-Service-Tech-redesigned.zip`  
**Phạm vi:** backend, frontend, migration, CI/CD, cấu hình triển khai, tài liệu và asset tĩnh.

> **Ghi chú lịch sử:** Báo cáo này phản ánh bản `redesigned` trước khi triển khai SaaS trong tháng 12/2026. Một số cấu hình (ví dụ Render Free) và số lượng migration/test không còn là hiện trạng của source tree hiện tại. Dùng `docs/SAAS-IMPLEMENTATION-REPORT.md` và `docs/SAAS-OPERATIONS.md` làm tài liệu vận hành mới nhất.

## Kết luận

Đã rà soát và gia cố thêm các điểm có thể xác minh trực tiếp từ mã nguồn. Không đổi tên các biến cũ trong các phần đã chỉnh; chỉ bổ sung biến cấu hình mới khi cần. Luồng đăng nhập vẫn là **username + password**, không có API/luồng đăng ký công khai.

Đây là rà soát tĩnh sâu, **không phải chứng nhận bảo mật hoặc xác nhận production-ready**: môi trường hiện tại không cài được dependencies còn thiếu nên chưa chạy được toàn bộ TypeScript typecheck, Vitest, Vite build hoặc kiểm thử trình duyệt.

## Các điểm đã rà soát và gia cố

1. **TLS tới Postgres/Supabase:** trước đây kết nối mã hóa nhưng đặt `rejectUnauthorized: false`, không xác minh chứng chỉ máy chủ. Hiện mặc định bật xác minh CA/hostname; có thể cung cấp CA bằng `DATABASE_SSL_CA_FILE` hoặc `DATABASE_SSL_CA_BASE64`. Không nên tắt xác minh TLS để xử lý lỗi kết nối.
2. **Production database:** app từ chối khởi động production khi thiếu `DATABASE_URL`, tránh vô tình lưu dữ liệu vào PGlite trên filesystem tạm của hosting.
3. **Đăng nhập:** migration `0039_staff_usernames.sql` chuyển username từ phần trước `@` của email cũ, xử lý tên dài/trùng và giới hạn username sinh ra không vượt 80 ký tự; giữ nguyên password hash. Có kiểm tra đăng nhập bằng username, giới hạn thử sai và không có đăng ký công khai.
4. **Rate limit:** Map giới hạn request có giới hạn số key, tránh tăng bộ nhớ không giới hạn khi nhận quá nhiều ID/IP khác nhau.
5. **Sitemap:** URL chuẩn production không lấy từ Host header tùy ý do client gửi; có test hồi quy cho trường hợp này.
6. **Frontend CI:** kiểm tra cú pháp không chỉ từng file JS riêng lẻ mà còn kiểm tra bundle ChatOS được ghép theo đúng thứ tự chạy thực tế.
7. **Kiểm thử:** sửa test production trong `channels.test.ts` để cung cấp/khôi phục `DATABASE_URL` khi dựng app với `NODE_ENV=production`.
8. **Tài liệu:** đồng bộ số migration, cấu trúc CSS, hành vi deploy qua GitHub Actions/Render, cấu hình TLS; ghi rõ PDF API ở thư mục gốc là bản lịch sử, tài liệu Markdown/OpenAPI là bản hiện hành.

## Kết quả kiểm tra thực hiện được

| Hạng mục | Kết quả |
|---|---:|
| Tệp TypeScript/TSX phân tích cú pháp | 79 tệp, 0 lỗi cú pháp |
| Tệp JavaScript qua `node --check` | 28 tệp, 0 lỗi |
| JavaScript frontend và bundle ChatOS ghép thực tế | 26 tệp nguồn + bundle, đạt |
| CSS | 12 tệp parse được |
| JSON / YAML / HTML | 8 / 3 / 3 tệp parse được |
| SVG / ảnh raster | 79 / 16 tệp hợp lệ |
| Migration | 39 file; 39 file được đăng ký; không thiếu/thừa |
| OpenAPI | 61 operation; khớp 61 route API/vận hành được khai báo |
| Smoke test logic bảo mật | Rate limit, so sánh token, chặn IP nội bộ/reserved IPv4/IPv6 và cấu hình TLS DB: đạt |
| Bộ test Vitest | 21 tệp test; chưa thể chạy runtime trong môi trường này |
| Liên kết Markdown nội bộ | 46 liên kết; 0 liên kết gãy |
| Quét mẫu secret phổ biến | Không phát hiện chuỗi khớp mẫu khóa riêng tư/API key đã kiểm tra |
| `npm ci --dry-run --offline` | Dependency graph/lockfile được npm chấp nhận |

Kiểm tra asset trong `frontend/index.html`: CSS/JS ChatOS được phục vụ bằng route động `/chatos.css` và `/chatos.js`; widget và logo được phục vụ từ `frontend/public`. Đây là chủ đích của server, không phải file tĩnh bị thiếu.

## Những kiểm tra chưa thể chạy

- `npm ci --offline` dừng vì npm cache không có tarball `yargs-parser@18.1.3`; kết nối npm registry trong môi trường làm việc không ổn định/không truy cập được.
- `npm run typecheck` chưa chạy được thực chất vì thiếu `@types/node` trong `node_modules`.
- `npm test` chưa chạy được vì thiếu lệnh `vitest`.
- `npm run build:widget` chưa chạy được vì thiếu lệnh `vite`.
- Không thực thi migration trên một database Postgres/Supabase thật.
- Không hoàn thành visual browser test ở các viewport: môi trường chặn điều hướng tới localhost và `file://`. Vì vậy không ghi nhận screenshot/responsive browser test là đạt.

Không đóng gói `.env`, `.data`, `node_modules`, database dump hoặc file log runtime; chỉ có `.env.example`.

Sau khi cài dependencies thành công, CI trên GitHub sẽ chạy lại `npm run typecheck`, `npm test`, `npm run check:frontend` và `npm run build:widget` trước khi cho phép deploy.

## Lưu ý triển khai

- `render.yaml` đang để `plan: free` cho preview/thử nghiệm. Render nêu rõ Free web services không dành cho ứng dụng production; có spin-down, cold start và filesystem tạm. Dùng compute plan trả phí cho ứng dụng mà nhân viên/khách phụ thuộc.
- Supabase Free có giới hạn database 500 MB và có thể pause project sau một tuần có hoạt động database thấp. Ảnh/tin thoại lưu trong DB sẽ chiếm quota đó; cần kế hoạch backup/restore trước khi lưu dữ liệu thật.
- Deploy tự động cần cấu hình GitHub Actions secret `RENDER_DEPLOY_HOOK_URL`. Nếu thiếu secret, workflow không thể kích hoạt deploy hook.
- `API-CONTRACT.pdf` ở thư mục gốc là bản lịch sử; dùng `docs/API-CONTRACT.md` và `docs/openapi.yaml`.

Tài liệu tham khảo vận hành: [Render Free instances](https://render.com/docs/free), [Render deploy hooks](https://render.com/docs/deploy-hooks), [Supabase SSL database connections](https://supabase.com/docs/guides/database/connecting-to-postgres), [Supabase Free project pausing](https://supabase.com/docs/guides/platform/free-project-pausing).
