// Panel phải "Tích Hợp ChatOS" — Tab Đặt bàn: tìm bàn trống, giữ bàn, đổi trạng thái.
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js/14-panel (bên trong hàm buildInfoPanel) theo thứ tự tên.
function drawBooking(d) {
  const b = d.booking;
  bookBox.replaceChildren();
  bookChip.textContent = b ? BOOK_ST[b.status] || b.status : 'Chưa đặt';
  bookChip.className =
    'co-chip-status ' +
    (!b
      ? 'none'
      : ['cancelled', 'no_show'].includes(b.status)
        ? 'void'
        : b.status === 'booked'
          ? 'sent'
          : 'accepted');
  if (b) {
    const at = (o) => new Date(b.booked_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', ...o });
    const ticket = el('article', 'co-ticket ' + b.status),
      top = el('div', 'co-ticket-top'),
      rows = el('div', 'co-ticket-rows');
    top.append(
      el('span', 'co-ticket-mark', '✓'),
      el('strong', null, b.status === 'booked' ? 'Đặt bàn thành công' : BOOK_ST[b.status] || b.status),
      el('span', 'co-ticket-code', b.code),
    );
    const info = [
      ['🕒', 'Giờ đến', at({ hour: '2-digit', minute: '2-digit' })],
      ['📅', 'Ngày', at({ weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })],
      ['👥', 'Số người', b.party_size + ' người'],
      ['🪑', 'Bàn', [b.table_code, b.area].filter(Boolean).join(' · ')],
      ['👤', 'Khách', b.guest_name],
      ['📞', 'Điện thoại', b.guest_phone],
    ];
    for (const [icon, k, v] of info)
      if (v) {
        const r = el('div', 'co-ticket-row');
        r.append(el('span', null, icon + ' ' + k), el('strong', null, v));
        rows.append(r);
      }
    ticket.append(top, rows);
    bookBox.append(ticket);
    // huỷ bàn → khung "Đặt bàn" trở về form trống như ban đầu
    const setStatus = (b2, status, msg) =>
      b2.addEventListener(
        'click',
        () =>
          (status !== 'cancelled' || window.confirm('Khách huỷ đặt bàn ' + b.code + '?')) &&
          act(
            b2,
            async (id) => {
              const r = await api('/api/v1/inbox/bookings/' + b.id, {
                method: 'PATCH',
                body: JSON.stringify({ status }),
              });
              const dd = data(id);
              if (r.status === 'cancelled')
                Object.assign(dd, { booking: null, bDate: null, bTime: null, bSize: null, bFree: null });
              else dd.booking = r;
            },
            msg,
          ),
      );
    const fresh = btn('＋ Đặt bàn khác');
    fresh.addEventListener('click', () => {
      d.booking = null;
      render();
    });
    const acts = el('div', 'co-box-actions co-ticket-acts');
    if (b.status === 'booked') {
      const arrived = btn('✅ Khách đã đến', 'primary');
      setStatus(arrived, 'seated', 'Đã ghi nhận khách đến.');
      const cancel = btn('✖ Khách huỷ', 'co-cancel');
      setStatus(cancel, 'cancelled', 'Đã huỷ đặt bàn.');
      acts.append(arrived, cancel);
    }
    acts.append(fresh);
    bookBox.append(acts);
    return;
  }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  // Ngày: cả hàng · Giờ: chọn theo giờ mở cửa, mỗi 30 phút, dạng 24h (không còn "07:00 CH") · Số người: − n ＋
  const date = input({ type: 'date', min: today, value: d.bDate && d.bDate >= today ? d.bDate : today });
  const hm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const mins = (t, def) => {
    const [h, m] = String(t || def)
      .split(':')
      .map(Number);
    return h * 60 + (m || 0);
  };
  const nowVN = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date());
  const slots = [];
  for (
    let m = Math.ceil(mins(shopInfo.open_time, '07:00') / 30) * 30;
    m <= mins(shopInfo.close_time, '22:00');
    m += 30
  )
    if (date.value !== today || m > mins(nowVN)) slots.push(hm(m));
  const time = el('select', 'co-input');
  if (!slots.length) {
    const o = el('option', null, 'Hết giờ nhận đặt hôm nay');
    o.value = '';
    time.append(o);
  }
  for (const s of slots) {
    const o = el('option', null, s);
    o.value = s;
    time.append(o);
  }
  time.value = slots.includes(d.bTime) ? d.bTime : slots.includes('19:00') ? '19:00' : slots[0] || '';
  const people = Math.max(1, Math.min(50, Number(d.bSize) || 2));
  const size = { value: String(people) }; // giữ cùng cách dùng size.value như trước
  const stepper = el('div', 'co-dish-qty co-book-people');
  const minus = btn('−');
  minus.setAttribute('aria-label', 'Bớt 1 người');
  minus.disabled = people <= 1;
  const plus = btn('＋');
  plus.setAttribute('aria-label', 'Thêm 1 người');
  plus.disabled = people >= 50;
  minus.addEventListener('click', () => {
    d.bSize = people - 1;
    d.bFree = null;
    render();
  });
  plus.addEventListener('click', () => {
    d.bSize = people + 1;
    d.bFree = null;
    render();
  });
  stepper.append(minus, el('b', null, people + ' người'), plus);
  const keep = () => {
    d.bDate = date.value;
    d.bTime = time.value;
    d.bSize = people;
    d.bFree = null;
  };
  for (const x of [date, time])
    x.addEventListener('change', () => {
      keep();
      render();
    });
  const row = el('div', 'co-book-form');
  const hero = el('div', 'co-book-hero');
  hero.append(el('strong', null, '🍽️ Giữ bàn cho khách'), el('span', null, 'Chọn ngày, giờ và số người'));
  row.append(hero);
  const peopleField = el('div', 'co-field');
  peopleField.append(el('span', 'co-label', '👥 Số người'), stepper); // div, không dùng <label>: bấm chữ không bấm nhầm nút −
  const pair = el('div', 'co-book-pair');
  pair.append(smallField('🕒 Giờ', time), peopleField);
  row.append(smallField('📅 Ngày', date), pair);
  const check = btn('Kiểm tra bàn trống', 'co-book-check');
  check.disabled = !time.value;
  check.addEventListener('click', () =>
    act(check, async (id) => {
      keep();
      const q = new URLSearchParams({ date: date.value, time: time.value, party_size: size.value });
      data(id).bFree = await api('/api/v1/inbox/tables?' + q);
    }),
  );
  const acts = el('div', 'co-box-actions');
  acts.append(check);
  bookBox.append(row);
  if (d.bFree) {
    const t = d.bFree.tables && d.bFree.tables[0];
    bookBox.append(
      el(
        'p',
        'co-book-free' + (t ? '' : ' bad'),
        t
          ? '✓ Còn ' +
              d.bFree.tables.length +
              ' bàn · gợi ý ' +
              t.code +
              ' (' +
              t.area +
              ', ' +
              t.seats +
              ' chỗ)'
          : 'Khung giờ này đã hết bàn phù hợp.',
      ),
    );
    if (t) {
      const hold = btn('Giữ bàn', 'primary');
      hold.addEventListener('click', () =>
        act(
          hold,
          async (id) => {
            clearTimeout(saveTimer);
            await saveNow(id);
            const dd = data(id);
            dd.booking = await api(base(id) + '/bookings', {
              method: 'POST',
              body: JSON.stringify({
                date: date.value,
                time: time.value,
                party_size: Number(size.value),
                guest_name: dd.name,
                guest_phone: dd.phone,
              }),
            });
            dd.bFree = null;
          },
          '✅ Đã giữ bàn.',
        ),
      );
      acts.append(hold);
    }
  }
  bookBox.append(acts);
}
