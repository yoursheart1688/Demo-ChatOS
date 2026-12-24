const token = new URLSearchParams(location.search).get('token') || '';
const form = document.getElementById('invite-form'); const message = document.getElementById('message'); const submit = document.getElementById('submit');
if (!token || token.length < 40) { message.textContent = 'Liên kết lời mời không hợp lệ hoặc đã bị thiếu token.'; form.hidden = true; }
form.addEventListener('submit', async (event) => {
  event.preventDefault(); message.className = ''; message.textContent = '';
  const data = Object.fromEntries(new FormData(form)); data.token = token;
  submit.disabled = true; submit.textContent = 'Đang xác nhận…';
  try {
    const response = await fetch('/api/v1/invitations/accept', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(body.error || 'Không thể chấp nhận lời mời.');
    message.className = 'success'; message.textContent = body.existing_account ? 'Đã tham gia workspace. Hãy đăng nhập bằng tài khoản hiện tại của bạn.' : 'Đã tham gia workspace. Bạn có thể đăng nhập bằng tên đăng nhập và mật khẩu vừa tạo.';
    form.hidden = true;
  } catch (error) { message.textContent = error.message; }
  finally { submit.disabled = false; submit.textContent = 'Chấp nhận lời mời'; }
});
