// Khung giữa: mở 1 chat, đầu chat (tên, AI đang tạm dừng), vẽ danh sách tin nhắn.
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js theo thứ tự tên.
// ---------- conversation ----------
function current() {
  return state.rows.find((c) => c.id === state.selected);
}
async function select(id) {
  stopMic(); // không để bản ghi rơi sang hội thoại khác
  if (id !== state.selected) resetVoices();
  translationPreview.hidden = true;
  endEdit();
  state.selected = id;
  drawVoice();
  drawTray();
  root.classList.add('open');
  renderList();
  info.show(id);
  if (id === BOOKING_ID) {
    conv.hidden = true;
    booking.hidden = false;
    return;
  }
  booking.hidden = true;
  conv.hidden = false;
  renderHead();
  loadSuggestions(id);
  msgs.textContent = '';
  msgs.append(el('div', 'co-placeholder', 'Đang tải tin nhắn…'));
  try {
    loadSuggestions(id);
    const items = await api(
      '/api/v1/inbox/conversations/' + encodeURIComponent(id) + '/messages?limit=' + PAGE,
    );
    state.messages.set(id, items);
    state.hasOlder.set(id, items.length === PAGE);
    if (items.length) state.lastRole.set(id, items[items.length - 1].role);
    if (state.selected !== id) return;
    renderMessages(true);
    markRead(id);
  } catch (e) {
    if (state.selected === id) {
      msgs.textContent = '';
      msgs.append(el('div', 'co-placeholder', 'Không tải được tin nhắn.'));
    }
  }
  if (window.matchMedia('(min-width: 761px)').matches) input.focus({ preventScroll: true });
}
const PAUSE_MS = 10 * 60 * 1000;
let aiTimer = null;
function aiPausedFor(c) {
  // còn bao lâu AI tạm dừng (0 = AI đang trả lời)
  if (c.mode === 'human') return Infinity;
  if (!c.last_staff_at || c.qr_sent) return 0;
  const staff = Date.parse(c.last_staff_at);
  if (c.ai_resumed_at && Date.parse(c.ai_resumed_at) >= staff) return 0;
  return Math.max(0, staff + PAUSE_MS - Date.now());
}
aiBack.addEventListener('click', async () => {
  const c = current();
  if (!c) return;
  aiBack.disabled = true;
  try {
    Object.assign(
      c,
      await api('/api/v1/inbox/conversations/' + encodeURIComponent(c.id) + '/handoff', {
        method: 'POST',
        body: JSON.stringify({ to: 'ai' }),
      }),
    );
    say('🤖 AI đã trả lời khách tiếp.');
    renderHead();
    renderList();
  } catch (e) {
    say('Chưa gọi được AI: ' + e.message);
  } finally {
    aiBack.disabled = false;
  }
});
function renderHead() {
  const c = current();
  if (!c) return;
  const wait = aiPausedFor(c);
  aiBack.hidden = !wait;
  clearTimeout(aiTimer);
  if (wait && wait !== Infinity)
    aiTimer = setTimeout(() => {
      if (current() === c) renderHead();
    }, wait + 500); // hết 10 phút → AI tự trả lời lại, ẩn nút
  headAvatarSlot.replaceChildren(avatar(c, 42));
  headName.textContent = displayName(c);
  const languageLabel =
    { vi: 'Tiếng Việt', en: 'English', ko: '한국어', zh: '中文', ja: '日本語' }[c.guest_language] ||
    'Tiếng Việt';
  translateBtn.hidden = c.guest_language === 'vi';
  translateBtn.textContent = 'Dịch sang ' + languageLabel;
  // dòng tóm tắt dưới tên khách: đơn món (đặt bàn chỉ xem ở tab Đặt bàn)
  const parts = [];
  if (c.order_code)
    parts.push(
      (c.order_fulfillment === 'delivery' ? '🛵 ' : '🥡 ') +
        c.order_code +
        ' · ' +
        orderLabel(c.order_status) +
        ' · ' +
        Number(c.order_total || 0).toLocaleString('vi-VN') +
        ' ₫',
    );
  if (c.needs_staff_at) parts.unshift('🔔 ' + (c.needs_staff_reason || 'Cần nhân viên xử lý'));
  res.hidden = !parts.length;
  res.textContent = parts.join('   ');
  res.classList.toggle('needs-staff', !!c.needs_staff_at);
}
function topicLabel(topic) {
  if (topic === 'payment') return 'Thanh toán';
  if (topic === 'policy') return 'Chính sách huỷ/hoàn cọc';
  if (topic === 'near') return 'Khoảng cách';
  if (topic.startsWith('amen:')) {
    const amenity = topic.slice(5);
    const names = {
      parking: 'chỗ đậu xe',
      wifi: 'Wi-Fi',
      breakfast: 'bữa sáng',
      kitchen: 'bếp nấu ăn',
      pool: 'hồ bơi',
      laundry: 'giặt ủi',
      smoking: 'việc hút thuốc',
      heating: 'máy sưởi',
      'air conditioning': 'điều hoà',
      'hot water': 'nước nóng',
      'hair dryer': 'máy sấy tóc',
      TV: 'TV',
      elevator: 'thang máy',
      'EV charging': 'sạc xe điện',
      'motorbike rental': 'thuê xe máy',
      BBQ: 'BBQ',
    };
    return 'Tiện ích: ' + (names[amenity] || amenity.replaceAll('_', ' '));
  }
  return 'Khác';
}
async function showOwnerQuestions() {
  questionsList.replaceChildren(el('div', 'co-placeholder', 'Đang tải câu hỏi…'));
  questionsOverlay.hidden = false;
  try {
    const rows = await api('/api/v1/inbox/open-questions');
    questionsList.replaceChildren();
    if (!rows.length)
      questionsList.append(el('div', 'co-placeholder', 'Chưa có câu hỏi nào cần chủ nhà trả lời.'));
    for (const q of rows) {
      const card = el('article', 'co-owner-question');
      card.append(el('strong', null, topicLabel(q.topic)), el('p', null, q.question));
      const answer = el('textarea');
      answer.placeholder = 'Câu trả lời của chủ nhà';
      answer.setAttribute('aria-label', 'Câu trả lời của chủ nhà');
      const save = el('button', 'co-btn primary', 'Lưu');
      save.type = 'button';
      save.addEventListener('click', async () => {
        if (!answer.value.trim()) {
          answer.focus();
          return;
        }
        save.disabled = true;
        try {
          await api('/api/v1/inbox/open-questions/' + encodeURIComponent(q.id) + '/answer', {
            method: 'POST',
            body: JSON.stringify({ answer: answer.value }),
          });
          card.remove();
          if (!questionsList.children.length)
            questionsList.append(el('div', 'co-placeholder', 'Đã trả lời hết câu hỏi.'));
        } catch (e) {
          status.hidden = false;
          status.textContent = 'Không lưu được câu trả lời: ' + e.message;
          save.disabled = false;
        }
      });
      card.append(answer, save);
      questionsList.append(card);
    }
  } catch (e) {
    questionsList.replaceChildren(el('div', 'co-placeholder', 'Không tải được câu hỏi: ' + e.message));
  }
}
ownerQuestionsBtn.addEventListener('click', showOwnerQuestions);
questionsClose.addEventListener('click', () => {
  questionsOverlay.hidden = true;
});
questionsOverlay.addEventListener('click', (e) => {
  if (e.target === questionsOverlay) questionsOverlay.hidden = true;
});
function orderLabel(s) {
  return (
    {
      confirmed: 'Đã xác nhận',
      preparing: 'Đang làm',
      ready: 'Xong món',
      delivering: 'Đang giao',
      completed: 'Hoàn tất',
      cancelled: 'Đã huỷ',
    }[s] ||
    s ||
    ''
  );
}
function bookingTime(t) {
  return t
    ? new Date(t).toLocaleString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
      })
    : '';
}
function renderMessages(stick) {
  const items = state.messages.get(state.selected) || [];
  const nearBottom = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 80;
  const openMenu = msgs.querySelector('.co-msg-menu[open]')?.dataset.id;
  const voiceFocus = document.activeElement?.closest?.('.co-voice') && document.activeElement;
  msgs.textContent = '';
  if (!items.length) {
    msgs.append(el('div', 'co-placeholder', 'Chưa có tin nhắn.'));
    return;
  }
  if (state.hasOlder.get(state.selected))
    msgs.append(
      el('div', 'co-older', state.loadingOlder ? 'Đang tải tin cũ hơn…' : '↑ Kéo lên để xem tin cũ hơn'),
    );
  let lastDay = null;
  let lastGuestText = '';
  for (const m of items) {
    if (m.role === 'tool') continue; // internal tool results (room JSON etc.) are not chat messages
    const d = new Date(m.created_at);
    if (m.delivery_status === 'draft') continue; // nháp cũ (chế độ Duyệt đã bỏ) không hiện
    if (!lastDay || !sameDay(lastDay, d)) {
      msgs.append(el('div', 'co-day', fmtDay(d)));
      lastDay = d;
    }
    if (m.role === 'note') {
      const n = el(
        'div',
        'co-note' + (/^✅/.test(m.content) ? ' ok' : /^❌/.test(m.content) ? ' bad' : ''),
        m.content || '',
      );
      n.append(
        el(
          'small',
          null,
          '🔒 Chỉ nhân viên thấy · ' + d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
        ),
      );
      msgs.append(n);
      continue;
    }
    msgs.append(bubble(m, lastGuestText));
    if (m.role === 'guest') lastGuestText = m.content || '';
  }
  if (openMenu) {
    const d = msgs.querySelector('.co-msg-menu[data-id="' + CSS.escape(openMenu) + '"]');
    if (d) d.open = true;
  } // tin mới tới không làm đóng menu đang mở
  if (stick || nearBottom) {
    msgs.scrollTop = msgs.scrollHeight;
    state.unseenBelow = 0;
  }
  if (voiceFocus && voiceFocus.isConnected) voiceFocus.focus({ preventScroll: true });
  if (playing && !playing.node.isConnected) pauseVoice(); // tin đang nghe vừa bị xoá / thu hồi
  updateDown();
}
