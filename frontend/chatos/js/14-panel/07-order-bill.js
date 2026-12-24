// Panel phải "Tích Hợp ChatOS" — Tab Món: đơn đã lên, bill QR thanh toán (vẽ ảnh bill), gửi bill, đã nhận tiền.
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js/14-panel (bên trong hàm buildInfoPanel) theo thứ tự tên.
// Đặt món ăn: 1. Lên món → 2. Thanh toán (QR / đã nhận tiền). Giao hàng nằm ở khung "Đặt shipper giao hàng".
function step(n, title, state, sub) {
  const s = el('div', 'co-step ' + state),
    h = el('div', 'co-step-head');
  h.append(
    el('span', 'co-step-dot', state === 'done' ? '✓' : String(n)),
    el('strong', null, n + '. ' + title),
  );
  if (sub) h.append(el('small', null, sub));
  const body = el('div', 'co-step-body');
  s.append(h, body);
  orderBox.append(s);
  return body;
}
const patchOrder = (id, o, body) =>
  api('/api/v1/inbox/orders/' + o.id, { method: 'PATCH', body: JSON.stringify(body) }).then((r) => {
    data(id).order = r;
  });
// Bill QR thanh toán (mẫu Giáng Sinh) tạo sẵn ngay khi lên đơn: server trả QR + số liệu + danh sách kiểm tra,
// panel vẽ ảnh bill để nhân viên xem trước; "Gửi khách" gửi đúng ảnh này. Tên/địa chỉ khách đổi → vẽ lại.
const billCache = new Map();
const billKey = (o) => [o.id, o.total, data().name || ''].join('|');
function billCard(o) {
  const key = billKey(o),
    box = el('div', 'co-bill-card');
  if (!billCache.has(key)) {
    billCache.set(key, { loading: true });
    api('/api/v1/inbox/orders/' + o.id + '/qr')
      .then(async (q) => {
        const blob = await drawBill(q);
        billCache.set(key, { q, blob, url: URL.createObjectURL(blob) });
      })
      .catch((e) => billCache.set(key, { error: e.message }))
      .finally(() => {
        if (data().order && data().order.id === o.id) render();
      });
  }
  const s = billCache.get(key);
  if (s.loading) {
    box.append(el('p', 'co-fnb-hint', 'Đang tạo bill QR…'));
    return box;
  }
  if (s.error) {
    box.append(el('p', 'co-fnb-hint bad', 'Chưa tạo được bill: ' + s.error));
    return box;
  }
  const checks = el('ul', 'co-bill-checks');
  for (const c of s.q.checks) checks.append(el('li', c.ok ? 'ok' : 'bad', (c.ok ? '✓ ' : '⚠ ') + c.text));
  const img = el('img', 'co-bill-img');
  img.src = s.url;
  img.alt = 'Bill QR thanh toán đơn ' + s.q.code;
  img.title = 'Bấm để xem lớn';
  img.addEventListener('click', () => window.open(s.url, '_blank'));
  box.append(checks, img);
  return box;
}
async function sendBill(o) {
  const s = billCache.get(billKey(o));
  if (!s || !s.blob) throw new Error('Bill chưa tạo xong, đợi một chút rồi bấm lại.');
  if (!s.q.ready && !confirm('Bill còn mục cần kiểm tra (⚠). Vẫn gửi cho khách?'))
    throw new Error('Đã huỷ gửi.');
  const r = await api('/api/v1/inbox/orders/' + o.id + '/send-bill', {
    method: 'POST',
    body: s.blob,
    headers: { 'content-type': 'image/png' },
  });
  if (!r.order) throw new Error(r.error || 'Gửi bill không thành công.');
  if (r.message) upsertMessage(r.message);
  return r.order;
}
// Vẽ bill: dùng nguyên ảnh mẫu Giáng Sinh (public/brand/bill-christmas.png, 864×1152) rồi chỉ thay phần theo từng đơn:
// mã QR, tên khách, chi tiết đơn, tổng thanh toán, nội dung CK. Che chữ cũ bằng cách kéo giãn 1 cột nền sạch ngay cạnh
// (giữ đúng màu / gradient của mẫu). Đổi mẫu khác cùng bố cục thì chỉ cần sửa toạ độ trong BILL_BOX.
const BILL_TEMPLATE = '/brand/bill-christmas.png';
const BILL_BOX = {
  qrSx: 580,
  qr: [586, 144, 186, 180],
  qrDraw: [590, 148, 178],
  infoSx: 124,
  name: [140, 627, 600, 30],
  nameY: 642,
  detail: [140, 688, 630, 76],
  lines: [702, 726, 750],
  textX: 150,
  ink: '#2b1d16',
  red: '#8f1b1b',
  totSx: [
    [217, 840, 35],
    [226, 875, 51],
  ],
  tot: [218, 432],
  totX: 434,
  totY: [858, 887, 910],
};
async function drawBill(q) {
  const B = BILL_BOX,
    W = 864,
    H = 1152,
    cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d');
  const load = async (src) => {
    const i = new Image();
    i.src = src;
    await i.decode();
    return i;
  };
  const [tpl, qr] = await Promise.all([load(BILL_TEMPLATE), load(q.qr_data_url)]);
  await document.fonts.load('700 18px "Be Vietnam Pro"').catch(() => {});
  await document.fonts.load('400 18px "Be Vietnam Pro"').catch(() => {});
  g.drawImage(tpl, 0, 0, W, H);
  const F = '"Be Vietnam Pro", system-ui, sans-serif';
  const patch = (sx, x, y, w, h) => g.drawImage(tpl, sx, y, 1, h, x, y, w, h);
  const vnd = (n) => Number(n || 0).toLocaleString('vi-VN') + ' VNĐ';
  // một dòng chữ có phần in đậm: parts = [[chữ, đậm?], …]; dài quá maxW thì tự thu nhỏ
  const rich = (parts, x, y, size, maxW, color, align = 'left') => {
    let s = size;
    const width = () =>
      parts.reduce((t, [txt, b]) => {
        g.font = (b ? '700 ' : '400 ') + s + 'px ' + F;
        return t + g.measureText(txt).width;
      }, 0);
    while (width() > maxW && s > 11) s -= 0.5;
    let cx = align === 'center' ? x - width() / 2 : x;
    g.fillStyle = color;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    for (const [txt, b] of parts) {
      g.font = (b ? '700 ' : '400 ') + s + 'px ' + F;
      g.fillText(txt, cx, y);
      cx += g.measureText(txt).width;
    }
  };
  // 1) mã QR (thẻ VietQR · MB giữ nguyên chữ của mẫu: LÊ THÁI ĐĂNG, STK 525662611)
  patch(B.qrSx, B.qr[0], B.qr[1], B.qr[2], B.qr[3]);
  g.imageSmoothingEnabled = false;
  g.drawImage(qr, B.qrDraw[0], B.qrDraw[1], B.qrDraw[2], B.qrDraw[2]);
  g.imageSmoothingEnabled = true;
  // 2) người chuyển (tên khách)
  patch(B.infoSx, B.name[0], B.name[1], B.name[2], B.name[3]);
  rich([[(q.bill.customer || '—').toUpperCase(), true]], B.textX, B.nameY, 19, 600, B.ink);
  // 3) chi tiết đơn: chỉ món — không in địa chỉ, không tính tiền ship
  patch(B.infoSx, B.detail[0], B.detail[1], B.detail[2], B.detail[3]);
  const dishes = q.bill.items.map((x) => x.qty + ' ' + x.name).join(', '),
    mw = 620;
  rich(
    [
      ['- Món: ', false],
      [vnd(q.bill.subtotal), true],
      [' (' + dishes + ')', false],
    ],
    B.textX,
    B.lines[0],
    17.5,
    mw,
    B.ink,
  );
  // 4) tổng thanh toán + nội dung chuyển khoản (2 cột nền: nửa trên / nửa dưới, tránh góc bo của khung vàng)
  for (const [sx, y0, h] of B.totSx) patch(sx, B.tot[0], y0, B.tot[1], h);
  rich([['TỔNG THANH TOÁN: ' + vnd(q.amount), true]], B.totX, B.totY[0], 25, 430, B.red, 'center');
  rich([['Nội dung chuyển khoản:', false]], B.totX, B.totY[1], 16.5, 430, B.ink, 'center');
  rich([[q.description, true]], B.totX, B.totY[2], 17, 430, B.ink, 'center');
  return await new Promise((ok, bad) =>
    cv.toBlob((b) => (b ? ok(b) : bad(new Error('Không tạo được ảnh bill'))), 'image/png'),
  );
}
function drawOrder(d) {
  const o = d.order;
  orderBox.replaceChildren();
  orderChip.textContent = o ? ORDER_ST[o.status] || o.status : 'Chưa có đơn';
  orderChip.className =
    'co-chip-status ' +
    (!o ? 'none' : o.status === 'cancelled' ? 'void' : o.status === 'completed' ? 'accepted' : 'sent');
  if (!o) {
    const box = el('div', 'co-pick');
    orderBox.append(box);
    drawCart(d, box);
    return;
  }
  const open = !['completed', 'cancelled'].includes(o.status),
    paid = o.payment_status === 'paid';
  // 1. món đã lên
  const b1 = step(1, 'Lên món', 'done', o.code);
  const items = el('ul', 'co-fnb-items');
  for (const it of o.items) {
    const li = el('li');
    li.append(
      el('span', null, it.qty + ' × ' + it.name + (it.note ? ' (' + it.note + ')' : '')),
      el('b', null, money(it.price * it.qty)),
    );
    items.append(li);
  }
  b1.append(items);
  b1.append(line('Tổng tiền món', money(o.subtotal), 'total')); // chỉ món — phí ship / shipper ở tab Giao hàng
  if (o.wanted_at)
    b1.append(
      line(
        'Khách hẹn',
        new Date(o.wanted_at).toLocaleString('vi-VN', {
          hour: '2-digit',
          minute: '2-digit',
          day: '2-digit',
          month: '2-digit',
        }),
      ),
    );
  // 2. thanh toán: nhân viên tự bấm gửi QR (quy tắc chủ quán)
  const b2 = step(
    2,
    'Thanh toán',
    paid ? 'done' : open ? 'now' : 'todo',
    PAY_ST[o.payment_status] || o.payment_status,
  );
  if (!paid && open) {
    b2.append(billCard(o));
    const acts = el('div', 'co-box-actions');
    const send = btn(
      o.payment_status === 'qr_sent' ? 'Gửi lại cho khách' : '📤 Gửi khách',
      o.payment_status === 'qr_sent' ? '' : 'primary',
    );
    send.title = 'Gửi ảnh bill (QR + chi tiết đơn) vào đoạn chat kèm lời nhắn mời khách thanh toán.';
    send.addEventListener('click', () =>
      act(
        send,
        async (id) => {
          data(id).order = await sendBill(o);
        },
        '✅ Đã gửi bill QR cho khách.',
      ),
    );
    const got = btn('✓ Đã nhận tiền', o.payment_status === 'qr_sent' ? 'primary' : '');
    got.title = 'Bấm khi khách đã chuyển khoản thành công — quán sẽ nhắn khách đã nhận tiền và đang lên món.';
    got.addEventListener('click', () => {
      if (
        confirm(
          'Xác nhận đã nhận ' +
            money(o.total) +
            ' cho đơn ' +
            o.code +
            '? Khách sẽ được báo đã nhận tiền và đang lên món.',
        )
      )
        act(
          got,
          async (id) => {
            data(id).order = await api('/api/v1/inbox/orders/' + o.id + '/paid', {
              method: 'POST',
              body: '{}',
            });
          },
          '✅ Đã nhận tiền và báo khách đang lên món.',
        );
    });
    acts.append(send, got);
    b2.append(acts);
  } else if (paid)
    b2.append(
      el(
        'p',
        'co-fnb-hint',
        '✅ Đã nhận tiền' +
          (o.paid_at
            ? ' lúc ' +
              new Date(o.paid_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
            : '') +
          '.',
      ),
    );
  // cuối khung
  const acts = el('div', 'co-box-actions co-order-foot');
  if (open) {
    const cancel = btn('✖ Huỷ đơn');
    // huỷ đơn → khung "Đặt món ăn" và "Đặt shipper" trở về như lúc chưa điền
    cancel.addEventListener('click', () => {
      if (confirm('Huỷ đơn ' + o.code + '?'))
        act(
          cancel,
          async (id) => {
            await patchOrder(id, o, { status: 'cancelled' });
            const dd = data(id);
            Object.assign(dd, { order: null, cart: [] });
          },
          'Đã huỷ đơn ' + o.code + '.',
        );
    });
    acts.append(cancel);
  }
  const fresh = btn('＋ Đơn mới');
  fresh.title = 'Lên thêm một đơn khác cho khách này';
  fresh.addEventListener('click', () => {
    d.order = null;
    d.cart = [];
    render();
  });
  acts.append(fresh);
  orderBox.append(acts);
}
