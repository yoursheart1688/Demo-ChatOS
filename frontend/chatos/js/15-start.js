// Khởi động trang: bản chạy thử làm lại demo, rồi tải danh sách chat và kết nối trực tiếp.
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js theo thứ tự tên.

// Bản chạy thử: F5 / mở lại trang = làm lại demo — 5 chat mẫu ban đầu, panel trợ lý AI và khung đặt món trống.
// Chạy trước widget.js nên khung đặt món cũng bắt đầu cuộc chat mới.
let resetDemo = null;
if (DEV) {
  try {
    for (const k of Object.keys(localStorage))
      if (k.startsWith('chatos.cart.') || k === 'hostia_conversation' || k === 'hostia_external')
        localStorage.removeItem(k);
  } catch {
    /* bộ nhớ trình duyệt bị chặn */
  }
  if (state.token) resetDemo = api('/api/v1/inbox/dev/reset', { method: 'POST', body: '{}' }).catch(() => {});
}
async function start() {
  renderList();
  await resetDemo;
  resetDemo = null;
  info.loadShop();
  loadList();
  connect();
  showMe();
}
if (state.token) start();
else showLogin();
// Desktop opens on the booking assistant; phones start on the list.
if (window.matchMedia('(min-width: 761px)').matches) root.classList.add('open');
