// Giao diện nhân viên được tách thành nhiều file nhỏ (frontend/chatos); server ghép lại thành /chatos.js và /chatos.css.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { buildChatosCss, buildChatosJs } from '../src/gateway/frontend-assets.js';

const DIR = 'frontend/chatos';
const jsFiles = (dir: string): string[] =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((f) =>
      f.isDirectory()
        ? jsFiles(path.join(dir, f.name))
        : f.name.endsWith('.js')
          ? [path.join(dir, f.name)]
          : [],
    );

describe('ghép giao diện ChatOS', () => {
  it('file chatos.js ghép ra đúng cú pháp và có đủ mọi file nguồn', async () => {
    const js = await buildChatosJs(DIR);
    expect(() => new vm.Script(js)).not.toThrow();
    expect(js).toContain('function buildInfoPanel() {');
    for (const f of jsFiles(DIR + '/js')) {
      const firstCode = fs
        .readFileSync(f, 'utf8')
        .split('\n')
        .find((l) => l.trim() && !l.trim().startsWith('//'))!;
      expect(js, f).toContain(firstCode.replace(/\r$/, ''));
    }
  });
  it('mỗi file nguồn tự đọc được (không cắt ngang giữa một câu lệnh)', () => {
    // file trong 14-panel là thân hàm buildInfoPanel → kiểm tra bên trong một hàm
    for (const f of jsFiles(DIR + '/js')) {
      const code = fs.readFileSync(f, 'utf8');
      expect(() => new vm.Script(`(function(){\n${code}\n})`), f).not.toThrow();
    }
  });
  it('chatos.css có đủ mọi file nguồn', async () => {
    const css = await buildChatosCss(DIR);
    for (const f of fs.readdirSync(DIR + '/css'))
      expect(css, f).toContain(
        fs
          .readFileSync(path.join(DIR, 'css', f), 'utf8')
          .replace(/\r\n/g, '\n')
          .split('\n')[1],
      );
  });
});
