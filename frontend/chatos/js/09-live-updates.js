// Cập nhật trực tiếp (SSE): tin mới, chat mới, đơn / bàn thay đổi từ máy khác.
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js theo thứ tự tên.
// ---------- live updates (SSE over fetch so the staff header can be sent) ----------
let streamAbort = null;
async function connect() {
  if (streamAbort) streamAbort.abort();
  streamAbort = new AbortController();
  try {
    const res = await fetch('/api/v1/inbox/stream', {
      headers: { 'x-staff-token': state.token },
      signal: streamAbort.signal,
    });
    if (res.status === 401) {
      showLogin();
      return;
    }
    if (!res.ok || !res.body) throw new Error('stream ' + res.status);
    status.hidden = true;
    setLive(true);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        let name = 'message';
        let data = '';
        for (const line of chunk.split('\n')) {
          if (line.startsWith('event:')) name = line.slice(6).trim();
          else if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (data) {
          try {
            onEvent(name, JSON.parse(data));
          } catch {
            /* ignore bad frame */
          }
        }
      }
    }
    throw new Error('stream closed');
  } catch (e) {
    if (e.name === 'AbortError') return;
    setLive(false);
    status.hidden = false;
    status.textContent = 'Mất kết nối thời gian thực, đang kết nối lại…';
    setTimeout(() => {
      loadList();
      connect();
    }, 3000);
  }
}
function onEvent(name, data) {
  if (name === 'message.created' || name === 'message.updated') {
    upsertMessage(data);
    if (
      data.role === 'guest' &&
      data.conversation_id === state.selected &&
      document.visibilityState === 'visible'
    )
      markRead(data.conversation_id);
  } else if (name === 'message.deleted') {
    removeMessage(data);
  } else if (name === 'conversation.updated') {
    const i = state.rows.findIndex((r) => r.id === data.id);
    if (i < 0) {
      loadList();
      return;
    }
    const row = state.rows[i];
    Object.assign(row, data);
    if ('last_message_preview' in data) row.preview = data.last_message_preview;
    if (data.conversation_id === undefined && data.id === state.selected) renderHead();
    state.rows.sort(compareRows);
    if (row.id === state.selected && Number(row.unread_count) > 0 && document.visibilityState === 'visible') {
      markRead(row.id);
      return;
    }
    renderList();
  } else if (
    name === 'profile.updated' ||
    name === 'summary.updated' ||
    name === 'order.updated' ||
    name === 'booking.updated'
  ) {
    if (name === 'profile.updated') syncProfileToRow(data);
    // đơn / đặt bàn đổi → cập nhật nhãn trong danh sách và dòng tóm tắt đầu khung chat
    const row =
      (name === 'order.updated' || name === 'booking.updated') &&
      state.rows.find((r) => r.id === data.conversation_id);
    if (row && name === 'order.updated')
      Object.assign(row, {
        order_code: data.code,
        order_status: data.status,
        order_total: data.total,
        order_fulfillment: data.fulfillment,
        order_payment: data.payment_status,
      });
    if (row && name === 'booking.updated')
      Object.assign(row, {
        booking_code: data.code,
        booking_status: data.status,
        booking_at: data.booked_at,
        booking_party: data.party_size,
      });
    if (row) {
      renderList();
      if (row.id === state.selected) renderHead();
    }
    info.onEvent(name, data);
  } else if (name === 'conversation.deleted') {
    state.rows = state.rows.filter((r) => r.id !== data.id);
    state.messages.delete(data.id);
    state.lastRole.delete(data.id);
    state.hasOlder.delete(data.id);
    info.forget(data.id);
    if (state.selected === data.id) select(BOOKING_ID);
    else renderList();
  }
}
