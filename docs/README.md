# Mục lục tài liệu ChatOS

## Bắt đầu ở đây

| Tài liệu | Đọc khi |
|---|---|
| [CAU-TRUC-DU-AN.md](CAU-TRUC-DU-AN.md) | **Mới vào dự án.** Bản đồ thư mục, file nào làm gì, muốn sửa X thì mở file nào |
| [LAM-VIEC-NHOM.md](LAM-VIEC-NHOM.md) | **Trước khi sửa code.** Cách lấy code mới, tạo nhánh, kiểm tra, đưa code lên |

## Kỹ thuật

| Tài liệu | Nội dung |
|---|---|
| [MICROSERVICES.md](MICROSERVICES.md) | Domain modules, modular monolith hiện tại và lộ trình tách microservices thật |
| [SAAS-OPERATIONS.md](SAAS-OPERATIONS.md) | Vận hành SaaS, tenant, Platform Admin, worker, secrets, CI/CD và go-live checklist |
| [SAAS-IMPLEMENTATION-REPORT.md](SAAS-IMPLEMENTATION-REPORT.md) | Phạm vi đã xây, kiểm tra, giới hạn hiện tại và việc bắt buộc trước khi bán |
| [HARDENING-2026-12-24.md](HARDENING-2026-12-24.md) | Chi tiết cách ly tenant ở PostgreSQL, AI budget, durable webhook/outbound và nghiệm thu staging |
| [DATABASE.md](DATABASE.md) | Sơ đồ bảng (ERD), cột, quan hệ |
| [API-CONTRACT.md](API-CONTRACT.md) | Mọi API: gọi ở đâu, gửi gì, nhận gì, lỗi nào |
| [openapi.yaml](openapi.yaml) | Như trên, dạng OpenAPI 3.1 cho công cụ (Swagger, Postman) |
| [DUA-LEN-MANG.md](DUA-LEN-MANG.md) | Chạy web thật trên Render + Supabase |
| [BAO-CAO-RA-SOAT-2026-12-24.md](BAO-CAO-RA-SOAT-2026-12-24.md) | Báo cáo rà soát toàn bộ mã nguồn và giới hạn kiểm thử |
| [THEME.md](THEME.md) | Màu, logo, bill, cách làm theme mới |

## AI

| Tài liệu | Nội dung |
|---|---|
| [AI-HOC.md](AI-HOC.md) | **Kiến thức AI đọc mỗi lần trả lời khách.** Sửa file này để dạy AI |
| [KIEN-THUC-AI.md](KIEN-THUC-AI.md) | AI đã được học gì (chỉ để xem) |

## Theo dõi công việc

| Tài liệu | Nội dung |
|---|---|
| [VIEC-CAN-LAM.md](VIEC-CAN-LAM.md) | Lỗi đang mở, việc cần làm |
| [NHAT-KY.md](NHAT-KY.md) | Nhật ký thay đổi theo ngày |

`theme-claude/` và `theme-codex/` là theme của công cụ lập trình (Orca), không thuộc web ChatOS.

> **Lưu ý về PDF:** `API-CONTRACT.pdf` ở thư mục gốc là bản chụp lịch sử ngày 21/12/2026, chưa có endpoint đăng nhập username và các endpoint vận hành mới. Dùng `docs/API-CONTRACT.md` hoặc `docs/openapi.yaml` làm tài liệu hiện hành.
