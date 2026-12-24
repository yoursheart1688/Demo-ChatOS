// Panel phải "Tích Hợp ChatOS" — Sự kiện bấm / gõ trong panel.
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js/14-panel (bên trong hàm buildInfoPanel) theo thứ tự tên.
// ---- events ----
nameField.control.addEventListener('input', () => {
  const d = data();
  d.name = nameField.control.value;
  d.filledBy = { ...d.filledBy, full_name: 'staff' };
  drawGuestHead(d);
  queueSave();
});
phoneField.control.addEventListener('input', () => {
  const d = data();
  d.phone = joinPhone(ccSelect.value, phoneField.control.value);
  d.filledBy = { ...d.filledBy, phone: 'staff' };
  drawGuestHead(d);
  queueSave();
});
// gõ cả số quốc tế "+82 10…" vào ô số → khi rời ô, tự tách lại thành mã + số
phoneField.control.addEventListener('blur', () => {
  if (phoneField.control.value.trim().startsWith('+')) render();
});
function pickCc(cc) {
  const d = data();
  d.phoneCc = cc;
  showCc(cc);
  if (phoneField.control.value.trim()) {
    d.phone = joinPhone(cc, phoneField.control.value);
    d.filledBy = { ...d.filledBy, phone: 'staff' };
    queueSave();
  }
}
notesInput.addEventListener('input', () => {
  data().notes = notesInput.value;
  queueSave();
});
addressField.control.addEventListener('input', () => {
  const d = data();
  d.address = addressField.control.value;
  d.filledBy = { ...d.filledBy, address: 'staff' };
  drawGuestHead(d);
  queueSave();
});
countryField.control.addEventListener('change', () => {
  const d = data();
  d.country = countryField.control.value;
  d.filledBy = { ...d.filledBy, country: 'staff' };
  render();
  queueSave();
});
readBtn.addEventListener('click', () => analyze(currentId));
aiBtn.addEventListener('click', () => analyze(currentId));
handle.addEventListener('click', () => {
  root.classList.add('info-open');
  nameField.control.focus({ preventScroll: true });
});
closeBtn.addEventListener('click', () => {
  root.classList.remove('info-open');
  handle.focus({ preventScroll: true });
});

function show(id) {
  flushPending(); // lưu nốt phần vừa gõ ở chat trước
  if (isConv(id)) forget(id); // dựng lại form từ dữ liệu đã lưu trên máy chủ (loadRemote)
  currentId = id;
  say('');
  render();
  drawSummary();
  closeQuick();
  aiBtn.disabled = !isConv(id);
  moreBtn.disabled = !isConv(id);
  readBtn.disabled = !isConv(id);
  if (isConv(id)) loadRemote(id);
}
function forget(id) {
  forms.delete(id);
}
