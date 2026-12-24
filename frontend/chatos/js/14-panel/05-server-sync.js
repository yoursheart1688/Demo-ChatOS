// Panel phải "Tích Hợp ChatOS" — Đồng bộ với máy chủ: tải hồ sơ khách, đơn, đặt bàn; tự lưu khi nhân viên sửa.
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js/14-panel (bên trong hàm buildInfoPanel) theo thứ tự tên.
// ---- server sync ----
function applyProfile(p, force) {
  const d = data(p.conversation_id);
  if (!force && !d.integrated && !p.integrated_at) return; // chưa từng tích hợp: panel để trống
  d.integrated = true;
  const focused = document.activeElement;
  if (p.full_name != null && focused !== nameField.control) d.name = p.full_name;
  if (p.phone != null && focused !== phoneField.control) d.phone = p.phone;
  if (p.notes != null && focused !== notesInput) d.notes = p.notes;
  if (p.address != null && focused !== addressField.control) d.address = p.address;
  if (p.country) d.country = String(p.country).toUpperCase();
  d.filledBy = p.filled_by || {};
  d.remote = true;
  if (p.conversation_id === currentId) render();
}
// Owner rule: the form is filled only when staff press "✦ Tích hợp" (or after they already did in this view).
async function loadProfile(id) {
  try {
    applyProfile({ conversation_id: id, ...(await api(base(id) + '/profile')) }, true);
  } catch {
    /* backend not ready */
  }
}
async function loadFnb(id) {
  // đơn gần nhất đã huỷ → coi như chưa có đơn (khung đặt món / shipper để trống)
  try {
    const r = await api(base(id) + '/fnb');
    data(id).order = r.order && r.order.status !== 'cancelled' ? r.order : null;
    data(id).booking = r.booking && r.booking.status !== 'cancelled' ? r.booking : null;
  } catch {
    /* none yet */
  }
  if (id === currentId) render();
}
async function loadRemote(id) {
  // đã từng bấm "✦ Tích hợp" (mốc lưu trên máy chủ) → luôn hiện lại dữ liệu đã điền, kể cả sau khi tải lại trang
  try {
    const p = await api(base(id) + '/profile');
    if (p.integrated_at || data(id).integrated) applyProfile({ conversation_id: id, ...p }, true);
    else {
      // chưa tích hợp: vẫn hiện lại những gì NHÂN VIÊN đã tự gõ (đã lưu trên máy chủ) — phần AI chỉ hiện sau "✦ Tích hợp"
      const d = data(id),
        by = p.filled_by || {},
        staff = (k) => by[k] === 'staff' && p[k] != null && p[k] !== '';
      if (staff('full_name')) d.name = p.full_name;
      if (staff('phone')) d.phone = p.phone;
      if (staff('address')) d.address = p.address;
      if (staff('country')) d.country = String(p.country).toUpperCase();
      if (p.notes) d.notes = p.notes; // ghi chú luôn do nhân viên viết
      d.filledBy = Object.fromEntries(Object.entries(by).filter(([, v]) => v === 'staff'));
    }
  } catch {
    /* backend not ready */
  }
  await loadFnb(id);
}
let saveTimer = null;
async function saveNow(id, keepalive) {
  const d = data(id);
  const p = await api(base(id) + '/profile', {
    method: 'PUT',
    keepalive: !!keepalive,
    body: JSON.stringify({
      full_name: d.name,
      phone: d.phone,
      country: d.country,
      address: d.address,
      notes: d.notes,
    }),
  });
  if (p && p.filled_by) d.filledBy = p.filled_by;
  return p;
}
function queueSave() {
  const id = currentId;
  if (!isConv(id)) return;
  clearTimeout(saveTimer);
  saveId = id;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveNow(id).catch((e) => say('Chưa lưu được thông tin: ' + e.message, true));
  }, 600);
}
// vừa gõ mà chuyển chat / đóng tab / tải lại trang: lưu ngay, không chờ 0,6 giây
let saveId = null;
function flushPending(keepalive) {
  if (!saveTimer || !saveId) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  saveNow(saveId, keepalive).catch(() => {});
}
window.addEventListener('pagehide', () => flushPending(true));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushPending(true);
});
