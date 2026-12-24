# Làm việc nhóm trên ChatOS

Nhóm có nhiều người cùng sửa backend và frontend. Mục tiêu là không giẫm lên code của nhau và không làm hỏng web thật.

## 1. Lần đầu lấy code sau khi sắp xếp lại (22/12/2026)

Ngày 22/12/2026 dự án được chuyển sang 2 thư mục `backend/` và `frontend/`:

| Trước | Bây giờ |
|---|---|
| `src/` | `backend/src/` |
| `tests/` | `backend/tests/` |
| `supabase/` | `backend/supabase/` |
| `index.html` | `frontend/index.html` |
| `public/chatos.js` (một file 1.919 dòng) | `frontend/chatos/js/*.js` (26 file theo từng phần màn hình) |
| `public/chatos.css` | `frontend/chatos/css/*.css` (11 file) |
| `src/widget.ts` | `frontend/widget/widget.ts` |
| `public/` (logo, cờ, widget.js) | `frontend/public/` |
| `src/gateway/fnb.ts` | `backend/src/gateway/composite-routes.ts` |

Ngoài ra toàn bộ code được căn lề lại bằng Prettier.

**Nếu bạn KHÔNG có code đang sửa dở:**

```bash
git checkout main
git pull
npm install
```

**Nếu bạn ĐANG có code sửa dở:**
1. Lưu lại thay đổi của bạn: `git stash`, hoặc commit vào nhánh riêng.
2. Chạy `git pull` rồi `npm install`.
3. Lấy lại thay đổi: `git stash pop`, hoặc `git merge main` vào nhánh của bạn.

Git thường tự nhận ra file đã đổi chỗ. Nếu bị xung đột:
- **File backend** (`src/…`): mở file cùng tên trong `backend/src/…` và sửa lại đúng chỗ đó.
- **`chatos.js` / `chatos.css`**: file cũ không còn nữa.
  - Tìm đoạn mình đã sửa trong [CAU-TRUC-DU-AN.md](CAU-TRUC-DU-AN.md) mục 2 hoặc bằng tìm kiếm (`Ctrl+Shift+F` trong VS Code).
  - Chép thay đổi sang file nhỏ tương ứng.
- **Chỉ khác về căn lề**: chạy `npm run format` sau khi gộp, rồi kiểm tra lại.

## 2. Mỗi lần làm một việc

```bash
git checkout main && git pull         # lấy code mới nhất
git checkout -b ten/viec-can-lam      # ví dụ: thanh/sua-tab-mon
npm run dev                           # http://localhost:3000, đăng nhập username + password
# ... sửa code ...
npm run format                        # căn lề code
npx tsc --noEmit -p .                 # kiểm tra kiểu: phải không có lỗi
npm test                              # chạy toàn bộ test: phải qua hết
git add <file đã sửa>
git commit -m "Sửa tab Món: ..."
git push -u origin ten/viec-can-lam
```

Sau đó mở Pull Request trên GitHub để người khác xem trước khi gộp vào `main`.

**Không đưa code thẳng vào `main`.** Sau khi gộp vào `main`, GitHub Actions chạy lại CI; nếu toàn bộ bước đạt và secret `RENDER_DEPLOY_HOOK_URL` đã cấu hình, workflow mới gọi Render deploy hook. Nếu chưa có secret, workflow không tự deploy.

## 3. Chia việc để không giẫm chân nhau

- **Frontend** chủ yếu sửa trong `frontend/chatos/js/` và `frontend/chatos/css/`.
  - Mỗi file là một phần màn hình, nên hai người làm hai phần khác nhau sẽ ít khi xung đột.
- **Backend** chủ yếu sửa trong `backend/src/svc/<service>/`.
  - Nên chia việc theo service: một người lo order + payment, một người lo inbox, …
- **Đổi API** (đường dẫn, dữ liệu gửi / nhận):
  - Cập nhật [API-CONTRACT.md](API-CONTRACT.md) và [openapi.yaml](openapi.yaml) trong cùng Pull Request.
  - Báo người làm frontend.
- **Đổi database:**
  - Luôn tạo migration mới `backend/supabase/migrations/00NN_ten.sql` và thêm tên vào `backend/src/db.ts`.
  - **Không sửa migration cũ**, vì web thật đã chạy nó rồi.
  - Hai người cùng tạo migration thì thống nhất số thứ tự trước.
  - Cập nhật [DATABASE.md](DATABASE.md).

## 4. Luật code

- **Service khác chỉ được import qua `index.ts`** của service đó.
  - Mỗi service chỉ đọc / ghi bảng trong schema của mình (`svc_<tên>`).
  - Test `backend/tests/boundaries.test.ts` sẽ báo lỗi nếu vi phạm. Chi tiết: [MICROSERVICES.md](MICROSERVICES.md).
- **File mới phải có 1–3 dòng chú thích ở đầu**: file làm gì, thuộc service / màn hình nào.
- **Đặt tên rõ ràng**: theo việc file / hàm làm (`createOrder`, `09-delivery.js`), tránh tên chung chung như `utils`, `helper2`, `new`.
- **Frontend không dùng `import`.** Các file được ghép theo thứ tự tên (xem [CAU-TRUC-DU-AN.md](CAU-TRUC-DU-AN.md) mục 2).
  - Thêm file mới thì đặt số đúng chỗ.
  - Hiện chữ của khách bằng `textContent` / `el()`, không dùng `innerHTML`.
- **Sửa widget khách** (`frontend/widget/widget.ts`): chạy `npm run build:widget` và commit cả `frontend/public/widget.js`.
- **Không commit `.env`, `.data/`, khoá API, mật khẩu.** Khoá thật chỉ nhập trên Render (mục Environment).

## 5. Quy tắc của chủ quán cho AI và panel "Tích hợp ChatOS"

- Panel chỉ được điền khi nhân viên bấm "✦ Tích hợp". Không bao giờ tự điền.
- QR thanh toán chỉ gửi khi nhân viên tự bấm.
- AI không giảm giá, không bịa thông tin. Thiếu dữ liệu thì nói sẽ kiểm tra lại với quán.
- AI trả lời đúng câu khách hỏi trước. Chỉ hỏi tên / SĐT khi khách đã đặt.

Test tự động kiểm tra các quy tắc này. Test báo lỗi nghĩa là đã làm sai quy tắc: sửa code, đừng sửa test.

## 6. Lệnh hay dùng

| Lệnh | Tác dụng |
|---|---|
| `npm run dev` | Chạy local (cổng 3000), mặc định vẫn phải đăng nhập bằng username + password |
| `npm start` | Chạy như web thật (cần `DATABASE_URL` và `STAFF_TOKEN` riêng trong `.env`) |
| `npm test` | Chạy toàn bộ test |
| `npx vitest run backend/tests/fnb.test.ts` | Chạy một file test |
| `npx tsc --noEmit -p .` | Kiểm tra kiểu TypeScript |
| `npm run format` | Căn lề toàn bộ code |
| `npm run format:check` | Chỉ kiểm tra căn lề, không sửa |
| `npm run build:widget` | Build khung chat khách ra `frontend/public/widget.js` |

Tài khoản nhân viên ở mọi môi trường: đăng nhập bằng username + mật khẩu; tài khoản do quản trị viên cấp, không có đăng ký công khai. Chỉ bật demo bypass ở máy local bằng `CHATOS_DEV_BYPASS=1` khi thật sự cần chạy demo không đăng nhập.
