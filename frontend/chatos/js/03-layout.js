// Dựng khung trang: cột trái (tìm kiếm, bộ lọc, danh sách chat, tài khoản), khung giữa (đầu chat, tin nhắn, ô soạn tin).
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js theo thứ tự tên.
// ---------- skeleton ----------
root.classList.add('co');
root.innerHTML = '';
const side = el('aside', 'co-side');
const top = el('div', 'co-top');
// Brand: chat-bubble mark + name + unread total
const title = el('div', 'co-title');
const mark = el('span', 'co-mark');
mark.setAttribute('aria-hidden', 'true');
mark.innerHTML =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H10l-4 4v-4H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M8.5 9h7M8.5 12h4"/></svg>';
title.append(mark, el('h2', null, 'ChatOS'));
const total = el('span', 'co-total', '0');
total.hidden = true;
total.setAttribute('aria-label', 'Tin chưa đọc');
title.append(total);
const search = el('label', 'co-search');
search.insertAdjacentHTML(
  'beforeend',
  '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>',
);
const searchInput = el('input');
searchInput.type = 'search';
searchInput.placeholder = 'Tìm cuộc trò chuyện…';
searchInput.setAttribute('aria-label', 'Tìm cuộc trò chuyện');
search.append(searchInput);
const chips = el('div', 'co-chips');
chips.setAttribute('role', 'toolbar');
chips.setAttribute('aria-label', 'Lọc theo kênh');
for (const [key, label] of FILTERS) {
  const b = el('button', 'co-chip');
  b.type = 'button';
  b.dataset.filter = key;
  b.setAttribute('aria-pressed', String(key === state.filter));
  if (key !== 'all' && key !== 'staff') b.append(el('i', 'co-dot ' + key));
  b.append(document.createTextNode(label));
  chips.append(b);
}
const note = el('p', 'co-note', 'Đang kết nối hộp thư…');
// "HỘP THƯ" section label + ⋯ menu (dev-only tools live here)
const boxHead = el('div', 'co-boxhead');
boxHead.append(el('span', null, 'HỘP THƯ'));
const boxMenu = el('details', 'co-actions co-boxmenu');
const boxSum = el('summary', null, '⋯');
boxSum.setAttribute('aria-label', 'Tuỳ chọn hộp thư');
boxSum.title = 'Tuỳ chọn';
const boxItems = el('div', 'co-menu');
boxItems.setAttribute('role', 'menu');
const reload = el('button', null, 'Tải lại danh sách');
reload.type = 'button';
reload.addEventListener('click', () => {
  boxMenu.open = false;
  loadList();
});
boxItems.append(reload);
if (DEV) {
  const sim = el('button', null, '＋ Giả lập tin nhắn khách');
  sim.type = 'button';
  sim.title = 'Chỉ có ở bản chạy thử: tạo một tin nhắn giả từ Messenger / Instagram / Zalo';
  sim.addEventListener('click', () => {
    boxMenu.open = false;
    simulate();
  });
  boxItems.append(sim);
}
const ownerQuestionsBtn = el('button', null, '❓ Câu cần chủ nhà trả lời');
ownerQuestionsBtn.type = 'button';
ownerQuestionsBtn.addEventListener('click', () => {
  boxMenu.open = false;
});
boxItems.prepend(ownerQuestionsBtn);
boxMenu.append(boxSum, boxItems);
boxHead.append(boxMenu);
top.append(title, search, chips, note, boxHead);
const list = el('ul', 'co-list');
list.setAttribute('role', 'listbox');
list.setAttribute('aria-label', 'Danh sách hội thoại');
list.tabIndex = 0;
// Footer: the signed-in staff account
const foot = el('div', 'co-foot');
const me = el('div', 'co-me', 'LT');
const meInfo = el('div', 'co-me-info');
meInfo.append(el('strong', null, 'Nhân viên'), el('small', null, 'Tài khoản nhân viên'));
const live = el('span', 'co-live');
live.title = 'Trạng thái kết nối trực tiếp';
const logoutBtn = el('button', 'co-logout', 'Đăng xuất');
logoutBtn.type = 'button';
logoutBtn.hidden = true;
logoutBtn.addEventListener('click', async () => {
  try {
    await fetch('/api/v1/auth/logout', { method: 'POST', headers: { 'x-staff-token': state.token } });
  } catch {
    /* mạng lỗi: vẫn xoá phiên ở máy */
  }
  state.token = '';
  writeKeep('chatos.token', '');
  location.reload();
});
foot.append(me, meInfo, live, logoutBtn);
// tài khoản đang đăng nhập (bản chạy thử dùng mã demo: giữ chữ "Nhân viên")
async function showMe() {
  try {
    const r = await fetch('/api/v1/auth/me', { headers: { 'x-staff-token': state.token } });
    if (!r.ok) return;
    const { user, tenant } = await r.json();
    me.textContent = initials(user.name);
    meInfo.replaceChildren(el('strong', null, user.name), el('small', null, user.username || user.email));
    if (tenant?.memberships?.length > 1) {
      const select = el('select', 'co-tenant-select');
      select.setAttribute('aria-label', 'Chọn doanh nghiệp hoặc chi nhánh');
      for (const item of tenant.memberships) {
        const option = document.createElement('option');
        option.value = item.organization_id + '|' + item.property_id;
        option.textContent = item.organization_name + ' · ' + item.property_name;
        option.selected = item.organization_id === tenant.organization_id && item.property_id === tenant.property_id;
        select.append(option);
      }
      select.addEventListener('change', async () => {
        const [organization_id, property_id] = select.value.split('|');
        select.disabled = true;
        try {
          const response = await fetch('/api/v1/tenant/switch-property', {
            method: 'POST', headers: { 'content-type': 'application/json', 'x-staff-token': state.token },
            body: JSON.stringify({ organization_id, property_id }),
          });
          if (!response.ok) throw new Error('Không thể chuyển chi nhánh.');
          location.reload();
        } catch (error) { alert(error.message); select.disabled = false; }
      });
      meInfo.append(select);
    } else if (tenant?.organization_name) {
      meInfo.append(el('small', 'co-tenant-name', tenant.organization_name + (tenant.property_name ? ' · ' + tenant.property_name : '')));
    }
    if (['owner', 'admin', 'manager'].includes(tenant?.role)) {
      const workspaceLink = el('a', 'co-platform-link', 'Quản lý doanh nghiệp ↗');
      workspaceLink.href = '/workspace';
      meInfo.append(workspaceLink);
    }
    if (user.is_platform_admin) {
      const adminLink = el('a', 'co-platform-link', 'Quản trị nền tảng ↗');
      adminLink.href = '/platform';
      meInfo.append(adminLink);
    }
    logoutBtn.hidden = false;
  } catch {
    /* giữ chữ mặc định */
  }
}
side.append(top, list, foot);

