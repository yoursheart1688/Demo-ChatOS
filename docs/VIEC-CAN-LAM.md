# Việc cần làm — ChatOS (cập nhật 20/12/2026)

## 🐞 Lỗi & rủi ro đang mở (20/12/2026)

| # | Lỗi / rủi ro | Hậu quả | Cách xử lý đề xuất |
|---|---|---|---|
| L1 | **F5 xoá cả DB đang dùng** (`.data/pglite`) | Bản chạy thử dùng chung DB với dữ liệu thật đã cứu. F5 xoá hết chat thật. 8 chat test tạo ngày 19/12 đã bị xoá khi thử tính năng này; bản sao lưu gần nhất là `.data/pglite-backup-2026-12-19-truoc-8-chat` (trước khi tạo 8 chat đó). | ✅ **Không sửa — chủ dự án chốt 19/12:** đang test nhiều tính năng nên muốn F5 xoá và tạo chat mới. Chỉ xem lại khi cần giữ dữ liệu thật. |
| L2 | F5 xoá luôn **đơn / đặt bàn** tạo từ chat | Mất lịch sử đơn sau mỗi lần tải lại. | Giữ nếu muốn demo sạch; nếu cần giữ đơn thì bỏ bước xoá trong `resetInbox` (`backend/src/server.ts`). |
| L3 | F5 không xoá **ảnh/tệp khách gửi** trên ổ đĩa | Dòng trong DB mất nhưng file vẫn nằm ở `.data/media` → rác dồn dần (đã dọn tay 19/12). | Xoá file theo `storage_path` trước khi xoá chat. |
| L4 | Mở 2 tab, F5 ở một tab | Tab kia vẫn hiện chat cũ (đã bị xoá) tới khi tải lại. | Server phát sự kiện "inbox.reset" để mọi tab tải lại danh sách. |
| L5 | `npx vitest run` mặc định **báo lỗi 10–12 file** | `beforeAll` hết 10 giây do PGlite khởi tạo chậm khi chạy song song — không phải code hỏng. Phải chạy `--no-file-parallelism` (77/77 qua) hoặc `--hookTimeout 120000`. | ✅ **Đã xong 20/12:** dùng `npm test` (đã đặt sẵn chạy lần lượt từng file). Muốn nhanh hơn: chạy 3 cửa sổ với `npx vitest run --no-file-parallelism --shard=1/3`, `2/3`, `3/3` (85/85 qua). |
| L6 | **PGlite hỏng khi tắt server đột ngột** | Đã xảy ra 4/12 và 15/12. | Tắt bằng Ctrl+C; thêm sao lưu DB tự động. |
| L7 | Bảng phí ship (16.000đ 2 km đầu + 5.000đ/km) lấy từ trang tổng hợp | Có thể lệch giá Grab thật. | Kiểm lại trên app Grab, sửa `SHIP_PRICE` trong `backend/src/svc/shipping/maps.ts`. |
| L8 | QR đặt cọc chưa quét thử bằng app ngân hàng | Chưa chắc ra đúng MB 525662611 / số tiền / nội dung. | Tự quét 1 lần. |
| L10 | ~~`.env` chưa có khoá AI~~ | ✅ **Đã xong 19/12:** đã điền `GEMINI_API_KEY`. Thử thật: "Phở bò bao nhiêu vậy?" → "Dạ phở bò tái có giá 65.000đ ạ." | — |
| L9 | ~~Code mới chỉ nằm trên máy này~~ | ✅ **Đã xong 20/12:** nhánh `chatos-cap-nhat-12-2026` đã đẩy lên GitHub. | Gộp vào `main` khi chủ dự án duyệt. |
| L11 | ~~Khung chat web không chống gửi dồn dập~~ | ✅ **Đã xong 21/12:** 30 tin/phút mỗi khách, 120 tin/phút mỗi IP. | — |
| L12 | Thu hồi / sửa tin chỉ có tác dụng với khung chat web | Tin đã gửi qua Messenger, Instagram, Zalo, Telegram vẫn còn bên khách; hai mục bị khoá và ghi lý do. | Tìm hiểu từng kênh có cho thu hồi / sửa qua API không rồi mới làm. |
| L13 | ~~Icon tab in chữ "ChatOST"~~ | ✅ **Đã xong 21/12:** đổi sang `frontend/public/brand/chatos-icon.png`, xoá `chatos-logo.png`. | — |

