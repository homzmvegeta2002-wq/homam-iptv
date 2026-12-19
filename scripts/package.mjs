// Build the webOS .ipk with ares-package, excluding everything that is
// not runtime app content (tests, docs, scripts, CI, VCS, this file...).
// Prerequisites: @webos-tools/cli on PATH
//   npm install -g @webos-tools/cli@3.2.6
// Output: dist/com.homam.iptv_<version>_all.ipk (name comes from appinfo.json)
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

mkdirSync('dist', { recursive: true });

const excludes = [
  '.git',
  '.github',
  'tests',
  'docs',
  'scripts',
  'dist',
  'node_modules',
  '*.md',
  'package.json',
  'package-lock.json',
  '.gitignore',
  '.gitattributes',
  'LICENSE',
];

const args = ['-o', 'dist', ...excludes.flatMap((p) => ['-e', p]), '.'];
// `shell: true` on Windows so the ares-package npm shim (.ps1/.cmd) resolves.
const result = spawnSync('ares-package', args, {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
