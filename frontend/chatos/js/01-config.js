// Hằng số (kênh, bộ lọc, màu avatar) và trạng thái chung `state` của cả trang.
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js theo thứ tự tên.

const CHANNELS = {
  messenger: { label: 'Messenger', short: 'M' },
  instagram: { label: 'Instagram', short: 'IG' },
  zalo: { label: 'Zalo', short: 'Z' },
  telegram: { label: 'Telegram', short: 'TG' },
  web: { label: 'Web', short: 'W' },
};
const FILTERS = [
  ['all', 'Tất cả'],
  ['staff', '🔔 Cần nhân viên'],
  ['messenger', 'Messenger'],
  ['instagram', 'Instagram'],
  ['zalo', 'Zalo'],
];
const AVATAR_COLORS = [
  '#1e6fd0',
  '#1a4fae',
  '#1a4fae',
  '#3c8f3a',
  '#1858b0',
  '#3d93db',
  '#5aa33c',
  '#2c4660',
];
const BOOKING_ID = '__booking__';
const DEV = root.dataset.dev === '1';

const state = {
  token: root.dataset.staffToken || readKeep('chatos.token') || '',
  filter: 'all',
  q: '',
  rows: [],
  selected: BOOKING_ID,
  messages: new Map(), // conversationId -> array
  lastRole: new Map(), // conversationId -> role of last message
  unseenBelow: 0,
  hasOlder: new Map(), // conversationId -> boolean (more history on the server)
  loadingOlder: false,
};
const PAGE = 50;
