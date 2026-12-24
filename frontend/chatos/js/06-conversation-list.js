// Cột trái: vẽ danh sách chat, lọc, tìm, sắp xếp, nút ⋯ (ghim / xoá).
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js theo thứ tự tên.
// ---------- list ----------
function visibleRows() {
  const q = state.q.toLowerCase();
  return state.rows.filter((c) => {
    if (state.filter === 'human' && c.mode !== 'human') return false;
    if (state.filter === 'staff' && !c.needs_staff_at) return false; // chỉ chat AI chưa trả lời được / khách cần nhân viên
    if (CHANNELS[state.filter] && c.channel !== state.filter) return false;
    if (q && !(displayName(c) + ' ' + (c.preview || '')).toLowerCase().includes(q)) return false;
    return true;
  });
}
function renderList() {
  list.textContent = '';
  const pinnedVisible = state.filter === 'all' || state.filter === 'web';
  if (pinnedVisible && !state.q) list.append(bookingRow());
  const rows = visibleRows();
  for (const c of rows) list.append(convRow(c));
  if (!rows.length && !(pinnedVisible && !state.q))
    list.append(
      el('li', 'co-empty', state.q ? 'Không tìm thấy hội thoại phù hợp.' : 'Chưa có hội thoại nào.'),
    );
  const unread = state.rows.reduce((n, c) => n + (Number(c.unread_count) || 0), 0);
  total.hidden = unread === 0;
  total.textContent = String(unread);
  drawNote();
}
let liveOn = false;
function setLive(on) {
  liveOn = on;
  live.classList.toggle('on', on);
  drawNote();
}
function drawNote() {
  const unread = state.rows.filter((c) => Number(c.unread_count) > 0).length;
  note.textContent =
    (liveOn ? 'Đồng bộ trực tiếp' : 'Đang kết nối…') +
    ' · ' +
    state.rows.length +
    ' hội thoại' +
    (unread ? ' · ' + unread + ' chưa đọc' : '');
}
// Rounded-square avatar for list rows: soft tint normally, solid when the row is open; green dot = unread.
function rowAvatar(c, selected, label) {
  const color = colorFor(c.id || displayName(c));
  const a = el('div', 'co-ravatar' + (selected ? ' on' : ''));
  a.style.setProperty('--av', color);
  if (c.guest_avatar_url && /^https:\/\//.test(c.guest_avatar_url)) {
    const img = el('img');
    img.alt = '';
    img.src = c.guest_avatar_url;
    a.append(img);
  } else a.append(document.createTextNode(label || initials(displayName(c))));
  if (Number(c.unread_count) > 0) {
    const d = el('i', 'co-online');
    d.title = 'Có tin chưa đọc';
    a.append(d);
  }
  return a;
}
function channelTag(channel) {
  const ch = CHANNELS[channel];
  if (!ch) return null;
  const t = el('span', 'co-ch ' + channel);
  t.append(el('i', 'co-dot ' + channel), document.createTextNode(ch.label));
  return t;
}
function bookingRow() {
  const sel = state.selected === BOOKING_ID;
  const li = el('li', 'co-row pinned');
  li.setAttribute('role', 'option');
  li.dataset.id = BOOKING_ID;
  li.setAttribute('aria-selected', String(sel));
  const a = rowAvatar({ id: 'booking', guest_display_name: 'Trợ lý AI' }, sel, 'AI');
  a.classList.add('ai');
  const body = el('div', 'co-body');
  const l1 = el('div', 'co-line');
  l1.append(el('span', 'co-name', 'Trợ lý AI'), channelTag('web'), el('span', 'co-time', '📌'));
  const l2 = el('div', 'co-line');
  l2.append(el('span', 'co-preview', 'Thực đơn, đặt món, đặt bàn và giao hàng'));
  body.append(l1, l2);
  li.append(a, body);
  return li;
}
function convRow(c) {
  const sel = state.selected === c.id;
  const li = el('li', 'co-row' + (Number(c.unread_count) > 0 ? ' unread' : ''));
  li.setAttribute('role', 'option');
  li.dataset.id = c.id;
  li.setAttribute('aria-selected', String(sel));
  const body = el('div', 'co-body');
  const l1 = el('div', 'co-line');
  l1.append(el('span', 'co-name', displayName(c)));
  const tag = channelTag(c.channel);
  if (tag) l1.append(tag);
  if (c.is_pinned) {
    const pin = el('span', 'co-pin', '📌');
    pin.title = 'Đã ghim lên đầu';
    pin.setAttribute('aria-label', 'Đã ghim lên đầu');
    l1.append(pin);
  }
  if (c.has_notes) {
    const n = el('span', 'co-pin', '📝');
    n.title = 'Có ghi chú & lưu ý trong panel Tích hợp';
    n.setAttribute('aria-label', 'Có ghi chú');
    l1.append(n);
  }
  l1.append(el('span', 'co-time', fmtTime(c.last_message_at)), rowActions(c));
  const l2 = el('div', 'co-line');
  const pv = el('span', 'co-preview');
  const role = state.lastRole.get(c.id);
  if (role === 'staff' || role === 'ai') pv.append(el('span', 'co-prefix', role === 'ai' ? 'AI: ' : 'Bạn: '));
  pv.append(document.createTextNode(c.preview || ''));
  l2.append(pv);
  if (c.mode === 'human') l2.append(el('span', 'co-tag', 'Cần người'));
  // trạng thái đơn món / đặt bàn (cùng dữ liệu với panel Tích hợp)
  // AI không trả lời được / khách cần người → nhân viên vào xử lý
  if (c.needs_staff_at) l2.append(el('span', 'co-bk needs-staff', '🔔 Cần nhân viên'));
  // nhãn trạng thái đơn món / đặt bàn mới nhất của khách
  if (c.order_status && !['completed', 'cancelled'].includes(c.order_status))
    l2.append(
      el(
        'span',
        'co-bk ' + c.order_status,
        (c.order_fulfillment === 'delivery' ? '🛵 ' : '🥡 ') + orderLabel(c.order_status),
      ),
    );
  if (c.booking_status === 'booked') l2.append(el('span', 'co-bk booked', '🍽️ ' + bookingTime(c.booking_at)));
  if (Number(c.unread_count) > 0) l2.append(el('span', 'co-pill', String(c.unread_count)));
  body.append(l1, l2);
  li.append(rowAvatar(c, sel), body);
  return li;
}
function rowActions(c) {
  const details = el('details', 'co-actions');
  const summary = el('summary', null, '⋯');
  summary.setAttribute('aria-label', 'Thao tác với đoạn chat');
  summary.title = 'Thao tác';
  const menu = el('div', 'co-menu');
  menu.setAttribute('role', 'menu');
  const pin = el('button', null, c.is_pinned ? 'Bỏ ghim khỏi đầu' : 'Ghim lên đầu');
  pin.type = 'button';
  pin.dataset.action = 'pin';
  pin.dataset.id = c.id;
  const del = el('button', 'danger', 'Xóa đoạn chat');
  del.type = 'button';
  del.dataset.action = 'delete';
  del.dataset.id = c.id;
  menu.append(pin, del);
  details.append(summary, menu);
  return details;
}
async function loadList() {
  try {
    state.rows = await api('/api/v1/inbox/conversations');
    state.rows.sort(compareRows);
    status.hidden = true;
    renderList();
  } catch (e) {
    if (e.message !== 'unauthorized') {
      status.hidden = false;
      status.textContent = 'Không tải được danh sách: ' + e.message;
    }
  }
}
function compareRows(a, b) {
  return (
    Number(Boolean(b.is_pinned)) - Number(Boolean(a.is_pinned)) ||
    new Date(b.last_message_at || 0) - new Date(a.last_message_at || 0)
  );
}
async function loadSuggestions(id) {
  smart.replaceChildren();
  try {
    const data = await api('/api/v1/inbox/conversations/' + encodeURIComponent(id) + '/suggest');
    if (state.selected !== id) return;
    const c = current();
    if (c && data.lead) {
      c.lead_score = data.lead.score;
      c.sentiment = data.lead.sentiment;
      lead.textContent = `${data.lead.label} ${data.lead.score}% · ${data.lead.sentiment}`;
    }
    if (data.insights) info.setInsights(data.insights);
  } catch {
    /* optional AI enhancement */
  }
}
