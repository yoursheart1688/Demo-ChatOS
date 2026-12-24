/* Generated from frontend/widget/widget.ts; do not edit directly. */
(()=>{
// Khung chat cho KHÁCH đặt trên web quán. Build: npm run build:widget → frontend/public/widget.js.
// Gắn vào trang: <script src="/widget.js" data-key="…"></script>. Chữ của khách hiển thị bằng textContent.
const script = document.currentScript;
const key = script?.dataset.key || '';
const api = '/api/v1';
const mode = script?.dataset.mode || 'floating';
const target = script?.dataset.target ? document.querySelector(script.dataset.target) : null;
const inline = mode === 'inline' && !!target;
// data-fill="1": inline panel fills its container's height (used inside the ChatOS pane) so the composer is always on screen.
const fill = inline && script?.dataset.fill === '1';
const host = document.createElement('div');
host.className = (inline ? 'hostia-inline' : 'hostia-floating') + (fill ? ' fill' : '');
(inline ? target : document.body).append(host);
const shadow = host.attachShadow({ mode: 'open' });
// Bảng màu chung với frontend/index.html + frontend/chatos/css/01-base.css: xanh đậm thương hiệu, nền trắng – xám nhạt, viền mảnh.
const colors = `:host{display:block;width:100%;--primary:#2454b4;--primary-2:#306cd8;--primary-hover:#1848a8;--tint:#e0f0fd;--background:#eaf5fd;--surface:#fff;--border:#cde3f3;--text:#0c306c;--muted:#3f5f80;--accent:#3ca83c;--success:#0b6b38;--success-bg:#e6f6ed;--warning:#8a4b06;--warning-bg:#fff4e0;--danger:#a12a2a;--danger-bg:#fdeeec;font:14px/1.5 "Be Vietnam Pro",system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--text)}
*{box-sizing:border-box}button,input{font:inherit}
button{cursor:pointer;border:0;border-radius:10px;padding:10px 14px;background:var(--accent);color:#ffffff;font-weight:600;transition:background .15s,opacity .15s}
button:hover:not(:disabled){background:#308448}button:disabled{opacity:.55;cursor:progress}
:focus-visible{outline:2px solid var(--primary-2);outline-offset:2px}
.launcher{position:fixed;right:24px;bottom:24px;width:60px;height:60px;border-radius:50%;background:linear-gradient(140deg,#306cd8,#2454b4);color:#fff;font-size:25px;box-shadow:0 8px 25px #0003;z-index:2147483647}.launcher:hover:not(:disabled){background:var(--primary-hover)}
.panel{position:fixed;right:24px;bottom:96px;width:380px;height:560px;background:var(--background);border:1px solid var(--border);border-radius:16px;box-shadow:0 18px 60px #0003;display:none;overflow:hidden;z-index:2147483647}
.panel.open{display:flex;flex-direction:column}
.panel.inline{position:relative;inset:auto;width:min(760px,100%);height:620px;max-width:100%;margin:0 auto;display:flex;flex-direction:column;border-radius:16px;z-index:auto;box-shadow:0 14px 36px #123d4514}
.head{display:flex;align-items:center;gap:10px;padding:13px 18px;background:linear-gradient(115deg,#0c306c,#2454b4 45%,#306cd8);color:#fff;font-weight:700}
.head small{display:block;color:#cfe6f7;font-size:12px;font-weight:500}
.head .close{margin-left:auto;width:32px;height:32px;padding:0;border-radius:8px;background:transparent;color:#dceefa;font-size:16px;line-height:1}
.head .close:hover{background:#ffffff1f}
.dot{flex:none;width:9px;height:9px;border-radius:50%;background:#3ca83c;box-shadow:0 0 0 3px #3ca83c40}
.scroll{flex:1;min-height:0;overflow:auto;padding:16px}
.scroll::-webkit-scrollbar{width:6px}
.scroll::-webkit-scrollbar-thumb{border-radius:99px;background:#0f2a3029}
.msg{margin:0 0 10px;padding:10px 13px;border:1px solid var(--border);border-radius:14px;border-top-left-radius:4px;background:var(--surface);max-width:88%;white-space:pre-wrap;overflow-wrap:anywhere;box-shadow:0 1px 2px #0f2a300d;animation:msgIn .18s ease-out both}
@keyframes msgIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}
.user{margin-left:auto;border-color:#c9e7bd;border-radius:14px;border-top-right-radius:4px;background:var(--tint)}
.retry{display:inline-block;margin:8px 0 0 8px;padding:5px 9px;border:1px solid var(--border);background:var(--surface);color:var(--primary);font-size:12px}.typing{display:flex;gap:4px;width:max-content;padding:13px 15px}
.typing i{width:7px;height:7px;border-radius:50%;background:#9fb4c8;animation:blink 1.2s infinite both}.typing i:nth-child(2){animation-delay:.2s}.typing i:nth-child(3){animation-delay:.4s}
@keyframes blink{0%,80%,100%{opacity:.3;transform:translateY(0)}40%{opacity:1;transform:translateY(-3px)}}
.quick{display:flex;flex-wrap:wrap;gap:7px;margin:-2px 0 12px}
.quick button{padding:7px 12px;border:1px solid #c9e7bd;border-radius:99px;background:var(--surface);color:var(--primary-2);font-size:13px}
.quick button:hover:not(:disabled){background:var(--tint)}
.payment,.confirmed{min-width:0;overflow-wrap:anywhere;margin-bottom:10px;padding:14px;border:1px solid var(--border);border-radius:14px;background:var(--surface);box-shadow:0 1px 3px #0f2a300f}
.payment{display:grid;gap:6px;justify-items:start}.payment b{font-size:15px}.payment p{margin:0}
.payment img:not(.attachment){padding:8px;border:1px solid var(--border);border-radius:12px;background:#fff}
.confirmed{border-color:#bfe6d0;background:var(--success-bg)}.confirmed h3{margin:0 0 4px;color:var(--success);font-size:16px}.confirmed p{margin:4px 0 0}
.ticket{overflow:hidden;max-width:300px;margin-bottom:12px;padding-bottom:10px;border:1px solid #ffd9a0;border-radius:16px;background:#fffaf0;box-shadow:0 6px 16px #7a3d0024}
.ticket-top{display:grid;justify-items:center;gap:6px;margin-bottom:10px;padding:14px 12px 16px;border-bottom:2px dashed #ffd9a0;background:linear-gradient(135deg,#1a7a38,#0f6a5c);color:#fff}
.ticket-top i{display:grid;place-items:center;width:32px;height:32px;border-radius:50%;background:#fff;color:#1a7a38;font-style:normal;font-weight:800}
.ticket-top span{padding:3px 14px;border-radius:99px;background:#ffd166;color:#4a2400;font-weight:800;letter-spacing:.06em}
.ticket p{display:flex;justify-content:space-between;gap:12px;margin:0;padding:4px 14px;font-size:13px}.ticket p span{flex:none;color:#7a4a14}.ticket p b{min-width:0;overflow-wrap:anywhere;text-align:right}
.attachment{display:block;max-width:100%;height:auto;margin-top:8px;border-radius:10px}.attachment.payment-card{width:min(220px,100%);aspect-ratio:560/640;object-fit:contain}.attachment.qr-fallback{width:150px;height:150px}
.attachment-audio{display:block;width:240px;max-width:100%;height:40px;margin-top:6px}
.attachment-link{display:block;color:var(--primary-2);overflow-wrap:anywhere}
.payment img{max-width:100%;height:auto}
.muted{color:var(--muted);font-size:12px}
.foot{display:flex;padding:11px 12px;border-top:1px solid var(--border);gap:8px;background:var(--surface)}
.foot input{min-width:0;flex:1;border:1px solid var(--border);border-radius:10px;padding:10px 12px;background:var(--background);color:var(--text)}
.foot input:focus{outline:0;border-color:var(--primary-2);background:#fff;box-shadow:0 0 0 3px #306cd829}
.count{margin-bottom:10px;padding:9px 12px;border:1px solid #f3d19c;border-radius:10px;background:var(--warning-bg);color:var(--warning);font-weight:700}
@media(max-width:480px){.panel{inset:0;width:100vw;height:100dvh;border-radius:0}.panel.inline{inset:auto;width:100%;height:80vh;min-height:460px;border-radius:12px}.launcher{right:16px;bottom:16px}}
@media(prefers-reduced-motion:reduce){.typing i,.msg{animation:none}}
.msg{position:relative}.msg.reacted{margin-bottom:20px}
.rx{position:absolute;right:8px;bottom:-14px;display:flex;gap:2px;padding:0 5px;border:1px solid var(--border);border-radius:99px;background:#fff;font-size:13px;line-height:22px;box-shadow:0 1px 3px #0f2a3026}.user .rx{right:auto;left:8px}
.rbtn{position:absolute;top:50%;right:-32px;width:26px;height:26px;padding:0;border:1px solid var(--border);border-radius:50%;background:#fff;color:var(--muted);font-size:15px;line-height:1;opacity:0;transform:translateY(-50%);transition:opacity .12s}.user .rbtn{right:auto;left:-32px}
.rbtn:hover:not(:disabled){background:var(--tint)}.msg:hover .rbtn,.rbtn:focus-visible,.rbtn.open{opacity:1}@media(hover:none){.rbtn{opacity:.75}}
.rbar{position:absolute;z-index:3;bottom:calc(100% + 4px);left:0;display:flex;gap:2px;padding:4px 6px;border:1px solid var(--border);border-radius:99px;background:#fff;box-shadow:0 6px 18px #0f2a3029}.user .rbar{left:auto;right:0}.rbar.down{top:calc(100% + 4px);bottom:auto}
.rbar button{width:34px;height:34px;padding:0;border-radius:50%;background:transparent;font-size:21px;line-height:1;transition:transform .12s}.rbar button:hover:not(:disabled){background:var(--tint);transform:scale(1.2)}.rbar button.on{background:var(--tint)}
:host(.fill){height:100%}.panel.inline.fill{width:100%;height:100%;min-height:0;margin:0;border:0;border-radius:0;box-shadow:none}.fill .scroll{overscroll-behavior:contain}`;
shadow.innerHTML = `<style>${colors}</style>${inline ? '' : `<button class="launcher" aria-label="Mở chat">✉</button>`}<section class="panel ${inline ? 'inline open' : ''}${fill ? ' fill' : ''}"><header class="head"><i class="dot" aria-hidden="true"></i><div>ChatOS Bistro · Đặt món & đặt bàn<small>Thường trả lời ngay</small></div>${inline ? '' : `<button type="button" class="close" aria-label="Đóng chat">✕</button>`}</header><div class="scroll" aria-live="polite"></div><form class="foot"><input placeholder="Nhắn tin…" aria-label="Tin nhắn"><button>Gửi</button></form></section>`;
const q = (s) => shadow.querySelector(s);
const panel = q('.panel'), scroll = q('.scroll'), input = q('.foot input');
const conversationStorageKey = `hostia_conversation:${key}`;
const externalStorageKey = `hostia_external:${key}`;
const pendingStorageKey = `hostia_pending:${key}`;
let conversation = '', state = 'greeting', lastMessageId = 0, sendQueue = Promise.resolve();
try {
    // Scope browser state to this property's public key. A page may embed multiple businesses' widgets.
    conversation = localStorage.getItem(conversationStorageKey) || '';
}
catch { }
function save() {
    try {
        localStorage.setItem(conversationStorageKey, conversation);
    }
    catch { }
}
// Chỉ hiện đúng nội dung tin nhắn — không gắn thẻ ưu đãi / lịch trình tự chế (quy tắc chủ nhà: không giảm giá, không bịa).
function add(text, cls = '') {
    const n = el('div', 'msg ' + cls);
    richText(n, text.trim());
    scroll.append(n);
    scroll.scrollTop = scroll.scrollHeight;
    return n;
}
// AI hay viết **in đậm** kiểu markdown: hiện thành chữ đậm thay vì để lộ dấu ** (chỉ tạo text node / <b>, không dùng innerHTML)
function richText(n, text) {
    text.split(/\*\*(.+?)\*\*/g).forEach((part, i) => {
        if (part)
            n.append(i % 2 ? el('b', '', part) : document.createTextNode(part));
    });
}
function el(tag, cls, text = '') {
    const n = document.createElement(tag);
    n.className = cls;
    n.textContent = text;
    return n;
}
// Tiến trình đặt phòng: 1 Chọn phòng · 2 Giữ phòng · 3 Đặt cọc · 4 Xác nhận
// Nút đang gọi API: khoá lại + đổi chữ để khách không bấm đúp
async function busy(b, label, fn) {
    const old = b.textContent;
    b.disabled = true;
    b.textContent = label;
    try {
        return await fn();
    }
    finally {
        b.disabled = false;
        b.textContent = old;
    }
}
function renderAttachment(parent, a) {
    if (a?.type === 'payment' || a?.action === 'DISPLAY_PAYMENT') {
        const card = el('article', 'payment');
        card.append(el('b', '', 'Thanh toán đơn'));
        if (a.amount)
            card.append(el('p', '', `${Number(a.amount).toLocaleString('vi-VN')} ₫ · ${a.description || ''}`));
        if (a.image_url) {
            const link = el('a', 'attachment-link', 'Xem thẻ thanh toán');
            link.href = a.image_url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            const im = document.createElement('img');
            im.src = a.image_url;
            im.alt = 'Thẻ thanh toán';
            im.className = 'attachment payment-card';
            link.append(im);
            card.append(link);
        }
        else if (a.qr_data_url) {
            const im = document.createElement('img');
            im.src = a.qr_data_url;
            im.alt = 'Mã QR thanh toán';
            im.className = 'attachment qr-fallback';
            card.append(im);
        }
        parent.append(card);
        return;
    }
    const url = String(a?.url || a?.image_url || '');
    if (!url || (!url.startsWith('/media/') && !/^https:\/\//i.test(url)))
        return;
    if (a?.type === 'audio' || String(a?.mime || '').startsWith('audio/')) {
        const au = document.createElement('audio');
        au.controls = true;
        au.preload = 'metadata';
        au.src = url;
        au.className = 'attachment-audio';
        parent.append(au);
        return;
    }
    const link = el('a', 'attachment-link', a.name || 'Mở tệp');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    if (String(a.mime || '').startsWith('image/')) {
        const im = document.createElement('img');
        im.src = url;
        im.alt = a.name || 'Hình ảnh';
        im.className = 'attachment';
        link.textContent = '';
        link.append(im);
    }
    parent.append(link);
}
const shown = new Map();
const renderedActions = new Set();
let changedAfter = new Date(0).toISOString(); // tin đã hiện + mốc thay đổi cuối, để cập nhật khi quán sửa / thu hồi
const data = new Map(); // tin đã hiện, để vẽ lại khi một bên thả cảm xúc
function fillMessage(box, message) {
    data.set(Number(message.id), message);
    box.replaceChildren();
    box.classList.remove('reacted');
    if (message.recalled_at) {
        box.append(el('i', 'muted', 'Tin nhắn đã được thu hồi'));
        return;
    }
    richText(box, String(message.content || ''));
    for (const a of message.attachments || [])
        renderAttachment(box, a);
    if (message.edited_at)
        box.append(el('div', 'muted', 'Đã chỉnh sửa'));
    addReactions(box, message);
}
// Thả cảm xúc như Messenger: ☺ cạnh tin → 6 cảm xúc. Góc dưới bong bóng: cảm xúc của khách và của quán.
const REACTIONS = ['❤️', '😆', '😮', '😢', '😠', '👍'];
function addReactions(box, m) {
    if (!m.id)
        return;
    const mine = m.guest_reaction || null;
    if (mine || m.reaction) {
        box.classList.add('reacted');
        const rx = el('div', 'rx');
        if (m.reaction)
            rx.append(Object.assign(el('span', '', m.reaction), { title: 'Quán thả cảm xúc' }));
        if (mine)
            rx.append(Object.assign(el('span', '', mine), { title: 'Bạn thả cảm xúc' }));
        box.append(rx);
    }
    const btn = el('button', 'rbtn', '☺');
    btn.type = 'button';
    btn.title = 'Thả cảm xúc';
    btn.setAttribute('aria-label', 'Thả cảm xúc');
    btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const open = box.querySelector('.rbar');
        closeBars();
        if (open)
            return;
        const bar = el('div', 'rbar');
        for (const e of REACTIONS) {
            const b = el('button', e === mine ? 'on' : '', e);
            b.type = 'button';
            b.setAttribute('aria-label', (e === mine ? 'Bỏ cảm xúc ' : 'Thả cảm xúc ') + e);
            b.addEventListener('click', (e2) => {
                e2.stopPropagation();
                closeBars();
                void react(box, m, e === mine ? null : e);
            });
            bar.append(b);
        }
        box.append(bar);
        btn.classList.add('open');
        // sát mép trên khung chat thì mở xuống dưới
        if (bar.getBoundingClientRect().top < scroll.getBoundingClientRect().top)
            bar.classList.add('down');
    });
    box.append(btn);
}
const KEYS = ['content', 'recalled_at', 'edited_at', 'reaction', 'guest_reaction', 'assistant_action'];
const changed = (a, b) => !a ||
    KEYS.some((k) => (a[k] ?? null) !== (b[k] ?? null)) ||
    (a.attachments || []).length !== (b.attachments || []).length;
function closeBars() {
    for (const b of shadow.querySelectorAll('.rbar'))
        b.remove();
    for (const b of shadow.querySelectorAll('.rbtn.open'))
        b.classList.remove('open');
}
shadow.addEventListener('click', () => closeBars());
async function react(box, m, emoji) {
    try {
        const r = await apiCall('/chat/messages/' + encodeURIComponent(m.id) + '/reaction', {
            conversation_id: conversation,
            external_user_id: getExternal(),
            emoji,
        });
        fillMessage(box, { ...(data.get(Number(m.id)) || m), ...r });
    }
    catch {
        /* lỗi mạng: giữ nguyên, khách bấm lại được */
    }
}
function addStoredMessage(message) {
    const box = el('div', 'msg ' + (message.role === 'guest' ? 'user' : ''));
    fillMessage(box, message);
    shown.set(Number(message.id), box);
    scroll.append(box);
    scroll.scrollTop = scroll.scrollHeight;
}
async function pollMessages() {
    if (!conversation)
        return;
    try {
        const rows = await apiCall(`/chat/messages?conversation_id=${encodeURIComponent(conversation)}&external_user_id=${encodeURIComponent(getExternal())}&after=${lastMessageId}&changed_after=${encodeURIComponent(changedAfter)}`);
        for (const m of rows) {
            if (m.changed_at && m.changed_at > changedAfter)
                changedAfter = m.changed_at;
            const old = shown.get(Number(m.id));
            if (old) {
                if (changed(data.get(Number(m.id)), m))
                    fillMessage(old, m); // không đổi thì không vẽ lại (giữ thanh cảm xúc đang mở)
            }
            else if (m.role !== 'guest')
                addStoredMessage(m); // tin cũ của khách chưa hiện thì không chèn lại xuống cuối
            if (m.role !== 'guest')
                lastMessageId = Math.max(lastMessageId, Number(m.id));
            renderAssistantAction(m);
        }
    }
    catch (e) {
        /* hội thoại đã bị xoá → quên mã cũ, tin nhắn kế tiếp sẽ tạo hội thoại mới */ if (e?.status === 404) {
            conversation = '';
            lastMessageId = 0;
            save();
        }
    }
}
setInterval(() => void pollMessages(), 2500);
setTimeout(() => void pollMessages(), 300);
async function apiCall(path, body) {
    const r = await fetch(api + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', 'X-HostIA-Key': key },
        body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json();
    if (!r.ok)
        throw Object.assign(new Error(j.error || 'Có lỗi xảy ra'), { status: r.status });
    return j;
}
const PENDING_TTL_MS = 24 * 60 * 60 * 1000;
function readPending() {
    try {
        const raw = localStorage.getItem(pendingStorageKey);
        const parsed = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(parsed))
            return [];
        const now = Date.now();
        return parsed.filter((item) => item && typeof item.id === 'string' && /^[A-Za-z0-9._:-]{8,160}$/.test(item.id) &&
            typeof item.message === 'string' && item.message.length > 0 && item.message.length <= 4000 &&
            Number.isFinite(Number(item.createdAt)) && now - Number(item.createdAt) >= 0 && now - Number(item.createdAt) < PENDING_TTL_MS).slice(-20);
    }
    catch {
        return [];
    }
}
function writePending(items) {
    try {
        if (!items.length)
            localStorage.removeItem(pendingStorageKey);
        else
            localStorage.setItem(pendingStorageKey, JSON.stringify(items.slice(-20)));
    }
    catch { /* private browsing / storage quota: in-memory retry still works */ }
}
function rememberPending(item) {
    const items = readPending().filter((x) => x.id !== item.id);
    items.push(item);
    writePending(items);
}
function forgetPending(id) {
    writePending(readPending().filter((x) => x.id !== id));
}
function queueSend(message, externalMessageId, mine) {
    sendQueue = sendQueue.then(() => sendOne(message, externalMessageId, mine), () => sendOne(message, externalMessageId, mine));
}
async function restore() {
    // A page reload may happen after the server committed a message but before its HTTP ACK
    // reached the browser. Replay with the original key so the server returns the same row.
    for (const item of readPending()) {
        const mine = add(item.message, 'user');
        queueSend(item.message, item.id, mine);
    }
}
// Gợi ý 1 chạm dưới lời chào; ẩn sau khi khách nhắn tin đầu tiên
const QUICK = ['Xem thực đơn', 'Đặt món giao tận nơi', 'Đặt bàn'];
let quick = null;
function greet() {
    if (state === 'greeting') {
        add('Dạ em chào anh/chị! Em có thể giúp xem thực đơn, đặt món mang về / giao tận nơi hoặc đặt bàn ạ.');
        quick = el('div', 'quick');
        for (const t of QUICK) {
            const b = el('button', '', t);
            b.type = 'button';
            b.addEventListener('click', () => void send(t));
            quick.append(b);
        }
        scroll.append(quick);
        state = 'asking';
        void restore();
    }
}
if (inline)
    greet();
else {
    q('.launcher').addEventListener('click', () => {
        panel.classList.toggle('open');
        if (panel.classList.contains('open')) {
            greet();
            input.focus();
        }
    });
    q('.close').addEventListener('click', () => panel.classList.remove('open'));
}
async function sendOne(message, externalMessageId, mine) {
    const typing = el('div', 'msg typing');
    typing.setAttribute('aria-label', 'Nhân viên đang trả lời');
    typing.append(el('i', ''), el('i', ''), el('i', ''));
    scroll.append(typing);
    scroll.scrollTop = scroll.scrollHeight;
    try {
        const payload = {
            property_id: '',
            conversation_id: conversation || undefined,
            external_user_id: getExternal(),
            external_message_id: externalMessageId,
            message,
        };
        let out;
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                out = await apiCall('/chat/message', payload);
                break;
            }
            catch (error) {
                const retryable = !error?.status || [502, 503, 504].includes(Number(error.status));
                if (!retryable || attempt === 2)
                    throw error;
                await new Promise((resolve) => setTimeout(resolve, 500 * (2 ** attempt)));
            }
        }
        conversation = out.conversation_id;
        save();
        forgetPending(externalMessageId);
        const own = out.inbound_message;
        if (mine && own?.id) {
            shown.set(Number(own.id), mine);
            fillMessage(mine, { ...own, role: 'guest' });
        }
        typing.remove();
        /* mốc lastMessageId chỉ do poll dời, để không nhảy qua tin nhân viên gửi sát lúc AI trả lời */ /* Poll có thể đã hiện câu trả lời trong lúc request chưa xong, nên chỉ thêm nếu chưa có trong map. */ const reply = out.ai_reply || (out.message?.role === 'ai' ? out.message : null);
        if (reply && !shown.has(Number(reply.id)))
            addStoredMessage(reply);
        /* DISPLAY_ROOM_CARDS: không chèn thẻ phòng / form điền vào chat — AI đã liệt kê phòng trong câu trả lời; khách đồng ý đặt thì AI hỏi thông tin bằng lời */ if (out.action?.type === 'ORDER')
            showOrder(out.action.data);
        if (out.action?.type === 'BOOKING')
            showBooking(out.action.data);
        if (out.action?.type === 'HANDOFF') {
            state = 'handoff';
            add('Yêu cầu đã được chuyển đến nhân viên.', '');
        }
    }
    catch (e) {
        typing.remove();
        const terminalClientError = [400, 401, 403, 404, 413, 422].includes(Number(e?.status));
        if (terminalClientError)
            forgetPending(externalMessageId);
        add(e.message || 'Không gửi được tin nhắn.');
        if (mine && !terminalClientError) {
            const retry = el('button', 'retry', 'Gửi lại');
            retry.type = 'button';
            retry.addEventListener('click', () => {
                retry.remove();
                rememberPending({ id: externalMessageId, message, createdAt: Date.now() });
                queueSend(message, externalMessageId, mine);
            }, { once: true });
            mine.append(retry);
        }
    }
}
function send(message) {
    if (!message)
        return;
    quick?.remove();
    quick = null;
    const mine = add(message, 'user');
    const typing = scroll.querySelector('.typing');
    if (typing)
        scroll.append(typing);
    const externalMessageId = typeof crypto?.randomUUID === 'function'
        ? crypto.randomUUID()
        : `widget-${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
    rememberPending({ id: externalMessageId, message, createdAt: Date.now() });
    queueSend(message, externalMessageId, mine);
}
q('.foot').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const message = input.value.trim();
    if (!message)
        return;
    input.value = '';
    input.focus();
    send(message);
});
let fallbackExternalId = '';
function getExternal() {
    try {
        let id = localStorage.getItem(externalStorageKey);
        if (!id) {
            id = crypto.randomUUID();
            localStorage.setItem(externalStorageKey, id);
        }
        return id;
    }
    catch {
        if (!fallbackExternalId)
            fallbackExternalId = 'guest-' + (typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
        return fallbackExternalId;
    }
}
const vnd = (n) => Number(n || 0).toLocaleString('vi-VN') + ' ₫';
// Biên nhận đơn / đặt bàn trong chat (chỉ để xem, không phải form điền)
function showOrder(o) {
    const c = el('div', 'confirmed');
    c.append(el('h3', '', `✓ Đã lên đơn ${o.code}`));
    for (const it of o.items || [])
        c.append(el('p', '', `${it.qty} × ${it.name} — ${vnd(it.price * it.qty)}`));
    if (Number(o.delivery_fee))
        c.append(el('p', 'muted', `Phí giao hàng ${vnd(o.delivery_fee)}`));
    c.append(el('b', '', `Tổng ${vnd(o.total)}`));
    if (o.fulfillment === 'delivery' && o.address)
        c.append(el('p', 'muted', `Giao tới ${o.address}`));
    scroll.append(c);
    scroll.scrollTop = scroll.scrollHeight;
}
function showBooking(bk) {
    const c = el('div', 'ticket'), top = el('div', 'ticket-top'), at = (o) => new Date(bk.booked_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', ...o });
    top.append(el('i', '', '✓'), el('b', '', 'Đặt bàn thành công'), el('span', '', bk.code));
    c.append(top);
    for (const [k, v] of [
        ['🕒 Giờ đến', at({ hour: '2-digit', minute: '2-digit' })],
        ['📅 Ngày', at({ weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })],
        ['👥 Số người', bk.party_size + ' người'],
        ['🪑 Bàn', [bk.table_code, bk.area].filter(Boolean).join(' · ')],
        ['👤 Khách', bk.guest_name],
        ['📞 Điện thoại', bk.guest_phone],
    ])
        if (v) {
            const r = el('p', '');
            r.append(el('span', '', k), el('b', '', v));
            c.append(r);
        }
    scroll.append(c);
    scroll.scrollTop = scroll.scrollHeight;
}
function renderAssistantAction(message) {
    const id = Number(message?.id);
    const action = message?.assistant_action;
    if (!id || !action || renderedActions.has(id))
        return;
    renderedActions.add(id);
    if (action.type === 'ORDER' && action.data)
        showOrder(action.data);
    else if (action.type === 'BOOKING' && action.data)
        showBooking(action.data);
    else if (action.type === 'HANDOFF') {
        state = 'handoff';
        add('Yêu cầu đã được chuyển đến nhân viên.', '');
    }
}

})();