const main = el('section', 'co-main');
const status = el('div', 'co-status');
status.hidden = true;
const booking = el('div', 'co-booking');
const bookingBack = el('button', 'co-back co-booking-back', '‹ Danh sách');
bookingBack.type = 'button';
bookingBack.setAttribute('aria-label', 'Quay lại danh sách');
booking.append(bookingBack);
const bookingSlot = document.getElementById('hostia-chat');
if (bookingSlot) booking.append(bookingSlot);
const conv = el('div', 'co-conv');
conv.hidden = true;
const head = el('header', 'co-head');
const back = el('button', 'co-back', '‹');
back.type = 'button';
back.setAttribute('aria-label', 'Quay lại danh sách');
const headAvatarSlot = el('div');
const headInfo = el('div', 'co-head-info');
const headName = el('strong');
const lead = el('span', 'co-lead');
headInfo.append(headName, lead);
// AI tạm dừng khi nhân viên vừa nhắn (10 phút) hoặc chat đã chuyển hẳn cho nhân viên → nút gọi AI trả lời tiếp
const aiBack = el('button', 'co-ai-back', '🤖 AI trả lời tiếp');
aiBack.type = 'button';
aiBack.hidden = true;
aiBack.title =
  'Nhân viên đang can thiệp nên AI tạm dừng. Bấm để AI trả lời khách tiếp (khách đang chờ thì AI trả lời ngay).';
head.append(back, headAvatarSlot, headInfo, aiBack);
const res = el('div', 'co-res');
res.hidden = true;
const msgs = el('div', 'co-msgs');
msgs.setAttribute('role', 'log');
msgs.setAttribute('aria-live', 'polite');
const down = el('button', 'co-down', '⌄');
down.type = 'button';
down.hidden = true;
down.setAttribute('aria-label', 'Xuống tin mới nhất');
const downCount = el('span');
down.append(downCount);
const form = el('form', 'co-compose');
const input = el('textarea');
input.rows = 1;
input.placeholder = 'Nhập tin nhắn trả lời khách…';
input.setAttribute('aria-label', 'Tin nhắn');
const send = el('button', 'co-send', '➤');
send.type = 'submit';
send.setAttribute('aria-label', 'Gửi');
const translateBtn = el('button', 'co-translate', 'Dịch sang ngôn ngữ khách');
translateBtn.type = 'button';
const translationPreview = el('div', 'co-translation-preview');
translationPreview.hidden = true;
const editBar = el('div', 'co-edit-bar');
editBar.hidden = true;
const editCancel = el('button', null, 'Huỷ');
editCancel.type = 'button';
editBar.append(el('span', null, '✏️ Đang sửa tin nhắn'), editCancel);
// Suggested-reply chips (deals / promotions) removed at the owner's request; not needed yet.
const smart = el('div'); // detached placeholder so loadSuggestions keeps working for lead score + insights
// Đính ảnh / tệp — sent as original files (no recompression) so photos stay HD
const attachBtn = iconBtn('co-attach', 'clip', 'Thêm ảnh hoặc tệp (gửi nguyên chất lượng HD)');
const fileInput = el('input');
fileInput.type = 'file';
fileInput.multiple = true;
fileInput.hidden = true;
fileInput.accept = 'image/jpeg,image/png,image/webp,image/gif,application/pdf,.docx,.xlsx';
const tray = el('div', 'co-tray');
tray.hidden = true;
tray.setAttribute('aria-label', 'Tệp sẽ gửi');
const trays = new Map(); // mỗi hội thoại một khay tệp chờ gửi [{ file, url, caption }] — không gửi nhầm khách
const uploading = new Set(); // hội thoại đang gửi tệp
function pendingOf(id) {
  if (!trays.has(id)) trays.set(id, []);
  return trays.get(id);
}
// Báo ngắn rồi tự ẩn (không đè lên thông báo khác tới sau)
function say(text) {
  status.hidden = false;
  status.textContent = text;
  setTimeout(() => {
    if (status.textContent === text) status.hidden = true;
  }, 8000);
}
