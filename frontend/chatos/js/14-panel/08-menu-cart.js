// Panel phải "Tích Hợp ChatOS" — Tab Món: tìm món, chọn món, giỏ hàng, nút "Lên đơn & tạo QR".
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js/14-panel (bên trong hàm buildInfoPanel) theo thứ tự tên.
// Lên món: nhóm món → lưới món (＋/−) → giỏ hàng → tổng tiền món & Lên đơn. Chỉ lên món — không có hình thức nhận / giao hàng
// (đã chọn địa chỉ ở tab Giao hàng thì đơn là Giao tận nơi; chưa chọn thì là Mang về). Bill QR chỉ tính tiền món.
function drawCart(d, box) {
  const setQty = (m, n) => {
    const have = d.cart.find((x) => x.menu_item_id === m.id),
      q = Math.max(0, Math.min(99, n));
    if (!q) d.cart = d.cart.filter((x) => x !== have);
    else if (have) have.qty = q;
    else d.cart.push({ menu_item_id: m.id, name: m.name, price: Number(m.price), qty: q });
    render();
  };
  // nhóm món
  const cats = [...new Set(menu.map((m) => m.category || 'Món'))];
  if (d.menuCat && !cats.includes(d.menuCat)) d.menuCat = '';
  const chips = el('div', 'co-cat-chips');
  for (const c of ['', ...cats]) {
    const b = btn(c || 'Tất cả', 'chip' + ((d.menuCat || '') === c ? ' on' : ''));
    b.addEventListener('click', () => {
      d.menuCat = c;
      render();
    });
    chips.append(b);
  }
  // lưới món
  // ô tìm món (giữ chữ đang gõ khi vẽ lại)
  const find = el('input', 'co-input co-dish-find');
  find.type = 'search';
  find.placeholder = '🔍 Tìm món…';
  find.value = d.menuFind || '';
  find.setAttribute('aria-label', 'Tìm món');
  const plain = (t) =>
    String(t || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase();
  const list = el('div', 'co-dish-list');
  const drawList = () => {
    list.replaceChildren();
    const k = plain(find.value.trim());
    if (!menu.length) {
      list.append(el('p', 'co-fnb-hint', 'Đang tải thực đơn…'));
      return;
    }
    for (const m of menu) {
      if (d.menuCat && (m.category || 'Món') !== d.menuCat) continue;
      if (k && !plain(m.name).includes(k)) continue;
      const q = (d.cart.find((x) => x.menu_item_id === m.id) || {}).qty || 0;
      const row = el('div', 'co-dish-row' + (q ? ' picked' : ''));
      const info = el('div', 'co-dish-info');
      info.append(el('span', 'co-dish-title', m.name), el('span', 'co-dish-price', money(m.price)));
      const ctl = el('div', 'co-dish-qty');
      if (q) {
        const minus = btn('−');
        minus.setAttribute('aria-label', 'Bớt ' + m.name);
        minus.addEventListener('click', () => setQty(m, q - 1));
        ctl.append(minus, el('b', null, String(q)));
      }
      const plus = btn('＋', 'primary');
      plus.setAttribute('aria-label', 'Thêm ' + m.name);
      plus.addEventListener('click', () => setQty(m, q + 1));
      ctl.append(plus);
      row.append(info, ctl);
      list.append(row);
    }
    if (!list.children.length)
      list.append(el('p', 'co-fnb-hint', 'Không có món nào khớp “' + find.value.trim() + '”.'));
  };
  find.addEventListener('input', () => {
    d.menuFind = find.value;
    drawList();
  });
  drawList();
  box.append(el('div', 'co-pick-label', 'Chọn món'), find, chips, list);
  // giỏ hàng: món đã chọn + tổng + nút lên đơn, gộp một khối ở cuối
  const n = d.cart.reduce((s, x) => s + x.qty, 0),
    sub = d.cart.reduce((s, x) => s + x.price * x.qty, 0);
  const cart = el('div', 'co-cart' + (n ? '' : ' empty'));
  if (!n) cart.append(el('div', 'co-cart-head', '🛒 Chưa chọn món — bấm ＋ ở món khách gọi'));
  else {
    cart.append(el('div', 'co-cart-head', '🛒 Khách gọi · ' + n + ' phần'));
    for (const it of d.cart) {
      const r = el('div', 'co-cart-row');
      r.append(el('span', null, it.qty + ' × ' + it.name), el('b', null, money(it.price * it.qty)));
      cart.append(r);
    }
    const t = el('div', 'co-cart-sum');
    t.append(el('span', null, 'Tổng tiền món'), el('b', null, money(sub)));
    cart.append(t);
  }
  box.append(cart);
  const make = btn(n ? 'Lên đơn & tạo QR · ' + money(sub) : 'Lên đơn & tạo QR', 'primary co-make');
  make.disabled = !n;
  make.title = 'Tạo đơn và bill QR thanh toán; nhân viên xem lại rồi tự bấm gửi khách.';
  make.addEventListener('click', () =>
    act(
      make,
      async (id) => {
        clearTimeout(saveTimer);
        const dd = data(id),
          pick = dd.dShip; // địa chỉ giao chọn ở tab Giao hàng → giao tận nơi; không có → mang về
        if (pick && pick.fee == null)
          throw new Error(
            'Địa chỉ giao ngoài vùng giao của quán — kiểm tra lại với chủ quán trước khi lên đơn giao hàng.',
          );
        await saveNow(id); // tên/SĐT/địa chỉ đang gõ dở cũng được dùng
        dd.order = await api(base(id) + '/orders', {
          method: 'POST',
          body: JSON.stringify({
            fulfillment: pick ? 'delivery' : 'takeaway',
            items: dd.cart.map(({ menu_item_id, qty }) => ({ menu_item_id, qty })),
            guest_name: dd.name,
            guest_phone: dd.phone,
            ...(pick
              ? { address: dd.dShip.address, delivery_fee: dd.dShip.fee, delivery_km: dd.dShip.km }
              : {}),
          }),
        });
        dd.cart = [];
      },
      '✅ Đã lên đơn — kiểm tra bill QR rồi bấm “Gửi khách”.',
    ),
  );
  box.append(make, el('p', 'co-fnb-hint co-pick-next', 'Lên đơn xong: xem bill QR rồi bấm “Gửi khách”.'));
}
