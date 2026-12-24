// Payment-service: tạo ảnh mã VietQR (chuẩn EMVCo / Napas) cho số tiền + nội dung chuyển khoản.
import QRCode from 'qrcode';
export function crc16ccitt(input: string) {
  let crc = 0xffff;
  for (const b of Buffer.from(input, 'utf8')) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
const field = (id: string, value: string) =>
  id + String(Buffer.byteLength(value, 'ascii')).padStart(2, '0') + value;
const ascii = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\u0111/g, 'd')
    .replace(/\u0110/g, 'D')
    .replace(/[^\x20-\x7E]/g, '');
export function buildVietQrPayload({
  bin,
  account,
  amount,
  addInfo,
  holder,
}: {
  bin: string;
  account: string;
  amount: number;
  addInfo: string;
  holder: string;
}) {
  const consumer = field('00', ascii(bin)) + field('01', ascii(account));
  const mai = field('00', 'A000000727') + field('01', consumer) + field('02', 'QRIBFTTA');
  const name = ascii(holder).toUpperCase().slice(0, 25),
    info = ascii(addInfo)
      .toUpperCase()
      .replace(/[^A-Z0-9 ]/g, '')
      .slice(0, 25);
  const payload =
    field('00', '01') +
    field('01', '12') +
    field('38', mai) +
    field('53', '704') +
    field('54', String(Math.round(amount))) +
    field('58', 'VN') +
    field('59', name) +
    field('60', 'VIETNAM') +
    field('62', field('08', info)) +
    '6304';
  return payload + crc16ccitt(payload);
}
export async function vietQrDataUrl(args: {
  bin: string;
  account: string;
  amount: number;
  addInfo: string;
  holder: string;
}) {
  return QRCode.toDataURL(buildVietQrPayload(args));
}