## ✅ Đã xong

| # | Việc | Kết quả |
|---|---|---|
| — | Menu ⋯ của tin nhắn (20/12) | Thu hồi, chỉnh sửa, xoá phía bạn. Migration `0029_message_actions.sql`, test `backend/tests/message-actions.test.ts`. Commit `ccff35e`. |
| — | Khách gửi tin liên tục (20/12) | Bỏ giới hạn 4 giây, gửi lần lượt đúng thứ tự. Commit `ccff35e`. |
| — | Tin nhân viên màu xanh trời nhạt (20/12) | `frontend/chatos/css/`. Commit `ccff35e`. |
| — | Panel Codex / Claude trong Orca (20/12) | Plugin "Claude & Codex Sky", xem `docs/theme-codex/PROMPT-THEME-CODEX.md`. Commit `86a956e`. |
| 2 | Cứu DB cũ | Đã sửa bằng `pg_resetwal`. DB chính `.data/pglite` giờ có **15 hội thoại, 122 tin nhắn, 15 hồ sơ khách** (dữ liệu tới 23:52 ngày 4/12/2026), đã nâng cấp lên migration 0023. |
| 3 | Lưu code hôm nay | Commit `8745a4d`, đã push lên nhánh **`fnb-local`** trên GitHub. |
| 4 | So sánh 2 hướng code | Xem mục "So sánh" bên dưới. |
| — | Xoá `.data` khỏi lịch sử git | `main` và `fnb-local` trên GitHub không còn commit nào chứa `.data`. |
| 1.1 | Chuyển repo sang Private | Theo ghi chú tại thời điểm cập nhật 20/12/2026: repo và 2 commit cũ trả 404 với người ngoài; cần xác minh lại trên GitHub khi cần. |
| — | Chuyển sửa bảo mật từ `main` | `backend/src/shared/security.ts`: so sánh token chống đo thời gian, ngày/giờ phải có thật, chặn tải file từ localhost/mạng nội bộ; ID sai định dạng trả 400 thay vì 500. Test: `backend/tests/security.test.ts` (59/59 qua). **Chưa commit.** |
| 1.2 | Gửi yêu cầu GitHub Support | Đã gửi (15/12/2026). Chờ GitHub phản hồi qua email. |
| — | Đổi nhánh chính | `main` trên GitHub = bản F&B (`cc08ccf`). Bản "modernize stack" cũ giữ ở nhánh `modernize-stack`. |
| — | Dọn file tạm | Đã xoá ~760MB file tạm; giữ 2 file backup lịch sử git. |
| — | Dọn project (19/12) | Xoá code khách sạn không còn dùng (`backend/src/services/availability.ts`, `reservations.ts`), `frontend/public/brand/chatos-logo.svg`, `debug.log`; xoá toàn bộ sao lưu DB, `.data/media`, `.data/private`, `.data/payment-cards` (chủ dự án chốt xoá hết — **dữ liệu thật đã cứu từ 4/12 không còn**). Gom 3 file ghi chú vào `docs/`. |

**Còn lại (khi muốn):**
- Khi GitHub Support xác nhận xong: xoá 2 file `.bundle` ở thư mục tạm (chúng chứa lịch sử cũ có `.data`).
- Xoá nhánh `fnb-local` trên GitHub nếu không cần (giờ giống hệt `main`).

`.data/` (không bị git theo dõi) giờ chỉ còn `pglite` — DB chạy thử (F5 xoá và tạo lại chat mẫu).

---

## ⚠️ Ghi chú lịch sử về sự cố GitHub (chưa xác minh hiện trạng)

> **Lưu ý rà soát 24/12/2026:** phần dưới là ghi chú cũ và mâu thuẫn với mục 1.1 ở phía trên. Mã nguồn trong ZIP không thể xác nhận quyền hiển thị repository hay trạng thái cache của GitHub. Không làm theo bước chuyển Private hoặc kết luận repository đang Public chỉ dựa trên ghi chú này; hãy kiểm tra trực tiếp mục Settings → General → Danger Zone và mở các commit bằng cửa sổ ẩn danh trước khi thao tác.

