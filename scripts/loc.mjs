import fs from 'node:fs';
import path from 'node:path';

function collectTsFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

function summarizeGroup(label, files) {
  let total = 0;
  let nonEmpty = 0;
  let maxLines = 0;
  let maxFile = '';
  for (const f of files) {
    const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
    const nEmpty = lines.filter((l) => l.trim().length > 0).length;
    total += lines.length;
    nonEmpty += nEmpty;
    if (lines.length > maxLines) {
      maxLines = lines.length;
      maxFile = path.relative(process.cwd(), f).replace(/\\/g, '/');
    }
  }
  return { label, files: files.length, total, nonEmpty, maxLines, maxFile };
}

const root = process.cwd();
const srcFiles = collectTsFiles(path.join(root, 'src'));
const testFiles = collectTsFiles(path.join(root, 'tests'));

const buckets = new Map();
for (const f of srcFiles) {
  const rel = path.relative(root, f).replace(/\\/g, '/');
  const parts = rel.split('/');
  const key = parts.length >= 3 ? `${parts[0]}/${parts[1]}` : 'src (entry/config)';
  if (!buckets.has(key)) buckets.set(key, []);
  buckets.get(key).push(f);
}

const order = ['src/discord', 'src/engine', 'src/storage', 'src/renderers', 'src/types', 'src (entry/config)'];
const rows = order.filter((k) => buckets.has(k)).map((k) => summarizeGroup(k, buckets.get(k)));
const srcSummary = summarizeGroup('src (all)', srcFiles);
const testSummary = summarizeGroup('tests (all)', testFiles);
const allSummary = summarizeGroup('TOTAL (src + tests)', [...srcFiles, ...testFiles]);

console.log('\nBlitz Football — TypeScript Codebase LOC Summary\n');
for (const r of [...rows, srcSummary, testSummary, allSummary]) {
  const sep = r.label === 'src (all)' || r.label === 'TOTAL (src + tests)' ? '------------------------------------------------------------------------\n' : '';
  process.stdout.write(
    `${sep}${r.label.padEnd(20)} | ${String(r.files).padStart(2)} files | ${String(r.total).padStart(6)} total lines | ${String(r.nonEmpty).padStart(6)} non-empty | max ${String(r.maxLines).padStart(3)} (${r.maxFile})\n`,
  );
}
console.log('');
