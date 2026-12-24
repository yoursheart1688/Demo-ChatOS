// Bản chạy thử: giả lập khách nhắn từ các kênh.
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js theo thứ tự tên.
// ---------- dev simulator ----------
const SIM = [
  ['messenger', 'Hoàng Yến', 'Quán còn bàn cho 4 người tối nay lúc 7h không ạ?'],
  ['instagram', 'Bảo Ngọc', 'Cho mình xem thực đơn với ạ'],
  ['zalo', 'Đức Anh', 'Cho mình 2 phở bò tái với 1 trà đào giao tận nơi nhé'],
  ['messenger', 'Thu Trang', 'Quán mở cửa mấy giờ vậy?'],
  ['zalo', 'Minh Khôi', 'Đơn của mình giao tới đâu rồi ạ?'],
  ['instagram', 'Gia Hân', 'Có giảm giá cho đơn lớn không ạ? 🥰'],
];
async function simulate() {
  const [channel, name, text] = SIM[Math.floor(Math.random() * SIM.length)];
  try {
    await api('/api/v1/inbox/dev/simulate', {
      method: 'POST',
      body: JSON.stringify({
        channel,
        sender_name: name,
        text,
        external_user_id: 'sim-' + channel + '-' + name.toLowerCase().replace(/\s+/g, '-'),
      }),
    });
  } catch (e) {
    status.hidden = false;
    status.textContent = 'Giả lập lỗi: ' + e.message;
  }
}
