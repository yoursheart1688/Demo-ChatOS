// Panel phải "Tích Hợp ChatOS" — Tải thực đơn / thông tin quán, ghi chú, 4 tab Khách · Món · Giao hàng · Đặt bàn, giỏ món lưu trên máy.
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js/14-panel (bên trong hàm buildInfoPanel) theo thứ tự tên.
// ---- F&B: đơn món (mang về / giao hàng + shipper + QR) và đặt bàn ----
const money = (n) => Number(n || 0).toLocaleString('vi-VN') + ' ₫';
const ORDER_ST = {
  confirmed: 'Đã xác nhận',
  preparing: 'Đang làm',
  ready: 'Xong món',
  delivering: 'Đang giao',
  completed: 'Hoàn tất',
  cancelled: 'Đã huỷ',
};
const PAY_ST = { unpaid: 'Chưa thanh toán', qr_sent: 'Đã gửi QR', paid: 'Đã thanh toán' };
const BOOK_ST = {
  booked: 'Đã giữ bàn',
  seated: 'Khách đã đến',
  completed: 'Hoàn tất',
  cancelled: 'Đã huỷ',
  no_show: 'Khách không đến',
};
const options = (sel, map, value) => {
  sel.replaceChildren(
    ...Object.entries(map).map(([v, t]) => {
      const o = el('option', null, t);
      o.value = v;
      return o;
    }),
  );
  sel.value = value;
};
let menu = [];
let shopInfo = {}; // tên + địa chỉ quán: điểm lấy hàng của shipper
// gọi từ start(): bản chính thức chỉ có mã nhân viên sau khi đăng nhập
function loadShop() {
  api('/api/v1/inbox/menu')
    .then((rows) => {
      menu = Array.isArray(rows) ? rows : [];
      render();
    })
    .catch(() => {});
  api('/api/v1/inbox/shop')
    .then((s) => {
      shopInfo = s || {};
      render();
    })
    .catch(() => {});
}

const orderBox = el('div', 'co-fnb');
const bookBox = el('div', 'co-fnb');
const msg = el('p', 'co-info-msg');
msg.setAttribute('role', 'status');
const section = (cls, icon, title, tag, ...kids) => {
  const s = el('section', 'co-sec ' + cls);
  const h = el('div', 'co-sec-head');
  h.append(el('span', 'co-sec-icon', icon), el('span', 'co-sec-title', title));
  if (tag) h.append(tag);
  s.append(h, ...kids);
  return s;
};
const orderChip = el('span', 'co-chip-status'),
  bookChip = el('span', 'co-chip-status');
// Thẻ khách: đầu thẻ tóm tắt (avatar chữ cái · tên · kênh · đủ/thiếu), rồi Họ tên → Địa chỉ → SĐT → Quốc gia
// 📌 Ghi chú của nhân viên về khách (lưu theo từng khách; AI không tự viết vào đây)
const notesInput = el('textarea', 'co-input co-notes');
notesInput.rows = 3;
notesInput.maxLength = 2000;
notesInput.placeholder = 'Vd. Ít cay · không hành · dị ứng đậu phộng · khách quen…';
notesInput.setAttribute('aria-label', 'Ghi chú và lưu ý về khách');
const notesField = el('label', 'co-field co-notes-field');
const notesLabel = el('span', 'co-label', '📌 Ghi chú & lưu ý');
notesLabel.append(el('span', 'co-sec-tag', 'Chỉ nhân viên thấy'));
notesField.append(notesLabel, notesInput);
const guestSec = section(
  'guest',
  '',
  '',
  null,
  nameField.wrap,
  addressField.wrap,
  phoneField.wrap,
  countryField.wrap,
);
const gAvatar = el('span', 'co-g-avatar'),
  gName = el('strong', 'co-g-name'),
  gSub = el('small', 'co-g-sub'),
  gChip = el('span', 'co-chip-status');
const gText = el('div', 'co-g-text');
gText.append(gName, gSub);
// thanh thông tin khách luôn hiện trên cùng (avatar · tên · kênh · SĐT · đủ/thiếu)
const guestBar = el('div', 'co-guest-bar');
guestBar.append(gAvatar, gText, gChip);
guestSec.querySelector('.co-sec-head').remove();
function drawGuestHead(d) {
  const c = state.rows.find((r) => r.id === currentId);
  const name = String(d.name || '').trim();
  gName.textContent = name || 'Khách chưa có tên';
  gAvatar.textContent = name
    ? name
        .split(/\s+/)
        .filter(Boolean)
        .slice(-2)
        .map((w) => w[0])
        .join('')
        .toUpperCase()
    : '?';
  gSub.textContent = [
    c ? (CHANNELS[c.channel]?.label || c.channel) + ' · ' + displayName(c) : '',
    d.phone || '',
  ]
    .filter(Boolean)
    .join(' · ');
  const miss = [
    ['họ tên', name],
    ['địa chỉ', d.address],
    ['SĐT', d.phone],
  ]
    .filter(([, v]) => !String(v || '').trim())
    .map(([k]) => k);
  gChip.textContent = !miss.length
    ? '✓ Đủ thông tin'
    : miss.length === 1
      ? 'Thiếu ' + miss[0]
      : 'Thiếu ' + miss.length + ' mục';
  gChip.className = 'co-chip-status ' + (miss.length ? 'sent' : 'accepted');
  gChip.hidden = !isConv(currentId); // khung chat thử "Trợ lý AI": không đánh giá thiếu/đủ
  gChip.title = miss.length
    ? 'Thiếu: ' + miss.join(', ') + ' — bấm “✦ Tích hợp” để AI điền từ đoạn chat, hoặc nhập tay'
    : '';
}
const orderSec = section('order', '🍜', 'Đặt món ăn', orderChip, notesField, orderBox); // ghi chú (ít cay, dị ứng…) nằm trên đầu, thấy trước khi lên món
const shipChip = el('span', 'co-chip-status'),
  shipBox = el('div', 'co-fnb');
