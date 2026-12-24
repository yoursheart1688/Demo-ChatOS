// Panel phải "Tích Hợp ChatOS" — Danh sách quốc gia, mã điện thoại (+84…), tách / ghép số điện thoại; dữ liệu từng chat `forms`.
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js/14-panel (bên trong hàm buildInfoPanel) theo thứ tự tên.
// ID photos are uploaded to the staff-only API and shown through authenticated fetches (blob URLs), never public URLs.
const COUNTRY_CODES =
  'VN US GB FR DE JP KR CN TW HK SG TH MY ID PH KH LA MM AU NZ CA IN RU IT ES NL BE CH AT SE NO DK FI IE PT PL CZ HU GR TR IL AE SA QA EG ZA NG KE MA BR AR CL CO PE MX UA RO BG HR RS SK SI LT LV EE IS LU MT CY BD PK LK NP MN KZ UZ BN TL MO'.split(
    ' ',
  );
let names;
try {
  names = new Intl.DisplayNames(['vi'], { type: 'region' });
} catch {
  names = { of: (c) => c };
}
const countries = COUNTRY_CODES.map((code) => ({ code, name: names.of(code) || code }));
const first = countries.shift();
countries.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
countries.unshift(first); // Việt Nam on top
// Mã điện thoại quốc tế cho ô "Số điện thoại" (mặc định +84). Số được lưu đầy đủ dạng +84912345678.
const DIAL = {
  VN: '84',
  US: '1',
  GB: '44',
  FR: '33',
  DE: '49',
  JP: '81',
  KR: '82',
  CN: '86',
  TW: '886',
  HK: '852',
  SG: '65',
  TH: '66',
  MY: '60',
  ID: '62',
  PH: '63',
  KH: '855',
  LA: '856',
  MM: '95',
  AU: '61',
  NZ: '64',
  CA: '1',
  IN: '91',
  RU: '7',
  IT: '39',
  ES: '34',
  NL: '31',
  BE: '32',
  CH: '41',
  AT: '43',
  SE: '46',
  NO: '47',
  DK: '45',
  FI: '358',
  IE: '353',
  PT: '351',
  PL: '48',
  CZ: '420',
  HU: '36',
  GR: '30',
  TR: '90',
  IL: '972',
  AE: '971',
  SA: '966',
  QA: '974',
  EG: '20',
  ZA: '27',
  NG: '234',
  KE: '254',
  MA: '212',
  BR: '55',
  AR: '54',
  CL: '56',
  CO: '57',
  PE: '51',
  MX: '52',
  UA: '380',
  RO: '40',
  BG: '359',
  HR: '385',
  RS: '381',
  SK: '421',
  SI: '386',
  LT: '370',
  LV: '371',
  EE: '372',
  IS: '354',
  LU: '352',
  MT: '356',
  CY: '357',
  BD: '880',
  PK: '92',
  LK: '94',
  NP: '977',
  MN: '976',
  KZ: '7',
  UZ: '998',
  BN: '673',
  TL: '670',
  MO: '853',
};
// "+84912345678" → { cc: 'VN', local: '912345678' }; mã trùng (+1 Mỹ/Canada, +7 Nga/Kazakhstan) ưu tiên `prefer`.
function splitPhone(phone, prefer) {
  const s = String(phone || '').replace(/[^\d+]/g, '');
  if (!s.startsWith('+')) return { cc: prefer || 'VN', local: String(phone || '') };
  const n = s.slice(1);
  const hits = COUNTRY_CODES.filter((c) => n.startsWith(DIAL[c])).sort(
    (a, b) => DIAL[b].length - DIAL[a].length,
  );
  if (!hits.length) return { cc: prefer || 'VN', local: s };
  const cc = hits.find((c) => c === prefer && DIAL[c].length === DIAL[hits[0]].length) || hits[0];
  return { cc, local: n.slice(DIAL[cc].length) };
}
// Ghép mã + số nhân viên gõ (bỏ số 0 đầu: 0912… → +84912…). Gõ cả "+…" thì giữ nguyên số quốc tế đó.
function joinPhone(cc, local) {
  const t = String(local || '').trim();
  if (!t) return '';
  if (t.startsWith('+')) return '+' + t.replace(/\D/g, '');
  return '+' + DIAL[cc] + t.replace(/\D/g, '').replace(/^0+/, '');
}

// conversationId -> { name, phone, country, address, notes, filledBy:{}, order, booking, cart, remote }
const forms = new Map();
let currentId = null;
const isConv = (id) => id && id !== BOOKING_ID;
const base = (id) => '/api/v1/inbox/conversations/' + encodeURIComponent(id);
