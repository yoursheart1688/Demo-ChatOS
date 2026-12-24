// Panel phải "Tích Hợp ChatOS" — Đầu panel (nút ✦ Tích hợp, ⋯) + "Mẫu trả lời nhanh".
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js/14-panel (bên trong hàm buildInfoPanel) theo thứ tự tên.
const panel = el('aside', 'co-info');
panel.setAttribute('aria-label', 'Tích Hợp ChatOS');
const head = el('header', 'co-info-head');
const closeBtn = el('button', 'co-info-close', '✕');
closeBtn.type = 'button';
closeBtn.setAttribute('aria-label', 'Đóng bảng Tích Hợp ChatOS');
// "Tích hợp": AI re-reads the whole chat, refreshes the summary and auto-fills the guest details.
const aiBtn = el('button', 'co-ai');
aiBtn.type = 'button';
aiBtn.append(el('span', 'co-ai-icon', '✦'), el('span', null, 'Tích hợp'));
aiBtn.title = 'AI đọc lại đoạn chat, tóm tắt và tự điền thông tin';
aiBtn.setAttribute('aria-label', 'Tích hợp: AI phân tích đoạn chat');
// "⋯": câu trả lời mẫu nhân viên tự tạo. Bấm một câu → chèn vào ô nhắn (nhân viên tự bấm gửi); có thể thêm / xoá câu.
const moreBtn = el('button', 'co-more', '⋯');
moreBtn.type = 'button';
moreBtn.title = 'Câu trả lời mẫu của bạn';
moreBtn.setAttribute('aria-label', 'Câu trả lời mẫu của bạn');
moreBtn.setAttribute('aria-expanded', 'false');
head.append(el('h3', null, 'Tích Hợp ChatOS'), aiBtn, moreBtn, closeBtn);
const quick = el('section', 'co-quick');
quick.hidden = true;
const quickTop = el('div', 'co-quick-head');
const quickX = el('button', 'co-quick-x', '✕');
quickX.type = 'button';
quickX.setAttribute('aria-label', 'Đóng câu trả lời mẫu');
quickTop.append(el('strong', null, 'Câu trả lời mẫu'), el('small', null, 'Bấm để chèn vào ô nhắn'), quickX);
const quickList = el('div', 'co-quick-list');
const quickForm = el('form', 'co-quick-form');
const qTitle = el('input');
qTitle.placeholder = 'Tên gợi ý (vd. Wifi, Chỗ đậu xe)';
qTitle.maxLength = 80;
qTitle.setAttribute('aria-label', 'Tên gợi ý');
const qText = el('textarea');
qText.rows = 3;
qText.placeholder = 'Nội dung câu trả lời gửi khách…';
qText.maxLength = 2000;
qText.setAttribute('aria-label', 'Nội dung gợi ý');
const qSave = el('button', 'co-btn primary', '＋ Lưu gợi ý');
qSave.type = 'submit';
quickForm.append(qTitle, qText, qSave);
quick.append(quickTop, quickList, quickForm);
const closeQuick = () => {
  quick.hidden = true;
  moreBtn.setAttribute('aria-expanded', 'false');
};
quickX.addEventListener('click', closeQuick);
function drawQuick(rows) {
  quickList.replaceChildren();
  if (!rows.length) {
    quickList.append(el('div', 'co-quick-empty', 'Chưa có câu mẫu nào. Tạo câu đầu tiên ở bên dưới 👇'));
    return;
  }
  for (const q of rows) {
    const row = el('div', 'co-quick-row');
    const use = el('button', 'co-quick-item');
    use.type = 'button';
    use.title = 'Chèn vào ô nhắn';
    use.append(el('strong', null, q.title), el('span', null, q.text));
    use.addEventListener('click', () => {
      closeQuick();
      root.classList.remove('info-open'); // điện thoại: đóng ngăn kéo để thấy ô nhắn
      composeText(q.text);
    });
    const del = el('button', 'co-quick-del', '🗑');
    del.type = 'button';
    del.title = 'Xoá câu mẫu';
    del.setAttribute('aria-label', 'Xoá câu mẫu ' + q.title);
    del.addEventListener('click', async () => {
      if (!confirm('Xoá câu mẫu “' + q.title + '”?')) return;
      try {
        await api('/api/v1/inbox/quick-replies/' + q.id, { method: 'DELETE', body: '{}' });
        row.remove();
        if (!quickList.querySelector('.co-quick-row')) drawQuick([]);
      } catch (e) {
        say('Không xoá được câu mẫu: ' + e.message, true);
      }
    });
    row.append(use, del);
    quickList.append(row);
  }
}
async function loadQuick() {
  quickList.replaceChildren(el('div', 'co-quick-empty', 'Đang tải…'));
  try {
    drawQuick(await api('/api/v1/inbox/quick-replies'));
  } catch (e) {
    quickList.replaceChildren(el('div', 'co-quick-empty', 'Không tải được: ' + e.message));
  }
}
moreBtn.addEventListener('click', () => {
  if (!quick.hidden) {
    closeQuick();
    return;
  }
  quick.hidden = false;
  moreBtn.setAttribute('aria-expanded', 'true');
  loadQuick();
});
quickForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = qText.value.trim();
  if (!text) {
    qText.focus();
    return;
  }
  qSave.disabled = true;
  try {
    await api('/api/v1/inbox/quick-replies', {
      method: 'POST',
      body: JSON.stringify({ title: qTitle.value.trim(), text }),
    });
    qTitle.value = '';
    qText.value = '';
    await loadQuick();
  } catch (err) {
    say('Không lưu được câu mẫu: ' + err.message, true);
  } finally {
    qSave.disabled = false;
  }
});
