// Màn đăng nhập nhân viên bằng tên đăng nhập + mật khẩu.
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js theo thứ tự tên.
// ---------- login (production without dev token) ----------
function showLogin() {
  if (streamAbort) streamAbort.abort();
  list.textContent = '';
  list.append(el('li', 'co-empty', 'Đăng nhập nhân viên để xem hộp thư ChatOS.'));
  conv.hidden = true;
  booking.hidden = false;
  if (root.querySelector('.co-login')) return;

  const f = el('form', 'co-login');
  f.noValidate = true;
  f.setAttribute('aria-labelledby', 'co-login-title');

  // Giữ tên biến `mail` để không làm đứt các tham chiếu hiện có trong dự án.
  const mail = el('input', 'co-login-input');
  mail.id = 'co-login-username';
  mail.name = 'username';
  mail.type = 'text';
  mail.placeholder = 'Nhập tên đăng nhập';
  mail.setAttribute('aria-label', 'Tên đăng nhập');
  mail.autocomplete = 'username';
  mail.autocapitalize = 'none';
  mail.spellcheck = false;
  mail.maxLength = 80;
  mail.required = true;

  const pass = el('input', 'co-login-input');
  pass.id = 'co-login-password';
  pass.name = 'password';
  pass.type = 'password';
  pass.placeholder = 'Nhập mật khẩu';
  pass.setAttribute('aria-label', 'Mật khẩu');
  pass.autocomplete = 'current-password';
  pass.maxLength = 1024;
  pass.required = true;

  const usernameLabel = el('label', 'co-login-label', 'Tên đăng nhập');
  usernameLabel.htmlFor = mail.id;
  const usernameIcon = el('span', 'co-login-field-icon');
  usernameIcon.setAttribute('aria-hidden', 'true');
  usernameIcon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>';
  const usernameField = el('div', 'co-login-field');
  usernameField.append(usernameLabel, usernameIcon, mail);

  const passwordLabel = el('label', 'co-login-label', 'Mật khẩu');
  passwordLabel.htmlFor = pass.id;
  const passwordIcon = el('span', 'co-login-field-icon');
  passwordIcon.setAttribute('aria-hidden', 'true');
  passwordIcon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10" width="16" height="11" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';
  const passwordToggle = el('button', 'co-login-password-toggle');
  passwordToggle.type = 'button';
  passwordToggle.setAttribute('aria-label', 'Hiện mật khẩu');
  passwordToggle.setAttribute('aria-pressed', 'false');
  passwordToggle.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12s3.2-6 9.5-6 9.5 6 9.5 6-3.2 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.5"/></svg>';
  passwordToggle.addEventListener('click', () => {
    const visible = pass.type === 'password';
    pass.type = visible ? 'text' : 'password';
    passwordToggle.setAttribute('aria-label', visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
    passwordToggle.innerHTML = visible
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c6.3 0 9.5 7 9.5 7a16 16 0 0 1-2.5 3.1M6.2 6.2C3.8 8 2.5 12 2.5 12s3.2 7 9.5 7c1.5 0 2.8-.4 3.9-1.1"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12s3.2-6 9.5-6 9.5 6 9.5 6-3.2 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.5"/></svg>';
    passwordToggle.setAttribute('aria-pressed', String(visible));
    pass.focus();
  });
  const passwordField = el('div', 'co-login-field co-login-field-password');
  passwordField.append(passwordLabel, passwordIcon, pass, passwordToggle);

  const err = el('p', 'co-login-err');
  err.setAttribute('role', 'alert');
  err.setAttribute('aria-live', 'polite');
  err.hidden = true;

  const b = el('button', 'co-login-submit');
  b.type = 'submit';
  b.append(el('span', 'co-login-submit-label', 'Đăng nhập'));
  const submitIcon = el('span', 'co-login-submit-icon');
  submitIcon.setAttribute('aria-hidden', 'true');
  submitIcon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
  b.append(submitIcon);

  const cardHead = el('div', 'co-login-cardhead');
  const lockMark = el('span', 'co-login-lockmark');
  lockMark.setAttribute('aria-hidden', 'true');
  lockMark.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10" width="16" height="11" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';
  const cardTitle = el('div', 'co-login-cardtitle');
  const cardHeading = el('h1', null, 'Chào mừng trở lại');
  cardHeading.id = 'co-login-title';
  cardTitle.append(cardHeading, el('p', null, 'Đăng nhập để tiếp tục công việc của bạn.'));
  cardHead.append(lockMark, cardTitle);

  const help = el('p', 'co-login-help', 'Tài khoản được cấp bởi quản trị viên. Không có chức năng đăng ký tài khoản mới.');
  f.append(cardHead, usernameField, passwordField, err, b, help);

  const brand = el('section', 'co-login-brand');
  const brandTop = el('div', 'co-login-brand-top');
  const brandLogo = el('img', 'co-login-logo');
  brandLogo.src = '/brand/chatos-yours-hearth.png';
  brandLogo.alt = 'ChatOS by Yours Hearth';
  brandLogo.width = 568;
  brandLogo.height = 224;
  const secureBadge = el('span', 'co-login-secure');
  secureBadge.innerHTML = '<span></span> Không gian nội bộ';
  brandTop.append(brandLogo, secureBadge);

  const brandStory = el('div', 'co-login-story');
  brandStory.append(
    el('p', 'co-login-eyebrow', 'Một không gian · Mọi cuộc trò chuyện'),
    el('h2', null, 'Mọi cuộc trò chuyện. Một không gian làm việc.'),
    el('p', 'co-login-description', 'Theo dõi và phản hồi khách hàng từ các kênh quen thuộc trong một hộp thư thống nhất.'),
  );

  const channelList = el('div', 'co-login-channels');
  for (const [label, short, cls] of [
    ['Messenger', 'M', 'messenger'],
    ['Instagram', '◎', 'instagram'],
    ['Zalo', 'Z', 'zalo'],
    ['Website', 'W', 'web'],
  ]) {
    const channel = el('span', 'co-login-channel ' + cls);
    channel.append(el('i', null, short), document.createTextNode(label));
    channelList.append(channel);
  }
  const brandFoot = el('div', 'co-login-brand-foot');
  const availability = el('span', 'co-login-availability');
  availability.append(el('i'), document.createTextNode('Không gian làm việc dành cho nhân viên'));
  brandFoot.append(channelList, availability);
  brand.append(brandTop, brandStory, brandFoot);

  const wrap = el('div', 'co-login-wrap');
  const shell = el('div', 'co-login-shell');
  const formPanel = el('section', 'co-login-panel');
  formPanel.append(f, el('p', 'co-login-copyright', '© ' + new Date().getFullYear() + ' ChatOS · Yours Hearth'));
  shell.append(brand, formPanel);
  wrap.append(shell);
  wrap.addEventListener('submit', (e) => e.stopPropagation());
  root.append(wrap);

  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    if (!mail.value.trim() || !pass.value) {
      err.textContent = 'Vui lòng nhập tên đăng nhập và mật khẩu.';
      err.hidden = false;
      (!mail.value.trim() ? mail : pass).focus();
      return;
    }
    b.disabled = true;
    b.classList.add('loading');
    b.querySelector('.co-login-submit-label').textContent = 'Đang xác thực…';
    try {
      const res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: mail.value.trim(), password: pass.value }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Không đăng nhập được.');
      state.token = body.token;
      writeKeep('chatos.token', state.token);
      wrap.remove();
      if (body.tenant?.is_platform_admin && !body.tenant?.property_id) {
        location.href = '/platform';
        return;
      }
      start();
    } catch (x) {
      err.textContent =
        x.message === 'Failed to fetch' ? 'Không kết nối được máy chủ. Vui lòng thử lại sau ít phút.' : x.message;
      err.hidden = false;
      pass.select();
    } finally {
      b.disabled = false;
      b.classList.remove('loading');
      const submitLabel = b.querySelector('.co-login-submit-label');
      if (submitLabel) submitLabel.textContent = 'Đăng nhập';
    }
  });

  // Tránh tự bật bàn phím ảo khi mở trang trên điện thoại / máy tính bảng.
  if (window.matchMedia('(pointer: fine) and (min-width: 781px)').matches) mail.focus();
}
