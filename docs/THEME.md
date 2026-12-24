# Theme & Claude — ChatOS

*Cập nhật 19/12/2026. File này để lưu: theme đang dùng, file nào nằm ở đâu, và mẫu câu nhờ Claude tạo theme mới.*

## 1. File nằm ở đâu

| Cần tìm | File |
|---|---|
| Màu và giao diện hộp thư (chính) | `frontend/chatos/css/` (biến `--co-*` ở `01-base.css`; mỗi file một phần giao diện) |
| Màu nền trang, thanh đầu trang, font | `frontend/index.html` (khối `:root`, thẻ `theme-color`) |
| Màu khung chat của khách (widget) | `frontend/widget/widget.ts` (biến `colors`) |
| Widget đã build, **không sửa tay** | `frontend/public/widget.js` |
| Logo, icon tab | `frontend/public/brand/chatos-yours-hearth.png`, `frontend/public/brand/chatos-icon.png` |
| Mẫu bill Giáng Sinh (864×1152) | `frontend/public/brand/bill-christmas.png` |
| Toạ độ chữ và QR trên bill | `frontend/chatos/js/14-panel/07-order-bill.js` (`BILL_TEMPLATE`, `BILL_BOX`) |
| Quy tắc cho Claude khi làm dự án | `CLAUDE.md` |
| Prompt theme Claude chuyển động trong Orca | `docs/theme-claude/PROMPT-THEME-CLAUDE.md` |
| Prompt panel trời sáng cho Codex, trời đêm cho Claude | `docs/theme-codex/PROMPT-THEME-CODEX.md` |
| Kiến thức cho AI trả lời khách | `docs/AI-HOC.md` |
| Việc cần làm / nhật ký | `docs/VIEC-CAN-LAM.md` / `docs/NHAT-KY.md` |

Ảnh mới của theme (logo, bill, nền) để trong `frontend/public/brand/`, đặt tên dạng `loai-tentheme.png`, ví dụ `bill-tet.png`.

## 2. Theme đang dùng: "Trời xanh – lá xanh"

Font: **Be Vietnam Pro** (400–800).

| Vai trò | Màu | `chatos.css` | `frontend/index.html` | `widget.ts` |
|---|---|---|---|---|
| Thương hiệu | `#1a4fae` | `--co-brand` | `--primary` | `--primary` |
| Thương hiệu phụ | `#1e6fd0` | `--co-brand-2` | `--primary-2` | `--primary-2` |
| Thương hiệu khi rê chuột | `#1858b0` | `--co-brand-hover` | — | `--primary-hover` |
| Nút chính | `#3ba33a` | `--co-accent` | `--accent` | `--accent` |
| Nền nhạt (đang chọn) | `#e0f0fd` | `--co-tint` | — | `--tint` |
| Nền trang | `#eaf5fd` | `--co-canvas` | `--background` | `--background` |
| Chữ chính | `#133a66` | `--co-ink` | `--text` | `--text` |
| Chữ phụ | `#3f5f80` | `--co-sub` | — | `--muted` |
| Tin nhân viên (nền / viền / chữ) | `#cdeaff` / `#8ecbf5` / `#0b2f57` | `--co-staff-*` | — | — |
| Viền | `#cde3f3` | `--co-line` | — | `--border` |
| Thành công (chữ / nền) | `#0b6b38` / `#e6f6ed` | `--co-ok-*` | — | `--success*` |
| Cảnh báo (chữ / nền) | `#8a4b06` / `#fff4e0` | `--co-warn-*` | — | `--warning*` |
| Lỗi (chữ / nền) | `#a12a2a` / `#fdeeec` | `--co-danger*` | — | `--danger*` |

Mặt thẻ khác nhau: `--co-surface` là `#fbfdff`, còn `--surface` của widget là `#fff`.

## 3. Khi đổi theme

1. Đổi màu ở **cả 3 file**: `frontend/chatos/css/01-base.css`, `frontend/index.html`, `frontend/widget/widget.ts`.
2. Tìm thêm màu ghi thẳng, không qua biến: `#2f8f2f` (nút khi rê chuột), `#3d93db` và `#16408f` (dải màu), `#d6eeff` và `#b3defd` (dải màu bong bóng nhân viên), thẻ `theme-color`.
3. Build lại widget: `npm run build:widget`.
4. Kiểm tra: `npx tsc --noEmit -p .` và `npm test`.
5. Chạy `npm run dev`, mở http://localhost:3000, chụp màn hình máy tính và điện thoại.
6. Ghi theme vào mục 5.

## 4. Mẫu câu nhờ Claude

Chép, điền chỗ trong ngoặc rồi gửi:

```
Đọc docs/THEME.md rồi tạo theme "[tên theme]" cho ChatOS.
- Cảm hứng: [vd. Tết, đỏ – vàng, ấm áp / ảnh đính kèm]
- Màu chính: [mã màu, hoặc "Claude chọn"]
- Phạm vi: [hộp thư / widget / bill / tất cả]
Chỉ đổi màu và ảnh, giữ nguyên bố cục và chức năng. Chữ phải dễ đọc trên nền.
Cho tôi xem bảng màu trước, tôi đồng ý rồi mới giao Codex sửa.
Làm đủ các bước ở mục 3, xong thì ghi vào mục 5.
```

## 5. Danh sách theme

| Theme | Màu chính | Nút | Nền | Ảnh | Trạng thái |
|---|---|---|---|---|---|
| Trời xanh – lá xanh | `#1a4fae` | `#3ba33a` | `#eaf5fd` | `chatos-yours-hearth.png`, `bill-christmas.png` | Đang dùng |
