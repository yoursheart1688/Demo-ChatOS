# Prompt làm theme Claude chuyển động (trời đêm + pháo hoa)

*Lưu 19/12/2026. Đây là theme của **Claude Code trong Orca** (mod `sky-garden`), không phải giao diện web ChatOS. Theme web xem [`THEME.md`](../THEME.md).*

## 1. Theme này làm gì

| Lúc | Hiện ra |
|---|---|
| Claude đang làm | Trời đêm pixel full bề ngang phía trên ô nhập, hiện đủ ngay, màu trong và sắc nét: trăng, mây trôi, sao nhấp nháy, cây |
| Vừa làm xong | Cảnh trời tan thành sao trong khoảng 1,2 giây |
| Ăn mừng | Một cụm nhỏ gọn ở giữa: nhân vật cam nhún nhảy giữa pháo hoa hai màu và vườn hoa nhiều màu; gửi tin mới thì tan thành đốm sáng trong 0,6 giây |
| Bấm dừng hoặc lỗi | Cảnh trời tan đi, không ăn mừng |

| Ảnh | File |
|---|---|
| Mẫu nhân vật | [`mau-nhan-vat.png`](mau-nhan-vat.png) |
| Mẫu trời đêm | [`mau-troi-dem.png`](mau-troi-dem.png) |
| Kết quả: trời đêm | [`ket-qua.png`](ket-qua.png) |
| Kết quả: ăn mừng | [`ket-qua-an-mung.png`](ket-qua-an-mung.png) |

## 2. Cách dùng

- Mod cài ở `C:\Users\PC\.claude\skills\sky-garden`. Đặt ở đây thì phiên Claude nào cũng tự có, và tắt hay cập nhật app Orca không đụng tới thư mục này.
- Chưa thấy hiện: gõ `/reload-plugins` hoặc mở phiên Claude mới.
- Tắt / bật cảnh trời: gõ `/sky`.
- Gỡ hẳn: xoá thư mục `sky-garden` ở trên.
- Code theme lưu kèm dự án ở `docs/theme-claude/sky-garden/`. Đổi máy hoặc mất theme: chép cả thư mục này vào `C:\Users\PC\.claude\skills\` rồi gõ `/reload-plugins`.

## 3. Prompt làm lại từ đầu

Gửi kèm 2 ảnh mẫu ở mục 1:

```
Làm một mod Claude Code tên "sky-garden", dùng trong terminal của Orca.
Đọc docs/theme-claude/PROMPT-THEME-CLAUDE.md và xem ảnh trong docs/theme-claude/ trước.

1. ĐANG LÀM: từ lúc Claude bắt đầu đến khi xong, hiện cảnh trời đêm giống ảnh
   mau-troi-dem.png ngay trên ô nhập. Nền xanh navy chuyển sắc, trăng pixel viền kem
   có quầng sáng, mây ô vuông trôi, sao trắng sáng mờ dần, cây pixel. Màu phải trong và rõ,
   cạnh sắc nét, không mờ. Full bề ngang. Xuất hiện là đủ cảnh ngay.
2. LÀM XONG: các ô pixel tan thành sao rồi mờ hẳn trong khoảng 1 giây.
3. ĂN MỪNG: nhân vật giống ảnh mau-nhan-vat.png nhảy lên nhảy xuống, không giơ tay,
   không lắc ngang. Nhân vật nhỏ, cả cụm gọn khoảng 64 cột ở giữa, cao 8 dòng. Hai bên là
   pháo hoa hai màu, vườn hoa nhiều màu, vài cánh hoa rơi chậm,
   không che nhân vật. Có dòng "Chúc mừng bạn đã hoàn thành!".
   DỊU MẮT: không chớp trắng, không nhấp nháy, không quá nhiều pháo cùng lúc.
   Chạy liên tục đến khi tôi gửi tin mới thì tan thành đốm sáng
   khoảng 0,6 giây; lượt mới bắt đầu thì trời đêm hiện thẳng, không hiệu ứng.
   Không làm chậm việc gửi tin.
4. PHÁO HOA NHƯ THẬT: tên lửa bay lên chậm dần và để lại vệt khói; nổ bung nhanh rồi
   chậm lại; tia lửa bị trọng lực kéo rơi, có đuôi và mờ dần.
