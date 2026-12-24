# Prompt làm theme Codex chuyển động (trời sáng) và panel trời đêm cho Claude

*Lưu 20/12/2026. Đây là plugin **Orca** tên "Claude & Codex Sky" (`local.codex-sky`), không phải giao diện web ChatOS. Cảnh trời đêm nằm trên ô nhập của Claude là thứ khác, xem [`PROMPT-THEME-CLAUDE.md`](../theme-claude/PROMPT-THEME-CLAUDE.md).*

## 1. Theme này làm gì

Một plugin, hai panel ở thanh bên phải của Orca. Mỗi panel chỉ theo dõi agent của mình trong workspace đang mở.

| Lúc | ☁ Codex · Trời sáng | ☆ Claude · Trời đêm |
|---|---|---|
| Rảnh | Trời xanh, mây bay, đám mây tím `>_` ngủ trên cỏ | Trăng, mây, sao, đồi, nhân vật cam ngủ |
| Đang làm | Mặt trời ô vuông có tia nắng, mây trắng bay, cây cam vàng | Trăng khuyết, mây xanh, sao, cây |
| Vừa xong | Cây tan đi trong 1,6 giây; mặt trời và mây ở lại | Cây tan đi trong 1,6 giây; trăng, mây và sao ở lại |
| Ăn mừng | Mặt trời tỏa nắng, hoa rơi, vườn hoa, nhân vật nhảy; **không có pháo hoa** | Pháo hoa, vườn hoa, nhân vật nhảy |
| Dòng ở dưới | ✦ Chúc mừng bạn đã hoàn thành! ✦ (nền tối, chữ nhiều màu) | ✦ Claude làm xong rồi, chúc mừng bạn! ✦ |
| Bị dừng hoặc lỗi | Cảnh tan đi, không ăn mừng | Cảnh tan đi, không ăn mừng |

| Ảnh | File |
|---|---|
| Mẫu trời sáng | [`mau-troi-sang.png`](mau-troi-sang.png) |
| Mẫu nhân vật Codex | [`mau-nhan-vat-codex.png`](mau-nhan-vat-codex.png) |
| Mẫu dòng chúc mừng | [`mau-dong-chuc-mung.png`](mau-dong-chuc-mung.png) |
| Kết quả: Codex đang làm | [`ket-qua-codex-dang-lam.png`](ket-qua-codex-dang-lam.png) |
| Kết quả: Codex làm xong | [`ket-qua-codex-xong.png`](ket-qua-codex-xong.png) |
| Kết quả: Claude đang làm | [`ket-qua-claude-dang-lam.png`](ket-qua-claude-dang-lam.png) |
| Kết quả: Claude làm xong | [`ket-qua-claude-xong.png`](ket-qua-claude-xong.png) |

## 2. Cách dùng

- **Mở:** bấm ☁ (Codex) hoặc ☆ (Claude) ở thanh bên phải của Orca. Mỗi lúc chỉ hiện được một panel.
- **Mở bằng lệnh:** `orca plugin open local.codex-sky --panel day` (Codex) hoặc `--panel sky` (Claude).
- **Tắt / bật:** `orca plugin disable local.codex-sky` / `orca plugin enable local.codex-sky`.
- **Màu terminal:** plugin kèm bảng màu "Pixel Night", tự chọn trong cài đặt Orca nếu thích.
- **Dùng lâu dài:** từ 20/12/2026 plugin được cài chính thức (không còn nạp kiểu dev). Orca giữ bản sao riêng trong thư mục dữ liệu người dùng `AppData\Roaming\orca\plugins\local.codex-sky`, nằm ngoài chỗ cài app.
- Bản gốc để sửa: `C:\Users\PC\.orca\codex-sky`, **đừng xoá thư mục này**. Bản lưu: `docs/theme-codex/codex-sky/`.
- Sau khi cập nhật Orca mà không thấy panel: chạy `orca plugin list`. Chưa bật hoặc chờ duyệt thì chạy `orca plugin enable local.codex-sky`; không có trong danh sách thì cài lại như dưới đây.

**Cài lại khi đổi máy hoặc mất plugin:**

1. Chép `docs/theme-codex/codex-sky/` vào `C:\Users\PC\.orca\`.
2. Chạy `orca plugin install C:/Users/PC/.orca/codex-sky`. Orca in ra danh sách quyền và một mã duyệt.
3. Đọc quyền, đồng ý thì chạy lại lệnh trên kèm `--approve <mã>`.

Plugin chỉ xin hai quyền đọc: thông tin workspace và trạng thái agent.

## 3. Prompt làm lại từ đầu

```
Làm một plugin Orca tên "codex-sky" có hai panel HTML ở thanh bên phải.
Đọc docs/theme-codex/PROMPT-THEME-CODEX.md, xem ảnh trong docs/theme-codex/ và chạy
"orca skills get orca-plugin-authoring" trước.

1. HAI PANEL: "Codex · Trời sáng" chỉ theo dõi Codex, "Claude · Trời đêm" chỉ theo dõi
   Claude, trong workspace đang mở. Dùng chung một file vẽ.
2. CODEX ĐANG LÀM: giống ảnh mau-troi-sang.png. Nền xanh nhạt ngả kem, mặt trời ô vuông
   viền cam có tia nắng xoay rất chậm, một đám mây nằm sau mặt trời, cây pixel cam vàng
   ở góc dưới. Mây trắng trong, kẻ ô vuông.
3. MÂY BAY ở mọi cảnh của Codex, cùng tốc độ, khác độ cao, tách rời nhau,
   không dồn thành một cụm, bay liền mạch khi đổi cảnh.
