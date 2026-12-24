// Xử lý chữ dùng chung: tạo mã đơn / mã đặt bàn, bỏ dấu tiếng Việt để so khớp.
import { randomBytes } from 'node:crypto';
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
// mã đơn / mã đặt bàn: TIỀN TỐ + 6 ký tự dễ đọc
export const makeCode = (prefix: string) =>
  prefix + '-' + Array.from(randomBytes(6), (b) => alphabet[b % alphabet.length]).join('');
// bỏ dấu, chữ thường, gộp khoảng trắng: để so khớp tên món / lời khách
export const plain = (s: string) =>
  String(s || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