const shipSec = section('ship', '🛵', 'Đặt shipper giao hàng', shipChip, shipBox);
const bookSec = section('book', '🍽️', 'Đặt bàn', bookChip, bookBox);
// Bố cục: thanh khách (luôn hiện) → 4 tab: Khách · Món · Giao hàng · Đặt bàn — mỗi lúc chỉ hiện 1 phần cho gọn.
// Tab đang mở nhớ theo từng chat; chấm màu trên tab = trạng thái (có đơn / đã gửi QR / đã giữ bàn…).
form.append(guestSec, orderSec, shipSec, bookSec);
const TABS = [
  ['guest', '👤', 'Khách', guestSec, gChip],
  ['order', '🍜', 'Món', orderSec, orderChip],
  ['ship', '🛵', 'Giao hàng', shipSec, shipChip],
  ['book', '🍽️', 'Đặt bàn', bookSec, bookChip],
];
const tabBar = el('div', 'co-tabs');
tabBar.setAttribute('role', 'tablist');
tabBar.setAttribute('aria-label', 'Các phần của bảng Tích hợp');
const tabBtns = {};
for (const [k, icon, label] of TABS) {
  const b = el('button', 'co-tab');
  b.type = 'button';
  b.setAttribute('role', 'tab');
  b.append(el('span', 'co-tab-icon', icon), el('span', 'co-tab-label', label), el('i', 'co-tab-dot'));
  b.addEventListener('click', () => switchTab(k));
  tabBtns[k] = b;
  tabBar.append(b);
}
function switchTab(k) {
  data().tab = k;
  render();
  form.scrollTop = 0;
}
function drawTabs(d, conv) {
  const tab = d.tab || (conv ? 'order' : 'guest');
  for (const [k, , label, sec, chip] of TABS) {
    const on = k === tab,
      b = tabBtns[k];
    sec.hidden = !on;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
    const st = conv ? (chip.className.match(/\b(sent|accepted|void)\b/) || [])[0] || '' : ''; // chưa chọn chat: không hiện chấm
    b.querySelector('.co-tab-dot').className = 'co-tab-dot ' + st;
    b.title = label + (chip.textContent ? ' — ' + chip.textContent : '');
  }
}
panel.append(head, quick, guestBar, tabBar, note, form, msg); // thông báo nằm dưới vùng cuộn → luôn thấy

const handle = el('button', 'co-info-handle');
handle.type = 'button';
handle.insertAdjacentHTML(
  'beforeend',
  '<span class="co-info-handle-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path class="bubble" d="M4.5 3.5h15A2.5 2.5 0 0 1 22 6v10a2.5 2.5 0 0 1-2.5 2.5H10l-5.5 3v-3A2.5 2.5 0 0 1 2 16V6a2.5 2.5 0 0 1 2.5-2.5Z"/><path class="spark" d="m12 6 1.4 4.6L18 12l-4.6 1.4L12 18l-1.4-4.6L6 12l4.6-1.4Z"/></svg></span>',
);
handle.append(el('span', 'co-info-handle-label', 'ChatOS'));
handle.setAttribute('aria-label', 'Mở bảng Tích Hợp ChatOS');

function btn(text, kind) {
  const b = el('button', 'co-btn' + (kind ? ' ' + kind : ''), text);
  b.type = 'button';
  return b;
}
function field(key, label, tag, attrs) {
  const wrap = el('label', 'co-field');
  const control = el(tag, 'co-input');
  Object.assign(control, attrs);
  wrap.append(el('span', 'co-label', label), control);
  return { key, wrap, control };
}
function say(text, bad) {
  msg.textContent = text || '';
  msg.classList.toggle('bad', !!bad);
}
// Giỏ món đang chọn (chưa lên đơn) + hình thức nhận: lưu trên máy theo từng chat, thoát web / tải lại vẫn còn.
// (Thông tin khách, đơn, đặt bàn đã lưu trên máy chủ.)
const cartKey = (id) => 'chatos.cart.' + id;
function loadCart(id) {
  try {
    const v = JSON.parse(localStorage.getItem(cartKey(id)) || 'null');
    return v && Array.isArray(v.cart) ? v : null;
  } catch {
    return null;
  }
}
// dShip = địa chỉ giao đã chọn ở tab Giao hàng (riêng, không phụ thuộc đơn): { address, km, minutes, fee }
function saveCart(id, d) {
  try {
    if (d.cart.length || d.dShip || d.tab)
      localStorage.setItem(
        cartKey(id),
        JSON.stringify({ cart: d.cart, dShip: d.dShip || null, menuCat: d.menuCat || '', tab: d.tab || '' }),
      );
    else localStorage.removeItem(cartKey(id));
  } catch {
    /* bộ nhớ trình duyệt bị chặn */
  }
}
function data(id = currentId) {
  if (!forms.has(id)) {
    const saved = isConv(id) ? loadCart(id) : null;
    forms.set(id, {
      name: '',
      phone: '',
      phoneCc: '',
      notes: '',
      country: 'VN',
      address: '',
      filledBy: {},
      order: null,
      booking: null,
      cart: saved ? saved.cart : [],
      dShip: saved ? saved.dShip || null : null,
      menuCat: saved ? saved.menuCat || '' : '',
      tab: saved ? saved.tab || '' : '',
      remote: false,
    });
  }
  return forms.get(id);
}
