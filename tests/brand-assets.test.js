import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

// Brand asset regression tests (Phase 12). Node has no DOMParser, so
// this performs a strict structural check: single root <svg>, balanced
// tags with a stack, no raster embeds, no external references, and the
// presence of a viewBox + accessible <title>. The SVGs were also parsed
// with a real XML parser in the browser during Phase 12 QA.

const ASSETS = [
  'logo-symbol',
  'logo-horizontal',
  'logo-horizontal-light',
  'logo-mono',
  'logo-compact',
  'logo-nav',
  'icon-app',
];

const path = (name) => new URL(`../assets/brand/${name}.svg`, import.meta.url);

function checkWellFormed(xml) {
  const stack = [];
  const tagRe = /<\/?([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/g;
  let match;
  while ((match = tagRe.exec(xml)) !== null) {
    const [full, name, rest] = match;
    if (full.startsWith('<?') || full.startsWith('<!')) continue;
    if (full.startsWith('</')) {
      if (stack.pop() !== name) return `unbalanced closing tag </${name}>`;
    } else if (!rest.trimEnd().endsWith('/')) {
      stack.push(name);
    }
  }
  return stack.length === 0 ? null : `unclosed tags: ${stack.join(',')}`;
}

test('all seven brand SVGs exist and are structurally valid', () => {
  for (const name of ASSETS) {
    assert.equal(existsSync(path(name)), true, `${name}.svg missing`);
    const xml = readFileSync(path(name), 'utf8');
    assert.match(xml.trim(), /^<svg[\s>]/, `${name}: must start with <svg>`);
    assert.match(xml.trim(), /<\/svg>$/, `${name}: must end with </svg>`);
    const problem = checkWellFormed(xml);
    assert.equal(problem, null, `${name}: ${problem}`);
    // Exactly one root svg element:
    assert.equal((xml.match(/<svg[\s>]/g) ?? []).length, 1, `${name}: single root svg`);
  }
});

test('brand SVGs declare viewBox and an accessible title', () => {
  for (const name of ASSETS) {
    const xml = readFileSync(path(name), 'utf8');
    assert.match(xml, /viewBox="0 0 \d+ \d+"/, `${name}: viewBox`);
    assert.match(xml, /<title[^>]*>[^<]+<\/title>/, `${name}: <title>`);
  }
});

test('brand SVGs embed no raster image and reference nothing external', () => {
  for (const name of ASSETS) {
    const xml = readFileSync(path(name), 'utf8');
    assert.equal(/<image[\s>]/.test(xml), false, `${name}: no <image> raster embed`);
    assert.equal(/data:image/.test(xml), false, `${name}: no data: raster`);
    assert.equal(/href\s*=\s*["']?(https?:|\/\/)/.test(xml), false, `${name}: no external href`);
    assert.equal(/<script[\s>]/i.test(xml), false, `${name}: no script`);
    assert.equal(/xlink:href/.test(xml), false, `${name}: no xlink references`);
  }
});

test('app identity is unchanged by the rebrand', () => {
  const appinfo = JSON.parse(readFileSync(new URL('../appinfo.json', import.meta.url), 'utf8'));
  assert.equal(appinfo.id, 'com.homam.iptv');
  assert.equal(appinfo.version, '1.0.0');
  assert.equal(appinfo.title, 'HOMAM IPTV');
});
