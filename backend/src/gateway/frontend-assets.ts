// Ghép giao diện nhân viên ChatOS từ nhiều file nhỏ thành /chatos.js và /chatos.css.
// Nguồn: frontend/chatos/js/*.js và frontend/chatos/css/*.css, ghép theo THỨ TỰ TÊN FILE (01-, 02-, …).
// Thư mục js/14-panel được đặt bên trong hàm buildInfoPanel() (panel phải "Tích Hợp ChatOS"), file cuối của nó khai báo panelApi.
// Bản chạy thử: ghép lại mỗi lần tải trang (sửa file là thấy ngay). Bản chính thức: ghép 1 lần rồi giữ trong bộ nhớ.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const PRODUCTION = process.env.NODE_ENV === 'production' || process.argv.includes('--production');
const cache = new Map<string, string>();

async function sortedFiles(dir: string) {
  return (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
}
async function readAll(dir: string, ext: string) {
  const parts: string[] = [];
  for (const f of await sortedFiles(dir))
    if (f.isFile() && f.name.endsWith(ext))
      parts.push((await readFile(path.join(dir, f.name), 'utf8')).replace(/\r\n/g, '\n'));
  return parts.join('');
}

export async function buildChatosJs(chatosDir: string) {
  const jsDir = path.join(chatosDir, 'js');
  let body = '';
  for (const f of await sortedFiles(jsDir)) {
    if (f.isDirectory() && f.name.endsWith('-panel'))
      body += `  function buildInfoPanel() {\n${await readAll(path.join(jsDir, f.name), '.js')}    return panelApi;\n  }\n`;
    else if (f.isFile() && f.name.endsWith('.js'))
      body += (await readFile(path.join(jsDir, f.name), 'utf8')).replace(/\r\n/g, '\n');
  }
  return `// ChatOS: giao diện nhân viên (Messenger · Instagram · Zalo · Web). File GHÉP TỰ ĐỘNG từ frontend/chatos/js: sửa file nguồn, đừng sửa file này.
// Mọi chữ của khách được hiển thị bằng textContent (không dùng innerHTML).
(() => {
  const root = document.getElementById('chatos');
  if (!root) return;
${body}})();
`;
}
export async function buildChatosCss(chatosDir: string) {
  return (
    `/* ChatOS: giao diện nhân viên. File GHÉP TỰ ĐỘNG từ frontend/chatos/css: sửa file nguồn, đừng sửa file này. */\n` +
    (await readAll(path.join(chatosDir, 'css'), '.css'))
  );
}
export async function chatosAsset(chatosDir: string, kind: 'js' | 'css') {
  if (PRODUCTION && cache.has(kind)) return cache.get(kind)!;
  const out = kind === 'js' ? await buildChatosJs(chatosDir) : await buildChatosCss(chatosDir);
  if (PRODUCTION) cache.set(kind, out);
  return out;
}