5. TÔI BẤM DỪNG HOẶC BỊ LỖI: cảnh trời vẫn tan đi, không ăn mừng, không bị kẹt lại.
6. Agent con không được bật cảnh hay ăn mừng. Lúc rảnh thì không vẽ gì, không chạy ngầm.
7. Có lệnh /sky để tắt và bật cảnh trời.
8. Không tràn chữ ở terminal rộng 30, 80, 160 và 240 cột. Chữ không đổi màu quá nhanh.
9. MƯỢT, KHÔNG LAG: vẽ bằng một Raster và cập nhật bằng $.ui.blit, không ghi $.state từng
   khung. Tính vị trí theo thời gian thực, không đếm nhịp. Nhân vật nhảy từng nửa dòng.
   Phần đứng yên chỉ tính một lần. 15 khung/giây khi ăn mừng và tan, 5 cho trời đêm.

Kiểm tra: plugin validate, type-check và test phải qua hết. Dựng ảnh xem trước cho tôi.
Cài vào C:\Users\PC\.claude\skills\sky-garden. Đã có bản cũ thì sao lưu trước.
```

## 4. Prompt sửa theme đang có

```
Sửa mod sky-garden ở C:\Users\PC\.claude\skills\sky-garden.
Muốn đổi: [vd. đổi nhân vật theo ảnh đính kèm / cảnh tuyết rơi / pháo hoa ít hơn]
Giữ nguyên các phần khác. Sao lưu trước, chạy test, dựng ảnh cho tôi xem rồi mới cài.
```

Vài câu ngắn để thay vào "Muốn đổi":

- Đổi cảnh trời đêm thành [biển đêm / hoa anh đào / Tết / Giáng Sinh].
- Cho màn ăn mừng tự tắt sau [10] giây.
- Đổi dòng chúc mừng thành "[câu của bạn]".
- Nhân vật nhảy [cao hơn / chậm hơn].

## 5. Chỗ chỉnh nhanh trong code

Hình vẽ ở `hooks/scene.ts`, nhịp chạy và chuyển cảnh ở `hooks/register.tsx`:

| Muốn đổi | Tên trong code | Đang là |
|---|---|---|
| Màu nhân vật | `ORANGE` (scene) | `#e07b5a` |
| Dáng nhân vật | `SPRITE` (scene) | 1 dáng |
| Nhảy nhanh / cao | `JUMP_MS` / `JUMP` (scene) | 1000 ms / 4 nửa dòng |
| Pháo hoa: vị trí, màu, số chùm | `BURSTS` (scene) | 14 chùm mỗi vòng 6,4 giây |
| Hoa / màu hoa / cánh hoa rơi | `FLOWERS` / `BLOOMS` / `PETALS` (scene) | 16 bông / 7 màu / 6 cánh |
| Bề ngang cụm ăn mừng | `PARTY_W` (scene) | 64 cột |
| Dòng chúc mừng | `text` trong `drawParty` (scene) | Chúc mừng bạn đã hoàn thành! |
| Màu trời trên / dưới / mặt đất | `SKY_TOP` / `SKY_LOW` / `GROUND` (scene) | `#0b1044` / `#26317f` / `#080c2c` |
| Tốc độ mây | `CLOUDS`, số `ms` (scene) | 3000–5000 ms mỗi cột |
| Chiều cao hai cảnh | `ROWS` (scene) | 8 dòng |
| Thời gian tan: trời / ăn mừng | `SKY_OUT_MS` / `PARTY_OUT_MS` (scene) | 1200 / 600 ms |
| Khung hình: trời / ăn mừng | `SKY_MS` / `FAST_MS` (register) | 200 / 66 ms mỗi khung |

## 6. Điều đã rút ra

- Claude trong Orca chạy kiểu terminal: cảnh chỉ là một dải trên ô nhập, không phủ được cả cửa sổ như app Claude trên máy tính.
- Mod để trong thư mục riêng của một phiên thì sang phiên mới sẽ mất. Phải cài vào `.claude\skills\`.
- Mod chỉ chạy trong Claude Code. Codex dùng plugin Orca riêng, xem [`PROMPT-THEME-CODEX.md`](../theme-codex/PROMPT-THEME-CODEX.md).
- Máy không có Python: dặn dùng Node khi cần chạy script.
