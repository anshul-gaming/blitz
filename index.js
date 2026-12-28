import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(rootDir, 'dist', 'index.js');

if (!fs.existsSync(entry)) {
  const tscBin = path.join(rootDir, 'node_modules', 'typescript', 'bin', 'tsc');
  if (fs.existsSync(tscBin)) {
    console.log('[Blitz Football] dist/index.js missing — compiling TypeScript...');
    execFileSync(process.execPath, [tscBin], { cwd: rootDir, stdio: 'inherit' });
  } else {
    console.error('[Blitz Football] dist/index.js not found. Ensure the wispbyte branch dist/ folder is intact or run `npm run build`.');
    process.exit(1);
  }
}

await import(pathToFileURL(entry).href);