4. CODEX LÀM XONG: mặt trời ở lại, to lên và tỏa nắng vàng khắp trời. Hoa nhiều màu rơi nhẹ
   và một vườn hoa. KHÔNG có pháo hoa. Nhân vật nhảy thẳng lên xuống. Dưới cùng một dòng
   "✦ Chúc mừng bạn đã hoàn thành! ✦" giống ảnh mau-dong-chuc-mung.png, không có bong bóng.
5. NHÂN VẬT CODEX: dùng đúng ảnh mau-nhan-vat-codex.png. Lúc rảnh thì ngủ, có chữ z bay lên.
6. PANEL CLAUDE: trời đêm pixel có trăng, mây, sao ở MỌI cảnh, giữ nguyên chỗ khi đổi cảnh.
   Xong thì ăn mừng bằng pháo hoa và vườn hoa. Nhân vật cam.
7. Xuất hiện là đủ cảnh ngay. Bị dừng hoặc lỗi thì tan đi, không ăn mừng.
8. THEO ĐÚNG AGENT: dùng mainAgent.state trong sự kiện agent.status.changed, không dùng
   trạng thái cả phiên, để còn lệnh chạy nền (npm run dev) thì làm xong vẫn ăn mừng.
9. MƯỢT, KHÔNG LAG: vẽ sẵn mọi hình một lần, mỗi khung chỉ dán lại. 60 hình/giây,
   mỗi khung dưới 16 ms. Máy bật giảm chuyển động thì đứng yên.

Chỉ xin quyền workspace:read và agent:read. Cho tôi xem danh sách quyền và hỏi tôi trước khi
duyệt. Dựng ảnh mọi trạng thái, rồi thử với Codex thật bằng một việc chỉ trả lời chữ.
```

## 4. Prompt sửa theme đang có

```
Sửa plugin ở C:\Users\PC\.orca\codex-sky, phần của [Codex / Claude].
Muốn đổi: [vd. mây bay nhanh hơn / thêm chim bay / đổi dòng chúc mừng]
Giữ nguyên các phần khác. Sao lưu trước, dựng ảnh kiểm tra, chạy `orca plugin update local.codex-sky`
để Orca nhận bản mới, rồi chép cả vào docs/theme-codex/codex-sky/.
```

## 5. Chỗ chỉnh nhanh trong code

Tất cả ở `panel/sky.js`, trừ khi ghi khác:

| Muốn đổi | Tên trong code | Đang là |
|---|---|---|
| Màu trời sáng | `dayBackdrop` | `#b4ddff` → `#cfe8fb` → `#e9f3f8` → `#fcf8ec` |
| Màu trời đêm | `night` trong `build` | `#090d3a` → `#18206a` → `#3542a0` |
| Mây Codex: hình, độ cao, độ rõ | `dayClouds` | 5 đám (1 đám sau mặt trời) |
| Tốc độ mây Codex | số `2200` trong `drawDayClouds` | 2,2 giây mỗi ô; nhỏ hơn là nhanh hơn |
| Tia nắng xoay | số `45000` trong `drawRays` | lớn hơn là chậm hơn |
| Nắng tỏa ra | số `3200` trong `drawSunshine` | 3,2 giây |
| Hoa rơi | vòng lặp trong `drawSunshine` | 12 bông, 13 giây mỗi lượt |
| Pháo hoa của Claude | `BURSTS` / `LOOP` | 10 chùm mỗi 7,2 giây |
| Màu hoa và pháo hoa | `COLORS` | 7 màu cho mỗi panel |
| Nhảy nhanh / cao | số `1100` và `heroSize * 4` trong `drawParty` | 1,1 giây / 4 ô |
| Nhân vật Codex | `panel/codex.png` | ảnh 200×200, nền trong suốt |
| Chữ thông báo | `TEXT` | xem mục 1 |
| Kiểu dòng chúc mừng | `#say.cheer` trong `panel/codex.html` | nền `#14141f`, chữ vàng → tím |
| Thời gian tan | `OUT_MS` | 1600 ms |

Sửa xong chạy `orca plugin update local.codex-sky` để Orca chép bản mới. Không thêm quyền thì không phải duyệt lại.

## 6. Điều đã rút ra

- Codex không có mod như Claude Code nên không gắn cảnh vào khung chat được. Panel của Orca là cách thay thế, và vẽ được hình thật nên nét hơn.
- Panel phải đang mở mới thấy cảnh.
- Mây bay khác tốc độ thì sớm muộn cũng dồn lại. Cho cùng tốc độ và khác độ cao thì luôn tách rời.
- Khi thử, chạy `orca agent launch` từ thư mục dự án; đứng ở thư mục khác sẽ báo `selector_not_found`.
- **Lỗi đã gặp: Claude xong mà panel vẫn ở trời đêm.** Do còn lệnh chạy nền ("1 shell still running") nên Orca vẫn báo cả phiên đang bận. Đã sửa: panel nhớ trạng thái riêng của agent (`own` trong `sky.js`), đã thử đúng trên phiên Claude thật.
- Còn hạn chế: nếu mở panel khi agent đã xong nhưng còn lệnh chạy nền, panel có thể hiện "đang làm" cho tới lượt kế tiếp, vì lúc mới mở Orca chỉ cho biết trạng thái cả phiên.
- Mỗi lúc thanh bên phải chỉ hiện một panel: ☆ Claude hoặc ☁ Codex.
- Chưa thử với agent thật: bấm dừng giữa chừng và lúc agent chờ trả lời.
