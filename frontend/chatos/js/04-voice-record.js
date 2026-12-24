// Ghi âm tin nhắn thoại: nút micro, thanh ghi âm, sóng âm, gửi bản ghi.
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js theo thứ tự tên.
// Tin nhắn thoại: bấm micro → thanh ghi âm (huỷ · sóng âm · đồng hồ · gửi). Esc / đổi hội thoại = huỷ.
const micBtn = iconBtn('co-mic', 'mic', 'Ghi âm tin nhắn thoại');
micBtn.hidden = !(window.MediaRecorder && navigator.mediaDevices);
const recBar = el('div', 'co-rec');
recBar.hidden = true;
recBar.setAttribute('role', 'group');
recBar.setAttribute('aria-label', 'Đang ghi âm');
const recCancel = iconBtn('co-rec-cancel', 'trash', 'Huỷ ghi âm (Esc)'),
  recSend = iconBtn('co-send', 'send', 'Gửi tin nhắn thoại');
const recWave = el('canvas', 'co-rec-wave');
recWave.setAttribute('aria-hidden', 'true');
const recTime = el('span', 'co-rec-time', '0:00');
recBar.append(recCancel, el('i', 'co-rec-dot'), recTime, recWave, recSend);
const voiceRow = el('div', 'co-voice-out');
voiceRow.hidden = true;
voiceRow.setAttribute('role', 'status');
const voiceOut = new Map(); // hội thoại → bản ghi đang gửi / chưa gửi được { blob, seconds, sending, error }
let rec = null; // lần ghi hiện tại; gán ngay khi bấm, trước cả lúc trình duyệt hỏi quyền
function drawVoice() {
  form.classList.toggle('recording', !!rec);
  recBar.hidden = !rec;
  const v = voiceOut.get(state.selected);
  voiceRow.hidden = !v;
  micBtn.disabled = !!v;
  voiceRow.replaceChildren();
  if (!v) return;
  voiceRow.classList.toggle('bad', !v.sending);
  voiceRow.append(
    icon('mic'),
    el(
      'span',
      null,
      v.sending
        ? 'Đang gửi tin thoại ' + clock(v.seconds) + '…'
        : 'Tin thoại ' + clock(v.seconds) + ' chưa gửi: ' + v.error,
    ),
  );
  if (v.sending) return;
  const id = state.selected,
    again = el('button', 'again', 'Gửi'),
    drop = el('button', null, 'Bỏ');
  again.type = drop.type = 'button';
  again.addEventListener('click', () => sendVoice(id));
  drop.addEventListener('click', () => {
    voiceOut.delete(id);
    drawVoice();
  });
  voiceRow.append(again, drop);
}
function drawWave(r) {
  const w = recWave.clientWidth,
    h = recWave.clientHeight,
    dpr = window.devicePixelRatio || 1;
  if (!w) return;
  recWave.width = w * dpr;
  recWave.height = h * dpr;
  const g = recWave.getContext('2d');
  g.scale(dpr, dpr);
  g.fillStyle = getComputedStyle(recWave).color;
  const bars = r.levels.slice(-Math.floor(w / 5));
  bars.forEach((v, i) => {
    const bh = Math.max(3, v * h),
      x = w - (bars.length - i) * 5;
    g.beginPath();
    g.roundRect(x, (h - bh) / 2, 3, bh, 1.5);
    g.fill();
  });
}
// Mọi đường thoát đều qua đây: tắt micro, đồng hồ, bộ đo âm lượng
function endRec(r) {
  clearInterval(r.timer);
  if (r.stream) r.stream.getTracks().forEach((t) => t.stop());
  if (r.audio) r.audio.close().catch(() => {});
  if (rec === r) {
    rec = null;
    drawVoice();
  }
}
function stopMic(cancel = true) {
  const r = rec;
  if (!r || r.ended) return;
  r.cancelled = cancel || !r.recorder;
  r.ended = Date.now();
  if (r.recorder && r.recorder.state !== 'inactive') r.recorder.stop();
  if (r.cancelled) endRec(r);
}
async function sendVoice(convId) {
  const v = voiceOut.get(convId);
  if (!v || v.sending) return;
  v.sending = true;
  drawVoice();
  const type = (v.blob.type || 'audio/webm').split(';')[0],
    ext = type === 'audio/mp4' ? 'm4a' : type.split('/')[1];
  try {
    const q = new URLSearchParams({ filename: 'tin-nhan-thoai-' + v.seconds + 's.' + ext });
    v.idempotencyKey ||= (crypto.randomUUID ? crypto.randomUUID() : 'voice-' + Date.now() + '-' + Math.random().toString(16).slice(2));
    const res = await fetch(
      '/api/v1/inbox/conversations/' + encodeURIComponent(convId) + '/attachments?' + q,
      { method: 'POST', headers: { 'content-type': type, 'x-staff-token': state.token, 'idempotency-key': v.idempotencyKey }, body: v.blob },
    );
    if (res.status === 401) {
      showLogin();
      throw new Error('cần đăng nhập lại');
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || res.statusText || 'máy chủ báo lỗi');
    voiceOut.delete(convId);
    if (body && body.id) upsertMessage(body);
    const c = state.rows.find((x) => x.id === convId);
    if (c) {
      c.last_staff_at = new Date().toISOString();
      if (c.mode === 'human') c.mode = 'ai';
      renderHead();
      renderList();
    }
  } catch (e) {
    v.error = e instanceof TypeError ? 'mất kết nối' : e.message;
    if (state.selected !== convId) say('Có tin nhắn thoại chưa gửi được, mở lại hội thoại đó để gửi.');
  } finally {
    v.sending = false;
    drawVoice();
  }
}
micBtn.addEventListener('click', async () => {
  const c = current();
  if (!c || rec || voiceOut.has(c.id)) return;
  const r = (rec = { convId: c.id, chunks: [], levels: [], started: 0 });
  pauseVoice();
  recTime.textContent = '0:00';
  recSend.disabled = true;
  drawVoice();
  recCancel.focus();
  drawWave(r);
  try {
    r.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    if (rec === r) {
      endRec(r);
      say(
        e.name === 'NotAllowedError'
          ? 'Trình duyệt chưa cho phép dùng micro — bấm biểu tượng bên trái thanh địa chỉ để cho phép.'
          : e.name === 'NotFoundError'
            ? 'Không tìm thấy micro trên máy này.'
            : 'Không mở được micro: ' + e.message,
      );
    }
    return;
  }
  if (rec !== r) {
    endRec(r);
    return;
  } // đã huỷ hoặc đổi hội thoại trong lúc chờ cấp quyền
  try {
    const mime =
      ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) =>
        MediaRecorder.isTypeSupported(t),
      ) || '';
    r.recorder = new MediaRecorder(r.stream, mime ? { mimeType: mime } : undefined);
    r.recorder.ondataavailable = (e) => {
      if (e.data.size) r.chunks.push(e.data);
    };
    r.recorder.onstop = () => {
      const ms = (r.ended || Date.now()) - r.started,
        lost = !r.ended; // dừng mà không ai bấm = micro bị rút / thu quyền
      endRec(r);
      if (r.cancelled) return;
      if (ms < 1000 || !r.chunks.length) {
        say(lost ? 'Micro bị ngắt, chưa ghi được gì.' : 'Bản ghi ngắn hơn 1 giây nên chưa gửi.');
        return;
      }
      voiceOut.set(r.convId, {
        blob: new Blob(r.chunks, { type: r.recorder.mimeType || mime || 'audio/webm' }),
        seconds: Math.round(ms / 1000),
        sending: false,
        error: 'micro bị ngắt giữa chừng',
      });
      if (lost) drawVoice();
      else sendVoice(r.convId);
    };
    r.recorder.start();
    r.started = Date.now();
  } catch (e) {
    r.cancelled = true;
    endRec(r);
    say('Không ghi âm được: ' + e.message);
    return;
  }
  let meter = null,
    buf = null;
  try {
    r.audio = new AudioContext();
    meter = r.audio.createAnalyser();
    meter.fftSize = 1024;
    buf = new Float32Array(1024);
    r.audio.createMediaStreamSource(r.stream).connect(meter);
  } catch {
    meter = null; /* không đo được âm lượng thì vẫn ghi bình thường */
  }
  recSend.disabled = false;
  recSend.focus();
  r.timer = setInterval(
    () => {
      let sum = 0;
      if (meter) {
        meter.getFloatTimeDomainData(buf);
        for (const x of buf) sum += x * x;
      }
      r.levels.push(Math.min(1, Math.sqrt(sum / 1024) * 5));
      if (r.levels.length > 400) r.levels.shift();
      const ms = Date.now() - r.started;
      recTime.textContent = clock(ms / 1000);
      drawWave(r);
      if (ms >= 300000) stopMic(false); // tối đa 5 phút
    },
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 500 : 80,
  );
});
recCancel.addEventListener('click', () => {
  stopMic();
  input.focus();
});
recSend.addEventListener('click', () => {
  stopMic(false);
  input.focus();
});
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Escape' && rec) {
      e.preventDefault();
      e.stopPropagation();
      stopMic();
      input.focus();
    }
  },
  true,
);
input.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && editing) {
    e.preventDefault();
    e.stopPropagation();
    endEdit();
    return;
  }
});
form.append(
  editBar,
  voiceRow,
  recBar,
  attachBtn,
  micBtn,
  fileInput,
  input,
  translateBtn,
  send,
  translationPreview,
);
