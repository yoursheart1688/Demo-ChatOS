// Gửi ảnh / tệp cho khách (khay tệp chờ gửi) + cuộn xem tin cũ.
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js theo thứ tự tên.
// ---------- attachments (staff -> guest) ----------
const MAX_FILE = 20 * 1024 * 1024;
const ALLOWED =
  /^(image\/(jpeg|png|webp|gif)|application\/pdf|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet))$/;
function addFiles(files) {
  const c = current();
  if (!c) return;
  const pending = pendingOf(c.id);
  for (const f of files) {
    if (!ALLOWED.test(f.type)) {
      status.hidden = false;
      status.textContent =
        'Không hỗ trợ tệp “' + f.name + '”. Chỉ nhận ảnh JPG/PNG/WEBP/GIF, PDF, Word, Excel.';
      continue;
    }
    if (f.size > MAX_FILE) {
      status.hidden = false;
      status.textContent = '“' + f.name + '” quá lớn (tối đa 20 MB).';
      continue;
    }
    pending.push({ file: f, url: f.type.startsWith('image/') ? URL.createObjectURL(f) : '' });
  }
  drawTray();
}
function drawTray() {
  const id = state.selected,
    pending = pendingOf(id),
    busy = uploading.has(id);
  tray.replaceChildren();
  tray.hidden = !pending.length;
  tray.classList.toggle('busy', busy);
  send.disabled = attachBtn.disabled = busy;
  pending.forEach((p) => {
    const item = el('div', 'co-tray-item');
    if (p.url) {
      const im = el('img');
      im.src = p.url;
      im.alt = p.file.name;
      item.append(im);
    } else item.append(el('span', 'co-att-ico', '📄'));
    item.append(el('span', 'co-tray-name', p.file.name), el('small', null, fmtSize(p.file.size)));
    const x = el('button', 'co-tray-x', '✕');
    x.type = 'button';
    x.hidden = busy;
    x.setAttribute('aria-label', 'Bỏ ' + p.file.name);
    x.addEventListener('click', () => {
      dropFile(id, p);
      drawTray();
    });
    item.append(x);
    tray.append(item);
  });
}
function dropFile(id, p) {
  if (p.url) URL.revokeObjectURL(p.url);
  trays.set(
    id,
    pendingOf(id).filter((x) => x !== p),
  );
}
async function sendFiles(caption) {
  const c = current();
  if (!c) return;
  const items = pendingOf(c.id).slice();
  let sent = 0;
  const text = caption.trim() || items[0].caption || '';
  uploading.add(c.id);
  drawTray();
  try {
    for (const p of items) {
      const q = new URLSearchParams({ filename: p.file.name });
      if (sent === 0 && text) q.set('caption', text);
      p.idempotencyKey ||= (crypto.randomUUID ? crypto.randomUUID() : 'file-' + Date.now() + '-' + Math.random().toString(16).slice(2));
      const res = await fetch(
        '/api/v1/inbox/conversations/' + encodeURIComponent(c.id) + '/attachments?' + q,
        {
          method: 'POST',
          headers: { 'content-type': p.file.type, 'x-staff-token': state.token, 'idempotency-key': p.idempotencyKey },
          body: p.file,
        },
      );
      if (res.status === 401) {
        showLogin();
        throw new Error('cần đăng nhập lại');
      }
      const body = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(res.status === 404 ? 'máy chủ chưa hỗ trợ gửi tệp' : body.error || res.statusText);
      sent += 1;
      dropFile(c.id, p);
      drawTray();
      if (body && body.id) upsertMessage(body);
    }
    c.last_staff_at = new Date().toISOString();
    if (c.mode === 'human') c.mode = 'ai';
    renderHead();
    renderList();
  } catch (e) {
    // giữ lời nhắn kèm để gửi lại: trả về ô nhập nếu còn ở hội thoại này, không thì giữ theo tệp
    if (text && sent === 0) {
      if (state.selected === c.id && !input.value) {
        input.value = text;
        items[0].caption = '';
      } else items[0].caption = text;
    }
    status.hidden = false;
    status.textContent = 'Gửi tệp không thành công: ' + e.message;
  } finally {
    uploading.delete(c.id);
    drawTray();
  }
}
attachBtn.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  addFiles([...fileInput.files]);
  fileInput.value = '';
});
conv.addEventListener('dragover', (e) => {
  if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) {
    e.preventDefault();
    conv.classList.add('drop');
  }
});
conv.addEventListener('dragleave', (e) => {
  if (e.target === conv) conv.classList.remove('drop');
});
conv.addEventListener('drop', (e) => {
  if (!e.dataTransfer || !e.dataTransfer.files.length) return;
  e.preventDefault();
  conv.classList.remove('drop');
  addFiles([...e.dataTransfer.files]);
});
input.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) {
    e.preventDefault();
    addFiles(files);
  }
});
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    form.requestSubmit();
  }
});
input.addEventListener('input', () => {
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 120) + 'px';
});
msgs.addEventListener(
  'scroll',
  () => {
    if (msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 80) state.unseenBelow = 0;
    updateDown();
    if (msgs.scrollTop < 80) loadOlder();
  },
  { passive: true },
);
down.addEventListener('click', () => {
  msgs.scrollTo({ top: msgs.scrollHeight, behavior: smoothOk() ? 'smooth' : 'auto' });
  state.unseenBelow = 0;
  updateDown();
});
function smoothOk() {
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// Scrolling up near the top fetches the previous page and keeps the reader's place.
async function loadOlder() {
  const id = state.selected;
  const items = state.messages.get(id);
  if (state.loadingOlder || !items || !items.length || !state.hasOlder.get(id)) return;
  state.loadingOlder = true;
  try {
    const older = await api(
      '/api/v1/inbox/conversations/' +
        encodeURIComponent(id) +
        '/messages?limit=' +
        PAGE +
        '&before=' +
        encodeURIComponent(items[0].created_at),
    );
    state.hasOlder.set(id, older.length === PAGE);
    const known = new Set(items.map((m) => m.id));
    items.unshift(...older.filter((m) => !known.has(m.id)));
  } catch {
    /* keep what we have; the next scroll retries */
  } finally {
    state.loadingOlder = false;
  }
  if (state.selected !== id) return;
  const fromBottom = msgs.scrollHeight - msgs.scrollTop;
  renderMessages(false);
  msgs.scrollTop = msgs.scrollHeight - fromBottom;
}

// ---------- right panel: "Tích Hợp ChatOS" ----------
// Panel phải: thông tin khách (AI điền khi bấm “✦ Tích hợp”), đơn món + shipper + QR thanh toán, đặt bàn, ghi chú.