Tại thời điểm ghi chú cũ, repo `github.com/lethaidang/Orchestrated-Service-Tech` được ghi nhận là **đang công khai**, và người ghi chú cho rằng GitHub vẫn mở được 2 commit cũ có dữ liệu khách hàng:
`2ef6f8242cf9b60a58254119f45d2cb26afe169c` và `10d0c7cf4e1071272877288e75e42600b49b536e` (commit "refactor: modernize stack…").

### Các bước xử lý lịch sử (chỉ thực hiện sau khi đã xác minh)
1. Kiểm tra visibility thực tế tại https://github.com/lethaidang/Orchestrated-Service-Tech/settings.
2. Chỉ đổi visibility khi repository vẫn đang Public và chủ sở hữu quyết định cần chuyển Private.

### Yêu cầu GitHub xử lý cache (nếu xác minh vẫn còn dữ liệu nhạy cảm truy cập được)
1. Mở https://support.github.com/contact → chọn mục yêu cầu xoá dữ liệu nhạy cảm (remove sensitive data / cached views).
2. Dán nội dung sau:

```
Repository: lethaidang/Orchestrated-Service-Tech
I accidentally committed private customer data (uploaded images, payment card images,
and a database file) under the .data/ directory. I have rewritten history and
force-pushed so that no branch references these commits anymore.
Please remove the cached views and garbage-collect these unreachable commits:
- 2ef6f8242cf9b60a58254119f45d2cb26afe169c
- 10d0c7cf4e1071272877288e75e42600b49b536e
There are no forks and no pull requests.
```

### Nếu dữ liệu cá nhân thật đã từng bị truy cập công khai
Coi như ảnh đã có thể bị người khác tải trong thời gian repo công khai. Cân nhắc báo cho khách liên quan.

---

## So sánh 2 hướng code trên GitHub

| | `main` (commit 12/12 "modernize stack") | `fnb-local` (bản trên máy này) |
|---|---|---|
| Hướng sản phẩm | Vẫn dựa trên schema khách sạn (phòng, reservations), thêm cột F&B (`dining_time`) | F&B thật: thực đơn, đơn món, giao hàng + shipper, đặt bàn |
| Tính năng mới hôm nay | Không có | API chuyển AI ↔ nhân viên, đặt bàn tự ghim, "Khách đã đến" + ghi chú nội bộ, panel Đơn hàng 3 bước |
| Bảo mật | **Có nhiều sửa tốt**: kiểm chữ ký webhook PayOS, chặn tải file từ IP nội bộ (SSRF), kiểm đường dẫn file, kiểm UUID đầu vào (`backend/src/shared/security.ts`) | Chưa có các sửa này |
| Migration DB | Viết lại từ đầu (0001–0005) → **không dùng được với DB đang có** | 0001–0023, khớp DB đã cứu |
| Thư viện | Mới hơn (PGlite 0.6, TypeScript 7), dùng `bun.lock` | PGlite 0.3, `package-lock.json` |
| Test | 13 file test, chưa chạy kiểm | 14 file, **54/54 qua** |
| File rác | Còn `.backup-*`, `reports/`, ảnh `aistudio`, file `.tmp` | Đã dọn |

### Đề xuất
1. Lấy **`fnb-local` làm bản chính**: nó chạy được với DB thật, có đủ tính năng F&B và test đều qua.
2. **Chuyển các sửa bảo mật** từ `main` sang (`backend/src/shared/security.ts` và chỗ gọi nó) theo từng phần nhỏ, mỗi phần có test.
3. Sau đó đưa `fnb-local` thành `main` trên GitHub (cần bạn đồng ý vì sẽ thay `main`).
4. Chưa nâng PGlite lên 0.6: phải thử trên bản sao DB trước, vì đổi phiên bản có thể làm DB không mở được.

---

## Ghi chú khác
- Web chạy: `npm run dev` → http://localhost:3000 (mặc định đăng nhập bằng username + password; demo bypass local chỉ bật bằng `CHATOS_DEV_BYPASS=1`).
- Khi đưa lên server thật: điền `PUBLIC_BASE_URL`, `ALLOWED_ORIGIN`, đổi `STAFF_TOKEN`.
- Bản sao lưu lịch sử git trước khi xoá `.data` (giữ tới khi xong việc 1, rồi xoá):
  `C:\Users\PC\AppData\Local\Temp\claude\s\279428850027\scratchpad\repo-backup-before-purge.bundle`
  `C:\Users\PC\AppData\Local\Temp\claude\s\279428850027\scratchpad\github-main-before-purge.bundle`
