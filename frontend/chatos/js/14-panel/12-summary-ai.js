// Panel phải "Tích Hợp ChatOS" — Tóm tắt AI, nút ✦ Tích hợp, nhận cập nhật trực tiếp cho panel. Cuối file: các hàm panel cho phần còn lại của trang dùng.
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js/14-panel (bên trong hàm buildInfoPanel) theo thứ tự tên.
// ---- AI summary + "Tích hợp" ----
async function loadSummary(id) {
  try {
    data(id).summary = await api(base(id) + '/summary');
  } catch {
    /* none yet */
  }
  if (id === currentId) drawSummary();
}
let spinning = 0;
async function analyze(id) {
  if (!isConv(id) || aiBtn.classList.contains('spinning')) return;
  const started = Date.now();
  const ticket = ++spinning;
  aiBtn.classList.add('spinning');
  readBtn.classList.add('spinning');
  aiBtn.setAttribute('aria-busy', 'true');
  say('AI đang đọc đoạn chat và tích hợp thông tin…');
  try {
    const r = await api(base(id) + '/analyze', { method: 'POST', body: '{}' });
    data(id).integrated = true;
    if (r.summary) data(id).summary = r.summary;
    await loadProfile(id);
    // Tích hợp điền Thông tin khách, tóm tắt và chọn sẵn món vào giỏ. Lên đơn, gửi QR, giao hàng nhân viên tự bấm.
    // Chỉ điền khi giỏ trống hoặc giỏ vẫn y như AI chọn lần trước — không ghi đè món nhân viên đã chọn.
    const dd = data(id),
      cart = r.cart || [],
      mine = dd.cart.length && JSON.stringify(dd.cart) !== dd.aiCart;
    const filled = cart.length && !dd.order && !mine;
    if (filled) {
      dd.cart = cart;
      dd.aiCart = JSON.stringify(cart);
      if (id === currentId) render();
      else saveCart(id, dd);
    }
    say(
      filled
        ? 'Đã tích hợp: thông tin khách và ' +
            cart.reduce((s, x) => s + x.qty, 0) +
            ' phần món trong giỏ. Kiểm tra lại ở tab Món rồi lên đơn.'
        : 'Đã tích hợp: thông tin khách đã được cập nhật.',
    );
  } catch (e) {
    say(
      e.message === 'Not Found'
        ? 'AI tóm tắt chưa sẵn sàng trên máy chủ, thử lại sau.'
        : 'Tích hợp chưa thành công: ' + e.message,
      true,
    );
  } finally {
    // keep the spin visible long enough to read as "integrating"
    await new Promise((ok) => setTimeout(ok, Math.max(0, 900 - (Date.now() - started))));
    if (ticket === spinning) {
      aiBtn.classList.remove('spinning');
      readBtn.classList.remove('spinning');
      aiBtn.removeAttribute('aria-busy');
    }
    if (id === currentId) drawSummary();
  }
}
function drawSummary() {
  const s = isConv(currentId) && data().integrated ? data().summary : null;
  insightBody.replaceChildren();
  insightTime.textContent = '';
  if (!isConv(currentId)) {
    insightBody.append(el('p', 'co-sum-empty', 'Chọn một cuộc chat để xem AI tóm tắt.'));
    return;
  }
  if (!s) {
    insightBody.append(el('p', 'co-sum-empty', 'Chưa có tóm tắt. Bấm “✦ Tích hợp” để AI đọc đoạn chat.'));
    return;
  }
  if (s.updated_at) insightTime.textContent = 'Cập nhật ' + fmtTime(s.updated_at);
  if (s.headline) insightBody.append(el('p', 'co-sum-headline', s.headline));
  const chips = el('div', 'co-sum-chips');
  const INTENT_VI = {
    booking: 'Đặt bàn',
    order: 'Đặt món',
    price: 'Hỏi giá',
    pricing: 'Hỏi giá',
    info: 'Hỏi thông tin',
    question: 'Hỏi thông tin',
    change: 'Đổi/huỷ đơn',
    cancel: 'Đổi/huỷ đơn',
    complaint: 'Khiếu nại',
    other: 'Khác',
  };
  if (s.intent)
    chips.append(el('span', 'co-sum-chip intent', INTENT_VI[String(s.intent).toLowerCase()] || s.intent));
  const MOOD_VI = {
    positive: 'Hào hứng',
    excited: 'Hào hứng',
    neutral: 'Bình thường',
    hesitant: 'Phân vân',
    uncertain: 'Phân vân',
    negative: 'Không hài lòng',
    unhappy: 'Không hài lòng',
  };
  const mood = MOOD_VI[String(s.sentiment || '').toLowerCase()] || s.sentiment;
  if (mood) chips.append(el('span', 'co-sum-chip ' + (mood === 'Không hài lòng' ? 'bad' : 'mood'), mood));
  if (chips.children.length) insightBody.append(chips);
  // The staff suggestion comes first — it's what the receptionist acts on.
  if (s.next_action) {
    const n = el('div', 'co-sum-next');
    n.append(el('span', 'co-sum-label', '💡 Gợi ý cho nhân viên'), el('p', null, s.next_action));
    insightBody.append(n);
  }
  const listBlock = (title, items, cls) => {
    if (!Array.isArray(items) || !items.length) return;
    const box = el('div', 'co-sum-list ' + cls);
    box.append(el('span', 'co-sum-label', title));
    const ul = el('ul');
    for (const t of items) ul.append(el('li', null, String(t)));
    box.append(ul);
    insightBody.append(box);
  };
  listBlock('❓ Khách đang hỏi', s.questions, 'q');
  listBlock('⚠️ Khách lo lắng', s.concerns, 'c');
  // Facts the guest gave mostly repeat the form below, so they are folded away.
  if (Array.isArray(s.details) && s.details.length) {
    const fold = el('details', 'co-sum-more');
    fold.append(el('summary', null, 'Thông tin khách đã nêu (' + s.details.length + ')'));
    const dl = el('dl', 'co-sum-details');
    for (const item of s.details) {
      if (!item) continue;
      // accept both {label,value} and plain "Label: value" strings from older server versions
      if (typeof item === 'string') {
        const i = item.indexOf(':');
        dl.append(
          el('dt', null, i > 0 ? item.slice(0, i) : '•'),
          el('dd', null, i > 0 ? item.slice(i + 1).trim() : item),
        );
        continue;
      }
      if (item.label) dl.append(el('dt', null, item.label), el('dd', null, String(item.value ?? '')));
    }
    fold.append(dl);
    insightBody.append(fold);
  }
}

