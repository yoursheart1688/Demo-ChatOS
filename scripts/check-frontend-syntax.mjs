import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve('frontend/chatos/js');
const files = [];

async function sortedEntries(directory) {
  return (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
}

async function collect(directory) {
  for (const entry of await sortedEntries(directory)) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) await collect(filename);
    else if (entry.isFile() && filename.endsWith('.js')) files.push(filename);
  }
}

async function readAll(directory) {
  const parts = [];
  for (const entry of await sortedEntries(directory)) {
    if (entry.isFile() && entry.name.endsWith('.js')) {
      parts.push((await readFile(path.join(directory, entry.name), 'utf8')).replace(/\r\n/g, '\n'));
    }
  }
  return parts.join('');
}

await collect(root);
for (const filename of files.sort()) {
  const source = await readFile(filename, 'utf8');
  new vm.Script(source, { filename });
}

// Also parse the exact concatenated shape served by backend/src/gateway/frontend-assets.ts.
// Individual files can all be valid while their combined lexical scope still contains a conflict.
let body = '';
for (const entry of await sortedEntries(root)) {
  const filename = path.join(root, entry.name);
  if (entry.isDirectory() && entry.name.endsWith('-panel')) {
    body += `  function buildInfoPanel() {\n${await readAll(filename)}    return panelApi;\n  }\n`;
  } else if (entry.isFile() && entry.name.endsWith('.js')) {
    body += (await readFile(filename, 'utf8')).replace(/\r\n/g, '\n');
  }
}

const bundle = `(() => {\n  const root = document.getElementById('chatos');\n  if (!root) return;\n${body}})();\n`;
new vm.Script(bundle, { filename: 'chatos.bundle.js' });

process.stdout.write(
  `Frontend syntax OK: ${files.length} source files and the assembled ChatOS bundle checked.\n`,
);
