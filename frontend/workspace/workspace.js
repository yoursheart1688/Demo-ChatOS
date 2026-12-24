const token = (() => { try { return localStorage.getItem('chatos.token') || ''; } catch { return ''; } })();
const $ = (id) => document.getElementById(id);
const state = { context: null, properties: [], members: [], channels: [], billing: null, settings: null, aiBudget: null };
const headers = { 'x-staff-token': token, 'content-type': 'application/json' };
const fmt = (n) => new Intl.NumberFormat('vi-VN').format(Number(n || 0));
const percent = (used, limit) => limit < 0 ? 100 : Math.max(0, Math.min(100, limit ? used / limit * 100 : 0));
async function api(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { ...headers, ...(options.headers || {}) } });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401) { localStorage.removeItem('chatos.token'); location.replace('/'); throw new Error('Phiên đăng nhập đã hết hạn.'); }
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}
function notice(message, error = false) { $('notice').hidden = false; $('notice').className = `notice${error ? ' error' : ''}`; $('notice').textContent = message; }
function setMeter(id, used, limit) { $(id).style.width = `${percent(used, limit)}%`; }
function showTab(name) {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${name}`));
}
document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
document.querySelectorAll('[data-jump]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.jump)));
function renderSummary() {
  const { organization, property, billing, memberships } = state.context;
  const sub = billing.subscription; const limits = sub.limits || {}; const usage = billing.usage || {};
  $('org-name').textContent = organization.name; $('shop-name').textContent = `${property.name || 'Chi nhánh'} · ${property.slug || ''}`;
  $('plan-name').textContent = sub.plan_name || '—'; $('plan-price').textContent = `${fmt(sub.price_monthly_vnd)} ₫ / tháng`;
  $('plan-status').textContent = sub.status === 'trialing' ? 'Đang dùng thử' : sub.status === 'active' ? 'Đang hoạt động' : 'Cần kiểm tra gói';
  $('trial-label').textContent = sub.trial_ends_at ? `Dùng thử đến ${new Date(sub.trial_ends_at).toLocaleDateString('vi-VN')}` : sub.status;
  $('member-count').textContent = state.members === null ? '—' : fmt(state.members.length); $('seat-limit').textContent = `Giới hạn ${fmt(limits.seats)} nhân viên`;
  $('branch-count').textContent = fmt(state.properties.length); $('branch-limit').textContent = `Giới hạn ${fmt(limits.branches)} chi nhánh`;
  $('message-usage').textContent = fmt(usage.inbound_message); $('message-limit').textContent = `Giới hạn ${fmt(limits.monthly_inbound_messages)} tin/tháng`;
  $('usage-inbound').textContent = `${fmt(usage.inbound_message)} / ${fmt(limits.monthly_inbound_messages)}`;
  $('usage-ai').textContent = `${fmt(usage.ai_credits ?? usage.ai_reply)} / ${fmt(limits.monthly_ai_replies)}`;
  $('usage-channels').textContent = `${fmt(state.channels.length)} / ${fmt(limits.channels)}`;
  setMeter('meter-inbound', usage.inbound_message, limits.monthly_inbound_messages);
  setMeter('meter-ai', usage.ai_credits ?? usage.ai_reply, limits.monthly_ai_replies);
  setMeter('meter-channels', state.channels.length, limits.channels);
  $('branches').replaceChildren();
  for (const item of state.properties) {
    const card = document.createElement('article'); card.className = 'branch';
    const icon = document.createElement('span'); icon.className = 'branch-icon'; icon.textContent = item.is_primary ? '★' : '⌂';
    const text = document.createElement('div'); const name = document.createElement('strong'); name.textContent = item.name;
    const address = document.createElement('small'); address.textContent = `${item.address || ''}${item.is_primary ? ' · Chi nhánh chính' : ''}`;
    text.append(name, address); card.append(icon, text); $('branches').append(card);
  }
}
function renderMembers() {
  const body = $('members-body'); body.replaceChildren();
  if (!state.members.length) { const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 5; td.textContent = 'Chưa có thành viên.'; tr.append(td); body.append(tr); return; }
  const roleLabels = { owner: 'Chủ sở hữu', admin: 'Quản trị', manager: 'Quản lý', agent: 'Nhân viên', viewer: 'Chỉ xem' };
  const actorRole = state.context?.membership?.role;
  for (const user of state.members) {
    const tr = document.createElement('tr');
    const propertyScope = ['owner','admin'].includes(user.role) ? 'Toàn doanh nghiệp' : (user.property_ids?.length ? `${user.property_ids.length} chi nhánh` : 'Chưa cấp chi nhánh');
    for (const value of [ `${user.display_name || user.username} · @${user.username} · ${user.email}`, roleLabels[user.role] || user.role, user.status, propertyScope ]) {
      const td = document.createElement('td'); td.textContent = value; tr.append(td);
    }
    const actions = document.createElement('td');
    if (['owner','admin'].includes(actorRole) && user.user_id !== state.context?.user?.id && !(actorRole === 'admin' && ['owner','admin'].includes(user.role))) {
      const roleSelect = document.createElement('select'); roleSelect.setAttribute('aria-label', `Vai trò ${user.username}`);
      const roleOptions = actorRole === 'owner' ? ['owner','admin','manager','agent','viewer'] : ['manager','agent','viewer'];
      for (const role of roleOptions) { const option = document.createElement('option'); option.value = role; option.textContent = roleLabels[role]; option.selected = role === user.role; roleSelect.append(option); }
      const statusSelect = document.createElement('select'); statusSelect.setAttribute('aria-label', `Trạng thái ${user.username}`);
      for (const [value,label] of [['active','Hoạt động'],['suspended','Tạm khóa'],['removed','Gỡ khỏi workspace']]) { const option = document.createElement('option'); option.value = value; option.textContent = label; option.selected = value === user.status; statusSelect.append(option); }
      const save = document.createElement('button'); save.type = 'button'; save.className = 'button button-ghost'; save.textContent = 'Lưu';
      save.addEventListener('click', async () => {
        save.disabled = true;
        try {
          await api(`/api/v1/tenant/members/${encodeURIComponent(user.id)}`, { method: 'PATCH', body: JSON.stringify({ role: roleSelect.value, status: statusSelect.value }) });
          state.members = await api('/api/v1/tenant/members'); renderMembers(); renderSummary(); notice(`Đã cập nhật quyền của ${user.username}.`);
        } catch (error) { notice(error.message, true); save.disabled = false; }
      });
      actions.append(roleSelect, statusSelect, save);
    } else {
      actions.textContent = '—';
    }
    tr.append(actions); body.append(tr);
  }
}
function renderChannels() {
  $('channel-list').replaceChildren();
  if (!state.channels.length) { const empty = document.createElement('p'); empty.className = 'field-help'; empty.textContent = 'Chưa kết nối kênh nào.'; $('channel-list').append(empty); }
  for (const channel of state.channels) {
    const card = document.createElement('article'); card.className = 'channel-card';
    const title = document.createElement('strong'); title.textContent = `${channel.display_name} · ${channel.channel}`;
    const detail = document.createElement('small'); detail.textContent = `${channel.external_account_id} · ${channel.status}`;
    card.append(title, detail);
    if (['owner','admin'].includes(state.context?.membership?.role)) {
      if (channel.channel === 'zalo') {
        const appIdWrap = document.createElement('label'); appIdWrap.textContent = 'Zalo App ID';
        const appIdInput = document.createElement('input'); appIdInput.inputMode = 'numeric'; appIdInput.maxLength = 32;
        appIdInput.placeholder = channel.app_id ? 'Đã cấu hình App ID' : 'Nhập App ID để xác minh webhook';
        appIdInput.value = channel.app_id || '';
        const appIdSave = document.createElement('button'); appIdSave.type = 'button'; appIdSave.className = 'button button-ghost'; appIdSave.textContent = 'Lưu App ID';
        appIdSave.addEventListener('click', async () => {
          appIdSave.disabled = true;
          try {
            await api(`/api/v1/tenant/channels/${encodeURIComponent(channel.id)}`, { method: 'PATCH', body: JSON.stringify({ app_id: appIdInput.value.trim() }) });
            state.channels = await api('/api/v1/tenant/channels'); renderChannels(); notice('Đã cập nhật App ID của Zalo OA.');
          } catch (error) { notice(error.message, true); appIdSave.disabled = false; }
        });
        appIdWrap.append(appIdInput); card.append(appIdWrap, appIdSave);
      }
      const action = document.createElement('button'); action.type = 'button'; action.className = 'button button-ghost';
      action.textContent = channel.status === 'active' ? 'Tắt kết nối' : 'Kích hoạt';
      action.addEventListener('click', async () => {
        action.disabled = true;
        try {
          await api(`/api/v1/tenant/channels/${encodeURIComponent(channel.id)}`, { method: 'PATCH', body: JSON.stringify({ status: channel.status === 'active' ? 'disabled' : 'active' }) });
          state.channels = await api('/api/v1/tenant/channels'); renderChannels(); renderSummary(); notice('Đã cập nhật trạng thái kênh.');
        } catch (error) { notice(error.message, true); action.disabled = false; }
      });
      card.append(action);
    }
    $('channel-list').append(card);
  }
}
function renderPropertyOptions() {
  const select = $('invite-properties');
  if (!select) return;
  select.replaceChildren();
  for (const property of state.properties) {
    const option = document.createElement('option'); option.value = property.id;
    option.textContent = property.name + (property.is_primary ? ' · Chi nhánh chính' : '');
    option.selected = property.id === state.context?.property?.id;
    select.append(option);
  }
  const roleSelect = $('invite-form')?.elements?.role;
  let previousScopedSelection = [...select.selectedOptions].map((option) => option.value);
  let wasWorkspaceWide = false;
  const updateScope = () => {
    const workspaceWide = roleSelect?.value === 'admin';
    if (workspaceWide && !wasWorkspaceWide) {
      previousScopedSelection = [...select.selectedOptions].map((option) => option.value);
    } else if (!workspaceWide && wasWorkspaceWide) {
      for (const option of select.options) option.selected = previousScopedSelection.includes(option.value);
      if (!previousScopedSelection.length) {
        const current = [...select.options].find((option) => option.value === state.context?.property?.id);
        if (current) current.selected = true;
      }
    }
    select.disabled = workspaceWide;
    if (workspaceWide) for (const option of select.options) option.selected = true;
    $('invite-property-help').textContent = workspaceWide
      ? 'Quản trị doanh nghiệp có quyền truy cập toàn bộ chi nhánh và cài đặt workspace.'
      : 'Giữ Ctrl/Cmd để chọn nhiều chi nhánh. Nếu không chọn, nhân viên chỉ được cấp quyền ở chi nhánh hiện tại.';
    wasWorkspaceWide = workspaceWide;
  };
  roleSelect?.addEventListener('change', updateScope);
  updateScope();
}
function fillSettings() {
  if (!state.settings) return;
  const form = $('settings-form');
  for (const key of ['name','address','open_time','close_time','delivery_fee']) form.elements[key].value = state.settings[key] ?? '';
  form.elements.allowed_origins.value = Array.isArray(state.settings.allowed_origins) ? state.settings.allowed_origins.join('\n') : '';
  form.elements.allowed_origins.disabled = !['owner','admin'].includes(state.context?.membership?.role);
  $('public-key').value = state.settings.public_api_key || '';
  $('embed-code').value = `<script src="${location.origin}/widget.js" data-key="${state.settings.public_api_key || ''}" defer></script>`;
}
function renderAiBudget() {
  const allowed = ['owner','admin'].includes(state.context?.membership?.role);
  const card = $('ai-budget-card');
  card.hidden = !allowed;
  if (!allowed || !state.aiBudget) return;
  const budget = state.aiBudget.budget || {};
  const usage = state.aiBudget.usage || {};
  const spend = Number(usage.estimated_cost_usd || 0);
  $('ai-spend').textContent = `$${spend.toFixed(4)}`;
  $('ai-spend-detail').textContent = `${fmt(usage.operations)} lượt · ${fmt(usage.unpriced_operations)} lượt chưa định giá · ${fmt(usage.input_tokens)} input tokens · ${fmt(usage.output_tokens)} output tokens · ${fmt(usage.audio_bytes)} bytes audio. Chi phí là số ước tính; nếu chưa có bảng giá thì không được coi là 0 USD.`;
  const form = $('ai-budget-form');
  form.elements.monthly_limit_usd.value = budget.monthly_limit_usd == null ? '' : Number(budget.monthly_limit_usd);
  form.elements.hard_limit.checked = budget.hard_limit === true;
}
async function load() {
  const me = await api('/api/v1/auth/me');
  if (!me.tenant?.organization_id) { location.replace(me.tenant?.is_platform_admin ? '/platform' : '/'); return; }
  const [context, properties, channels, billing, settings] = await Promise.all([
    api('/api/v1/tenant/context'), api('/api/v1/tenant/properties'), api('/api/v1/tenant/channels'), api('/api/v1/tenant/billing'), api('/api/v1/tenant/settings'),
  ]);
  if (!['owner','admin','manager'].includes(context.membership?.role)) { location.replace('/'); return; }
  state.context = context; state.properties = properties; state.channels = channels; state.billing = billing; state.settings = settings;
  if (['owner','admin'].includes(context.membership?.role)) state.aiBudget = await api('/api/v1/tenant/ai-budget').catch((error) => { console.warn('AI budget summary unavailable', error); return null; });
  renderChannels(); renderPropertyOptions(); fillSettings(); renderAiBudget();
  try { state.members = await api('/api/v1/tenant/members'); renderMembers(); }
  catch { state.members = null; $('members-body').innerHTML = '<tr><td colspan="5">Bạn không có quyền xem danh sách nhân sự.</td></tr>'; }
  renderSummary();
  const role = context.membership?.role;
  if (!['owner','admin'].includes(role)) {
    $('invite-form').hidden = true; $('channel-form').hidden = true; $('branch-form').hidden = true;
  }
  if (!['owner','admin','manager'].includes(role)) $('settings-form').querySelector('button').disabled = true;
}
$('ai-budget-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const raw = String(form.elements.monthly_limit_usd.value || '').trim();
    const payload = { monthly_limit_usd: raw ? Number(raw) : null, hard_limit: form.elements.hard_limit.checked };
    await api('/api/v1/tenant/ai-budget', { method: 'PUT', body: JSON.stringify(payload) });
    state.aiBudget = await api('/api/v1/tenant/ai-budget');
    renderAiBudget();
    notice('Đã cập nhật ngân sách chi phí AI.');
  } catch (error) { notice(error.message, true); }
  finally { button.disabled = false; }
});
$('invite-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('button[type="submit"]'); button.disabled = true;
  try {
    const formData = new FormData(form); const data = Object.fromEntries(formData); data.property_ids = formData.getAll('property_ids');
    const result = await api('/api/v1/tenant/invitations', { method: 'POST', body: JSON.stringify(data) });
    $('invite-url').value = `${location.origin}${result.accept_path}`; $('invite-result').hidden = false;
    form.reset(); notice(`Đã tạo lời mời cho ${result.email}. Hãy chia sẻ link một cách riêng tư; token chỉ hiển thị lần này.`);
    state.members = await api('/api/v1/tenant/members').catch(() => state.members); renderMembers();
  } catch (error) { notice(error.message, true); }
  finally { button.disabled = false; }
});
$('copy-invite').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('invite-url').value); $('copy-invite').textContent = 'Đã sao chép'; } catch { $('invite-url').select(); } });
$('channel-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('button[type="submit"]'); button.disabled = true;
  try {
    const data = Object.fromEntries(new FormData(form));
    await api('/api/v1/tenant/channels', { method: 'POST', body: JSON.stringify(data) });
    form.reset(); state.channels = await api('/api/v1/tenant/channels'); renderChannels(); renderSummary(); notice('Đã lưu thông tin kết nối. Hãy cấu hình webhook callback ở Meta/Zalo để nhận sự kiện.');
  } catch (error) { notice(error.message, true); }
  finally { button.disabled = false; }
});
$('branch-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('button[type="submit"]'); button.disabled = true;
  try {
    const data = Object.fromEntries(new FormData(form));
    const created = await api('/api/v1/tenant/properties', { method: 'POST', body: JSON.stringify(data) });
    await api('/api/v1/tenant/switch-property', { method: 'POST', body: JSON.stringify({ organization_id: state.context.organization.id, property_id: created.id }) });
    notice('Đã tạo chi nhánh. Đang chuyển không gian làm việc…'); location.reload();
  } catch (error) { notice(error.message, true); button.disabled = false; }
});
$('settings-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('button[type="submit"]'); button.disabled = true;
  try {
    const data = Object.fromEntries(new FormData(form)); data.delivery_fee = Number(data.delivery_fee);
    state.settings = await api('/api/v1/tenant/settings', { method: 'PUT', body: JSON.stringify(data) });
    fillSettings(); notice('Đã cập nhật thông tin cửa hàng.');
  } catch (error) { notice(error.message, true); }
  finally { button.disabled = false; }
});
$('copy-embed').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('embed-code').value); $('copy-embed').textContent = 'Đã sao chép'; } catch { $('embed-code').select(); } });
$('logout').addEventListener('click', async () => { try { await api('/api/v1/auth/logout', { method: 'POST' }); } catch {} try { localStorage.removeItem('chatos.token'); } catch {} location.href = '/'; });
if (!token) location.replace('/'); else load().catch((error) => notice(error.message, true));
