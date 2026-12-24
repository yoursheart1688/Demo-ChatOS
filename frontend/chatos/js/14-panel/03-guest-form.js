// Panel phải "Tích Hợp ChatOS" — Thẻ tóm tắt AI + các ô thông tin khách (họ tên, SĐT, chọn mã quốc gia, quốc gia, địa chỉ).
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js/14-panel (bên trong hàm buildInfoPanel) theo thứ tự tên.
const note = el('p', 'co-info-note');
const form = el('form', 'co-info-form');
form.noValidate = true;
// AI summary card: what this guest wants, the facts they gave, open questions, and a next step for staff.
const insights = el('section', 'co-insights');
const insightHead = el('div', 'co-box-head');
const insightTime = el('span', 'co-sum-time');
const readBtn = el('button', 'co-btn co-read');
readBtn.type = 'button';
readBtn.append(el('span', 'co-ai-icon', '✦'), el('span', null, 'AI đọc đoạn chat'));
readBtn.title = 'AI đọc toàn bộ đoạn chat và tóm tắt ý khách';
// (readBtn did the same as "✦ Tích hợp"; kept detached so existing state code still works)
const insightTitle = el('strong');
insightTitle.append(el('span', 'co-spark', '✦'), document.createTextNode(' AI tóm tắt khách'));
insightHead.append(insightTitle, insightTime);
const insightBody = el('div', 'co-insight-body');
insights.append(insightHead, insightBody);
form.addEventListener('submit', (e) => e.preventDefault());

const nameField = field('name', 'Họ và tên', 'input', {
  type: 'text',
  autocomplete: 'name',
  placeholder: 'Nguyễn Văn A',
});
const phoneField = field('phone', 'Số điện thoại', 'input', {
  type: 'tel',
  inputMode: 'tel',
  autocomplete: 'tel-national',
  placeholder: '912 345 678',
});
// nút chọn mã quốc gia trước ô số: [cờ] +84 ▾ → mở danh sách các nước có cờ + ô tìm (ảnh cờ trong /flags,
// vì Windows không vẽ được cờ emoji mà hiện chữ "VN", "KR")
const ccSelect = { value: 'VN' }; // mã quốc gia đang chọn cho số điện thoại
const ccBox = el('span', 'co-cc');
const ccBtn = el('button', 'co-cc-btn');
ccBtn.type = 'button';
ccBtn.setAttribute('aria-haspopup', 'listbox');
ccBtn.setAttribute('aria-expanded', 'false');
const ccMenu = el('div', 'co-cc-menu');
ccMenu.hidden = true;
const ccFind = el('input', 'co-cc-find');
ccFind.type = 'search';
ccFind.placeholder = 'Tìm nước hoặc mã (vd. Hàn, +82)';
ccFind.setAttribute('aria-label', 'Tìm quốc gia');
const ccList = el('div', 'co-cc-list');
ccList.setAttribute('role', 'listbox');
ccList.setAttribute('aria-label', 'Mã quốc gia của số điện thoại');
for (const c of countries) {
  const o = el('button', 'co-cc-opt');
  o.type = 'button';
  o.dataset.cc = c.code;
  o.setAttribute('role', 'option');
  o.dataset.find = (c.name + ' ' + c.code + ' +' + DIAL[c.code]).toLowerCase();
  o.append(flagImg(c.code), el('span', 'co-cc-name', c.name), el('span', 'co-cc-code', '+' + DIAL[c.code]));
  ccList.append(o);
}
ccMenu.append(ccFind, ccList);
ccBox.append(ccBtn, ccMenu);
const phoneRow = el('span', 'co-phone');
phoneRow.append(ccBox, phoneField.control);
function flagImg(cc) {
  const i = el('img', 'co-flag');
  i.src = '/flags/' + cc.toLowerCase() + '.svg';
  i.alt = '';
  i.width = 22;
  i.height = 16;
  i.decoding = 'async';
  i.onerror = () => {
    i.hidden = true;
  };
  return i;
}
function closeCc() {
  ccMenu.hidden = true;
  ccBtn.setAttribute('aria-expanded', 'false');
}
ccBtn.addEventListener('click', () => {
  if (!ccMenu.hidden) {
    closeCc();
    return;
  }
  ccMenu.hidden = false;
  ccBtn.setAttribute('aria-expanded', 'true');
  ccFind.value = '';
  filterCc();
  ccList.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  ccFind.focus();
});
function filterCc() {
  const q = ccFind.value.trim().toLowerCase();
  for (const o of ccList.children) o.hidden = !!q && !o.dataset.find.includes(q);
}
ccFind.addEventListener('input', filterCc);
ccFind.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closeCc();
    ccBtn.focus();
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    [...ccList.children].find((o) => !o.hidden)?.click();
  }
});
ccList.addEventListener('click', (e) => {
  const o = e.target.closest('.co-cc-opt');
  if (!o) return;
  pickCc(o.dataset.cc);
  closeCc();
  phoneField.control.focus();
});
document.addEventListener('click', (e) => {
  if (!ccMenu.hidden && !ccBox.contains(e.target)) closeCc();
});
phoneField.wrap.append(phoneRow);
phoneField.control.id = 'co-phone-local';
phoneField.wrap.htmlFor = phoneField.control.id; // bấm chữ "Số điện thoại" → vào ô số
function showCc(cc) {
  ccSelect.value = cc;
  ccBtn.replaceChildren(flagImg(cc), el('span', null, '+' + DIAL[cc]), el('span', 'co-cc-caret', '▾'));
  ccBtn.setAttribute(
    'aria-label',
    'Mã quốc gia: ' + (countries.find((c) => c.code === cc)?.name || cc) + ' +' + DIAL[cc] + ' — bấm để đổi',
  );
  for (const o of ccList.children) o.setAttribute('aria-selected', String(o.dataset.cc === cc));
}
const countryField = field('country', 'Quốc gia', 'select', {});
for (const c of countries) {
  const o = el('option', null, c.name);
  o.value = c.code;
  countryField.control.append(o);
}
const addressField = field('address', 'Địa chỉ', 'textarea', {
  rows: 2,
  maxLength: 300,
  autocomplete: 'street-address',
  placeholder: 'Số nhà, đường, phường/xã, quận/huyện…',
});
