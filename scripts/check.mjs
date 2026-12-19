// Syntax-check every JS file in src/, tests/, and scripts/ with
// `node --check`. Zero dependencies; exits non-zero on the first failure.
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const roots = ['src', 'tests', 'scripts'];
const files = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path);
    else if (path.endsWith('.js') || path.endsWith('.mjs')) files.push(path);
  }
}

for (const root of roots) walk(root);

let failed = 0;
for (const file of files) {
  // The vendored LG library is minified SDK code (already validated by
  // LG's own toolchain); checking our code is the point of this script.
  if (file.includes('webOSTVjs-')) continue;
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    failed += 1;
    console.error(`FAIL ${file}\n${result.stderr ?? ''}`);
  }
}

if (failed > 0) {
  console.error(`check: ${failed} file(s) failed`);
  process.exit(1);
}
console.log(`check: ${files.length} file(s) OK (vendored webOSTV.js excluded)`);
