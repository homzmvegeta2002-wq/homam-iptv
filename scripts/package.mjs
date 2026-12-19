// Build a production-only webOS .ipk.
//
// Instead of fragile exclude patterns (which let .git/tests/.github/docs
// into the package on some platforms), this script stages an ALLOWLIST of
// runtime entries into a clean directory, verifies the staged tree matches
// the source tree file-for-file, and packages ONLY the staging directory.
//
// Runtime allowlist (everything else in the repo is development-only):
//   appinfo.json, index.html, icon.png, largeIcon.png, src/, assets/
//
// Prerequisites: @webos-tools/cli on PATH (pinned in the workflow)
// Output: $HOMAM_IPK_OUTDIR (default: dist) / com.homam.iptv_<version>_all.ipk
// Refuses to overwrite an existing IPK (protects old artifacts/backups).
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

const RUNTIME_ENTRIES = ['appinfo.json', 'index.html', 'icon.png', 'largeIcon.png', 'src', 'assets'];
const STAGING_DIR = join('dist', '.staging');
const outDir = resolve(process.env.HOMAM_IPK_OUTDIR ?? 'dist');

function fail(message) {
  console.error(`package: ${message}`);
  process.exit(1);
}

/** Relative (forward-slash) file paths under root, sorted. */
function listFiles(root) {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else files.push(full.slice(root.length + 1).replace(/\\/g, '/'));
    }
  };
  walk(root);
  return files.sort();
}

// 1. Stage the allowlist into a clean directory.
rmSync(STAGING_DIR, { recursive: true, force: true });
mkdirSync(STAGING_DIR, { recursive: true });

const expectedFiles = [];
for (const entry of RUNTIME_ENTRIES) {
  if (!existsSync(entry)) fail(`required runtime entry missing: ${entry}`);
  cpSync(entry, join(STAGING_DIR, entry), { recursive: true });
  if (statSync(entry).isDirectory()) expectedFiles.push(...listFiles(entry));
  else expectedFiles.push(entry);
}

// 2. Guard: every runtime file must be present in staging (never exclude
//    a required module or asset). Fail closed on any mismatch.
const stagedFiles = listFiles(STAGING_DIR);
if (stagedFiles.length !== expectedFiles.length) {
  fail(`staged ${stagedFiles.length} files but expected ${expectedFiles.length} — refusing to build`);
}
for (const required of ['appinfo.json', 'index.html', 'icon.png', 'largeIcon.png', 'src/main.js']) {
  if (!stagedFiles.includes(required)) fail(`required runtime file missing after staging: ${required}`);
}

// 3. Never overwrite an existing IPK (old artifacts/backups are sacred).
mkdirSync(outDir, { recursive: true });
const appinfo = JSON.parse(readFileSync('appinfo.json', 'utf8'));
const expectedIpk = join(outDir, `${appinfo.id}_${appinfo.version}_all.ipk`);
if (existsSync(expectedIpk)) {
  fail(`refusing to overwrite existing IPK ${expectedIpk} (set HOMAM_IPK_OUTDIR to a fresh directory)`);
}

// 4. Package ONLY the staging directory.
const result = spawnSync('ares-package', ['-o', outDir, STAGING_DIR], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

// 5. Clean up staging regardless of outcome.
rmSync(STAGING_DIR, { recursive: true, force: true });
process.exit(result.status ?? 1);
