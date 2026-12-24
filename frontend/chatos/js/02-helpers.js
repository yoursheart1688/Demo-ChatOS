// Hàm dùng chung: tạo thẻ HTML `el()`, icon, định dạng giờ, gọi API `api()` (tự gửi mã đăng nhập), avatar.
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js theo thứ tự tên.
// ---------- helpers ----------
function readSession(k) {
  try {
    return sessionStorage.getItem(k);
  } catch {
    return null;
  }
}
function writeSession(k, v) {
  try {
    sessionStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
}
// phiên đăng nhập nhớ qua các lần mở trình duyệt (server tự hết hạn sau 30 ngày)
function readKeep(k) {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function writeKeep(k, v) {
  try {
    if (v) localStorage.setItem(k, v);
    else localStorage.removeItem(k);
  } catch {
    /* private mode */
  }
}
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
// Icon nét mảnh cùng một bộ, ăn theo màu chữ của nút
const ICONS = {
  clip: 'M20.5 11.6l-8.3 8.3a5.4 5.4 0 0 1-7.7-7.7l8.7-8.7a3.6 3.6 0 0 1 5.1 5.1l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.5l7.9-7.9',
  mic: 'M12 3a3 3 0 0 1 3 3v5.5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M9 21h6',
  trash: 'M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7M10.3 11v5M13.7 11v5',
  send: 'M12 19V5M6 11l6-6 6 6',
  play: 'M8.5 5.5v13l10-6.5z',
  pause: 'M9 6v12M15 6v12',
};
function icon(name) {
  const NS = 'http://www.w3.org/2000/svg',
    svg = document.createElementNS(NS, 'svg'),
    path = document.createElementNS(NS, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'co-icon ' + name);
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}
function iconBtn(cls, name, label) {
  const b = el('button', cls);
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  b.append(icon(name));
  return b;
}
function clock(s) {
  s = Math.max(0, Math.floor(s));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
function initials(name) {
  return (
    String(name || '?')
      .trim()
      .split(/\s+/)
      .map((w) => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || '?'
  );
}
function colorFor(s) {
  let h = 0;
  for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
// Tên hiển thị ở danh sách + tiêu đề chat = tên khách trên kênh (Messenger / Instagram / Zalo / Web).
// Họ tên nhân viên điền trong panel Tích hợp chỉ nằm trong panel, không đổi tên này.
function displayName(c) {
  return c.guest_display_name || c.external_user_id || 'Khách';
}
// panel Tích hợp lưu thông tin khách (sự kiện profile.updated) → cập nhật ngay dữ liệu dòng (tìm theo họ tên/SĐT, nhãn 📝 có ghi chú)
function syncProfileToRow(p) {
  const row = state.rows.find((r) => r.id === p.conversation_id);
  if (!row) return;
  row.guest_full_name = p.full_name || null;
  row.guest_phone = p.phone || null;
  row.guest_country = p.country || null;
  row.has_notes = !!(p.notes && p.notes.trim());
  renderList();
}
function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  if (sameDay(d, now)) return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return 'Hôm qua';
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
}
function fmtDay(d) {
  const now = new Date();
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (sameDay(d, now)) return 'Hôm nay';
  if (sameDay(d, y)) return 'Hôm qua';
  return d.toLocaleDateString('vi-VN', { day: 'numeric', month: 'long', year: 'numeric' });
}
async function api(path, opts = {}) {
  // chỉ gửi content-type khi có nội dung: Fastify từ chối JSON rỗng (vd. DELETE không có body)
  const res = await fetch(path, {
    ...opts,
    headers: {
      ...(opts.body != null ? { 'content-type': 'application/json' } : {}),
      'x-staff-token': state.token,
      ...(opts.headers || {}),
    },
  });
  if (res.status === 401) {
    if (!DEV) {
      state.token = '';
      writeKeep('chatos.token', '');
    }
    showLogin();
    throw new Error('unauthorized');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 502) throw new Error(body.error || res.statusText);
  return body;
}
function avatar(c, size) {
  const a = el('div', 'co-avatar');
  a.style.background = colorFor(c.id || displayName(c));
  if (size) {
    a.style.width = a.style.height = size + 'px';
  }
  if (c.guest_avatar_url && /^https:\/\//.test(c.guest_avatar_url)) {
    const img = el('img');
    img.alt = '';
    img.src = c.guest_avatar_url;
    a.append(img);
  } else a.textContent = initials(displayName(c));
  if (CHANNELS[c.channel]) {
    const b = el('span', 'co-badge ' + c.channel, CHANNELS[c.channel].short);
    b.title = CHANNELS[c.channel].label;
    a.append(b);
  }
  return a;
}
