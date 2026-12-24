// Sự kiện bấm / gõ của cột trái và khung giữa (bộ lọc, tìm, chọn chat, gửi tin).
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js theo thứ tự tên.
// ---------- events ----------
chips.addEventListener('click', (e) => {
  const b = e.target.closest('[data-filter]');
  if (!b) return;
  state.filter = b.dataset.filter;
  for (const x of chips.children) x.setAttribute('aria-pressed', String(x === b));
  renderList();
});
searchInput.addEventListener('input', () => {
  state.q = searchInput.value.trim();
  renderList();
});
list.addEventListener('click', async (e) => {
  const action = e.target.closest('[data-action]');
  if (action) {
    e.preventDefault();
    e.stopPropagation();
    const id = action.dataset.id;
    const row = state.rows.find((c) => c.id === id);
    if (!row) return;
    action.closest('details')?.removeAttribute('open');
    try {
      if (action.dataset.action === 'pin') {
        const result = await api('/api/v1/inbox/conversations/' + encodeURIComponent(id) + '/pin', {
          method: 'POST',
          body: JSON.stringify({ pinned: !row.is_pinned }),
        });
        row.is_pinned = result.is_pinned;
        state.rows.sort(compareRows);
        renderList();
      } else if (
        action.dataset.action === 'delete' &&
        window.confirm('Xóa đoạn chat này và toàn bộ tin nhắn?')
      ) {
        await api('/api/v1/inbox/conversations/' + encodeURIComponent(id), { method: 'DELETE' });
        state.rows = state.rows.filter((c) => c.id !== id);
        state.messages.delete(id);
        state.lastRole.delete(id);
        state.hasOlder.delete(id);
        info.forget(id);
        if (state.selected === id) select(BOOKING_ID);
        else renderList();
      }
    } catch (err) {
      status.hidden = false;
      status.textContent = 'Không thực hiện được thao tác: ' + err.message;
    }
    return;
  }
  if (e.target.closest('.co-actions')) return;
  const li = e.target.closest('[data-id]');
  if (li) select(li.dataset.id);
});
list.addEventListener('keydown', (e) => {
  const ids = [...list.querySelectorAll('[data-id]')].map((n) => n.dataset.id);
  const i = ids.indexOf(state.selected);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const next = ids[Math.max(0, Math.min(ids.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (next) {
      select(next);
      list.querySelector('[data-id="' + CSS.escape(next) + '"]')?.scrollIntoView({ block: 'nearest' });
      list.focus();
    }
  }
});
back.addEventListener('click', () => {
  root.classList.remove('open');
});
bookingBack.addEventListener('click', () => {
  root.classList.remove('open');
});
root.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (root.classList.contains('info-open')) {
    root.classList.remove('info-open');
    return;
  }
  if (root.classList.contains('open')) root.classList.remove('open');
});
form.addEventListener('submit', (e) => {
  e.preventDefault();
  if (rec) return;
  if (editing) {
    saveEdit();
    return;
  }
  if (uploading.has(state.selected)) return;
  const t = input.value;
  input.value = '';
  input.style.height = '';
  translationPreview.hidden = true;
  if (pendingOf(state.selected).length) sendFiles(t);
  else sendText(t);
});
