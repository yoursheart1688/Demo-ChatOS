import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const frontendRoot = path.join(projectRoot, 'frontend');
const sourceExtensions = new Set(['.html', '.css']);
const ignoredProtocols = /^(?:https?:|data:|blob:|mailto:|tel:|javascript:|about:)/i;
const references = [];

function walk(directory) {
  if (!fs.existsSync(directory)) return;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(absolutePath);
    else if (entry.isFile() && sourceExtensions.has(path.extname(entry.name).toLowerCase())) {
      references.push(absolutePath);
    }
  }
}

function shouldSkip(rawValue) {
  const value = rawValue.trim();
  return !value || value.startsWith('#') || value.startsWith('/') || ignoredProtocols.test(value);
}

function cleanReference(rawValue) {
  return rawValue.trim().replace(/[?#].*$/, '');
}

function lineNumberAt(content, offset) {
  let line = 1;
  for (let index = 0; index < offset; index += 1) {
    if (content.charCodeAt(index) === 10) line += 1;
  }
  return line;
}

function addReference(sourceFile, lineNumber, rawValue, kind) {
  if (shouldSkip(rawValue)) return;
  const reference = cleanReference(rawValue);
  if (!reference) return;

  let decoded;
  try {
    decoded = decodeURIComponent(reference);
  } catch {
    decoded = reference;
  }

  const target = path.resolve(path.dirname(sourceFile), decoded);
  const relativeTarget = path.relative(projectRoot, target);
  if (relativeTarget.startsWith('..') || path.isAbsolute(relativeTarget)) {
    console.error(`Outside project root: ${path.relative(projectRoot, sourceFile)}:${lineNumber} -> ${rawValue}`);
    failures.push({ sourceFile, lineNumber, rawValue, reason: 'outside project root' });
    return;
  }

  checked += 1;
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    failures.push({ sourceFile, lineNumber, rawValue, reason: 'target file does not exist' });
    console.error(`Missing ${kind}: ${path.relative(projectRoot, sourceFile)}:${lineNumber} -> ${rawValue}`);
  }
}

const failures = [];
let checked = 0;
walk(frontendRoot);

for (const sourceFile of references) {
  const content = fs.readFileSync(sourceFile, 'utf8');

  if (path.extname(sourceFile).toLowerCase() === '.html') {
    const matcher = /\b(?:src|href)\s*=\s*(["'])(.*?)\1/gis;
    for (const match of content.matchAll(matcher)) {
      addReference(sourceFile, lineNumberAt(content, match.index), match[2], 'HTML asset');
    }
  } else {
    const matcher = /url\(\s*(?:(["'])(.*?)\1|([^\s)'";]+))\s*\)/gis;
    for (const match of content.matchAll(matcher)) {
      addReference(sourceFile, lineNumberAt(content, match.index), match[2] ?? match[3] ?? '', 'CSS asset');
    }
  }
}

if (failures.length > 0) {
  console.error(`Static asset check failed: ${failures.length} missing/invalid reference(s), ${checked} local reference(s) checked.`);
  process.exitCode = 1;
} else {
  console.log(`Static asset check passed: ${references.length} HTML/CSS files scanned, ${checked} local references verified.`);
}
