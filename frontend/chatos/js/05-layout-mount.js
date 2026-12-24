// Gắn các khung vào trang + tạo panel phải (`buildInfoPanel`) + hộp "Câu cần chủ nhà trả lời".
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js theo thứ tự tên.
conv.append(head, res, msgs, down, tray, form);
main.append(status, booking, conv);
const info = buildInfoPanel();
root.append(side, main, info.panel, info.handle);

const questionsOverlay = el('div', 'co-questions-overlay');
questionsOverlay.hidden = true;
const questionsDialog = el('section', 'co-questions-dialog');
questionsDialog.setAttribute('role', 'dialog');
questionsDialog.setAttribute('aria-modal', 'true');
const questionsTitle = el('h2', null, 'Câu cần chủ nhà trả lời');
const questionsClose = el('button', 'co-btn', 'Đóng');
questionsClose.type = 'button';
const questionsList = el('div', 'co-questions-list');
questionsDialog.append(questionsTitle, questionsClose, questionsList);
questionsOverlay.append(questionsDialog);
root.append(questionsOverlay);
