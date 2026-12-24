// Panel phải "Tích Hợp ChatOS" — Vẽ lại panel theo tab đang mở.
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js/14-panel (bên trong hàm buildInfoPanel) theo thứ tự tên.
// ---- render ----
function render() {
  const d = data();
  if (document.activeElement !== nameField.control) nameField.control.value = d.name;
  // số đã lưu (+84…) → mã quốc gia + phần số; chưa có số thì mã theo Quốc gia của khách
  const sp = splitPhone(d.phone, d.phoneCc || d.country);
  showCc(d.phone ? sp.cc : d.phoneCc || (DIAL[d.country] ? d.country : 'VN'));
  if (document.activeElement !== phoneField.control) phoneField.control.value = d.phone ? sp.local : '';
  if (document.activeElement !== notesInput) notesInput.value = d.notes || '';
  if (document.activeElement !== addressField.control) addressField.control.value = d.address || '';
  countryField.control.value = d.country;
  drawGuestHead(d);
  const conv = isConv(currentId);
  // lời nhắc ngắn: chỉ hiện khi chưa chọn chat, hoặc chat chưa từng bấm Tích hợp
  note.textContent = conv
    ? '✦ Bấm “Tích hợp” để AI đọc chat và điền thông tin khách.'
    : 'Chọn một cuộc chat ở danh sách để bắt đầu.';
  note.hidden = conv && !!d.integrated;
  if (!conv) {
    // chưa chọn chat: vẫn bấm được mọi tab, mỗi tab nhắc chọn chat (đơn / giao hàng / đặt bàn gắn với từng khách)
    for (const [box, chip, what] of [
      [orderBox, orderChip, 'lên món'],
      [shipBox, shipChip, 'tìm địa chỉ giao hàng'],
      [bookBox, bookChip, 'đặt bàn'],
    ]) {
      box.replaceChildren(
        el('p', 'co-fnb-hint', 'Chọn một cuộc chat khách ở danh sách bên trái để ' + what + '.'),
      );
      chip.textContent = '';
      chip.className = 'co-chip-status none';
    }
    drawTabs(d, false);
    return;
  }
  saveCart(currentId, d);
  drawOrder(d);
  drawShip(d);
  drawBooking(d);
  drawTabs(d, true);
}
// nút gọi API: khoá khi đang chạy, báo lỗi tiếng Việt từ máy chủ
async function act(button, fn, okText) {
  const id = currentId;
  if (button) button.disabled = true;
  try {
    await fn(id);
    if (okText) say(okText);
  } catch (e) {
    say(e.message, true);
  } finally {
    if (button) button.disabled = false;
    if (id === currentId) render();
  }
}
const line = (k, v, cls) => {
  const r = el('div', 'co-fnb-row' + (cls ? ' ' + cls : ''));
  r.append(el('span', null, k), el('strong', null, v));
  return r;
};
const smallField = (label, control) => {
  const w = el('label', 'co-field');
  w.append(el('span', 'co-label', label), control);
  return w;
};
const input = (attrs) => {
  const i = el('input', 'co-input');
  Object.assign(i, attrs);
  return i;
};