function onEvent(name, payload) {
  const id = payload && payload.conversation_id;
  if (!id) return;
  if (name === 'summary.updated') {
    if (!data(id).integrated) return;
    data(id).summary = payload;
    if (id === currentId) {
      drawSummary();
      // a short spin shows the panel was just re-integrated in the background
      if (!aiBtn.classList.contains('spinning')) {
        aiBtn.classList.add('spinning');
        setTimeout(() => aiBtn.classList.remove('spinning'), 900);
      }
    }
  } else if (name === 'profile.updated') applyProfile(payload);
  else if (name === 'order.updated') {
    const d = data(id);
    if (payload.status === 'cancelled') {
      if (d.order && d.order.id === payload.id) {
        d.order = null;
        if (id === currentId) render();
      }
    } // huỷ ở máy khác → cũng trở về trống
    else if (
      !d.order ||
      d.order.id === payload.id ||
      new Date(payload.created_at) >= new Date(d.order.created_at)
    ) {
      d.order = payload;
      if (id === currentId) render();
    }
  } else if (name === 'booking.updated') {
    const d = data(id);
    if (payload.status === 'cancelled') {
      if (d.booking && d.booking.id === payload.id) {
        d.booking = null;
        if (id === currentId) render();
      }
    } // huỷ ở máy khác → cũng trở về trống
    else if (
      !d.booking ||
      d.booking.id === payload.id ||
      new Date(payload.created_at) >= new Date(d.booking.created_at)
    ) {
      d.booking = payload;
      if (id === currentId) render();
    }
  }
}
show(BOOKING_ID);
// The old /suggest "insights" were the same hard-coded values for every guest, so they are no longer shown;
// the summary card now comes from /summary, /analyze and the 'summary.updated' event.
function setInsights() {
  /* intentionally ignored */
}
// các hàm panel mà phần còn lại của trang dùng (buildInfoPanel trả về)
const panelApi = { panel, handle, show, forget, onEvent, setInsights, loadShop };
