// Kho file trên máy chủ (thư mục .data): lưu / đọc / xoá ảnh, tệp, tin thoại.
import fs from 'node:fs/promises';
import path from 'node:path';
import { usesPostgres } from '../db.js';

// Nơi cất ảnh / tệp / tin thoại. Dùng Postgres (chạy trên hosting) → cất ngay trong DB, vì ổ đĩa hosting miễn phí
// bị xoá mỗi lần web ngủ. Chạy trên máy (PGlite) → cất trong .data như cũ.
const IN_DB = 'db';
export async function saveFile(
  dir: string,
  name: string,
  data: Buffer,
): Promise<{ storage: string; bytes: Buffer | null }> {
  if (usesPostgres()) return { storage: IN_DB, bytes: data };
  const folder = path.join(process.cwd(), '.data', dir),
    storage = path.join(folder, name);
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(storage, data, { flag: 'wx' });
  return { storage, bytes: null };
}
export async function readFileRow(row: { storage_path: string; data?: Uint8Array | null }) {
  return row.data != null ? Buffer.from(row.data) : fs.readFile(row.storage_path);
}
// Tệp trong DB mất cùng dòng dữ liệu, chỉ tệp trên ổ đĩa cần xoá riêng
export async function removeStored(storage: string) {
  if (storage !== IN_DB) await fs.rm(storage, { force: true });
}
