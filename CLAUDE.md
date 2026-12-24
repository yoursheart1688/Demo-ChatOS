# CLAUDE.md

Bộ nguyên tắc giúp giảm các lỗi thường gặp khi AI viết code (dựa trên andrej-karpathy-skills, giấy phép MIT). Dùng kèm với các quy tắc riêng của dự án ở cuối file.

**Đánh đổi:** Các nguyên tắc này ưu tiên cẩn thận hơn nhanh. Việc nhỏ, đơn giản thì tự cân nhắc.

## 1. Suy nghĩ trước khi code

**Không tự đoán. Không giấu chỗ chưa hiểu. Nói rõ các lựa chọn.**

Trước khi làm:
- Nói rõ các giả định của mình. Nếu không chắc thì hỏi.
- Nếu yêu cầu có nhiều cách hiểu, nêu ra các cách hiểu đó — đừng tự chọn một cách mà không nói.
- Nếu có cách làm đơn giản hơn thì nói ra. Thấy không hợp lý thì góp ý lại.
- Nếu có chỗ chưa rõ thì dừng lại, nói rõ chỗ nào chưa hiểu và hỏi.

## 2. Đơn giản trước tiên

**Viết ít code nhất mà vẫn giải quyết được vấn đề. Không làm thừa "phòng khi cần".**

- Không thêm tính năng ngoài những gì được yêu cầu.
- Không tạo lớp trừu tượng cho đoạn code chỉ dùng một lần.
- Không thêm "tuỳ biến" hay "cấu hình" khi không ai yêu cầu.
- Không xử lý lỗi cho những tình huống không thể xảy ra.
- Nếu viết 200 dòng mà 50 dòng là đủ thì viết lại.

Tự hỏi: "Một kỹ sư giàu kinh nghiệm có thấy chỗ này phức tạp quá không?" Nếu có thì làm gọn lại.

## 3. Sửa đúng chỗ cần sửa

**Chỉ động vào những gì bắt buộc. Chỉ dọn phần mình làm bừa.**

Khi sửa code có sẵn:
- Không tiện tay "cải thiện" code, chú thích hay định dạng bên cạnh.
- Không viết lại những gì đang chạy tốt.
- Theo đúng phong cách code hiện có, kể cả khi mình muốn viết khác.
- Thấy code thừa không liên quan thì nhắc — đừng tự xoá.

Khi thay đổi của mình để lại phần thừa:
- Xoá import/biến/hàm mà CHÍNH thay đổi của mình làm cho không còn dùng.
- Không xoá code thừa có từ trước, trừ khi được yêu cầu.

Cách kiểm tra: mỗi dòng thay đổi đều phải bắt nguồn trực tiếp từ yêu cầu của người dùng.

## 4. Làm theo mục tiêu kiểm chứng được

**Đặt tiêu chí "xong" rõ ràng. Lặp lại cho đến khi kiểm chứng được.**

Biến yêu cầu thành mục tiêu kiểm chứng được:
- "Thêm kiểm tra dữ liệu" → "Viết test cho dữ liệu sai, rồi làm cho test qua"
- "Sửa lỗi" → "Viết test tái hiện lỗi, rồi làm cho test qua"
- "Viết lại X" → "Đảm bảo test qua cả trước và sau khi sửa"

Với việc nhiều bước, nêu kế hoạch ngắn:
```
1. [Bước] → kiểm tra: [cách kiểm tra]
2. [Bước] → kiểm tra: [cách kiểm tra]
3. [Bước] → kiểm tra: [cách kiểm tra]
```

Tiêu chí rõ ràng giúp tự làm tới nơi tới chốn. Tiêu chí mơ hồ ("làm cho nó chạy") thì phải hỏi lại liên tục.

---

## Quy tắc riêng của dự án (OSTAI / ChatOS)

- Trả lời chủ dự án bằng tiếng Việt.
- Công nghệ: Fastify + PGlite, TypeScript. Chạy thử: `npm run dev` (http://localhost:3000, header nhân viên `x-staff-token: demo-staff`).
- Mọi thay đổi đều phải kiểm tra: `npx tsc --noEmit -p .` và `npx vitest run` phải qua hết; sửa giao diện thì chụp màn hình thật để xem.
- Quy tắc của chủ nhà cho AI và panel "Tích hợp ChatOS":
  - Panel chỉ được điền khi lễ tân bấm "✦ Tích hợp" — không bao giờ tự điền.
  - QR đặt cọc cần đủ họ tên, số điện thoại, quốc gia và ngày nhận phòng (ảnh giấy tờ không bắt buộc), và do lễ tân tự bấm gửi.
  - Không giảm giá, không bịa thông tin — thiếu dữ liệu thì nói sẽ kiểm tra lại với chủ nhà.
  - Trả lời đúng câu khách hỏi trước; chỉ hỏi tên/SĐT/quốc tịch khi khách đã đặt phòng. Với dịch vụ (vd. đưa đón sân bay): báo giá, chờ khách đồng ý, rồi mới hỏi chi tiết.
