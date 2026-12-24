const token = (() => { try { return localStorage.getItem('chatos.token') || ''; } catch { return ''; } })();
const $ = (id) => document.getElementById(id);
const headers = { 'x-staff-token': token, 'content-type': 'application/json' };
async function api(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { ...headers, ...(options.headers || {}) } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}
function notice(message, error = false) { $('notice').hidden = false; $('notice').className = 'notice' + (error ? ' error' : ''); $('notice').textContent = message; }
async function load() {
  const [me, metrics, organizations] = await Promise.all([
    api('/api/v1/auth/me'), api('/api/v1/platform/metrics'), api('/api/v1/platform/organizations'),
  ]);
  if (!me.tenant?.is_platform_admin) throw new Error('Tài khoản không có quyền quản trị nền tảng.');
  $('org-count').textContent = metrics.organizations;
  $('user-count').textContent = metrics.users;
  $('conversation-count').textContent = metrics.conversations;
  $('message-count').textContent = metrics.inbound_messages;
  const body = $('organizations-body');
  body.replaceChildren();
  for (const org of organizations) {
    const tr = document.createElement('tr');
    const name = document.createElement('td'); const strong = document.createElement('strong'); strong.textContent = org.name; const slug = document.createElement('small'); slug.textContent = org.slug; slug.style.color = '#71818d'; name.append(strong, slug);
    const branches = document.createElement('td'); branches.textContent = org.branches;
    const members = document.createElement('td'); members.textContent = org.members;
    const plan = document.createElement('td'); plan.textContent = `${org.plan_name || '—'} (${org.plan_code || '—'})`;
    const status = document.createElement('td'); const pill = document.createElement('span'); pill.className = 'pill' + (org.subscription_status === 'past_due' ? ' warn' : ''); pill.textContent = org.subscription_status || 'chưa có gói'; status.append(pill);
    tr.append(name, branches, members, plan, status); body.append(tr);
  }
}
$('create-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const form = event.currentTarget; const data = Object.fromEntries(new FormData(form));
  $('form-status').textContent = 'Đang tạo workspace…'; const button = form.querySelector('button[type="submit"]'); button.disabled = true;
  try {
    const result = await api('/api/v1/platform/organizations', { method: 'POST', body: JSON.stringify(data) });
    $('form-status').textContent = 'Workspace đã được tạo.';
    if (result.owner_invitation?.invite_token) {
      const url = `${location.origin}/invite?token=${encodeURIComponent(result.owner_invitation.invite_token)}`;
      $('invite-url').value = url; $('invite-result').hidden = false;
    }
    form.reset(); await load(); notice('Đã tạo doanh nghiệp và chi nhánh đầu tiên.');
  } catch (error) { $('form-status').textContent = error.message; notice(error.message, true); }
  finally { button.disabled = false; }
});
$('copy-invite').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('invite-url').value); $('copy-invite').textContent = 'Đã sao chép'; } catch { $('invite-url').select(); } });
$('refresh').addEventListener('click', () => load().catch((error) => notice(error.message, true)));
$('logout').addEventListener('click', async () => { try { await api('/api/v1/auth/logout', { method: 'POST' }); } catch {} try { localStorage.removeItem('chatos.token'); } catch {} location.href = '/'; });
$('year').textContent = new Date().getFullYear();
if (!token) location.replace('/'); else load().catch((error) => { notice(error.message, true); setTimeout(() => location.replace('/'), 1800); });
