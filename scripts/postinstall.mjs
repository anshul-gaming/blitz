import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const tscPath = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const tsconfigPath = path.join(root, 'tsconfig.json');
const srcEntry = path.join(root, 'src', 'index.ts');

// Build dist automatically after npm install on hosts like Wispbyte when TypeScript & src/ exist.
if (!fs.existsSync(tscPath) || !fs.existsSync(tsconfigPath) || !fs.existsSync(srcEntry)) {
  process.exit(0);
}

execFileSync(process.execPath, [tscPath], { cwd: root, stdio: 'inherit' });
