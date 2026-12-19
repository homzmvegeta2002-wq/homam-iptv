import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseUserAgent,
  parsePalmDeviceInfo,
  detectPlatform,
} from '../src/platform/platform-detect.js';

// NOTE: the JSON strings below are minimal hand-built fixtures used only
// to unit-test the *parser*. They are not device data, not streaming
// data, and are never shipped in the app package.

test('parseUserAgent detects a SmartTV UA and Chrome major', () => {
  const ua = 'Mozilla/5.0 (Web0S; Linux) AppleWebKit/537.36 Chrome/108.0.0.0 SmartTV Safari/537.36';
  const r = parseUserAgent(ua);
  assert.equal(r.isSmartTV, true);
  assert.equal(r.chromeMajor, 108);
});

test('parseUserAgent on a desktop browser UA', () => {
  const r = parseUserAgent('Mozilla/5.0 Chrome/126.0.0.0 Safari/537.36');
  assert.equal(r.isSmartTV, false);
  assert.equal(r.chromeMajor, 126);
});

test('parsePalmDeviceInfo parses the JSON-string form', () => {
  const json = JSON.stringify({
    modelName: 'OLED65G3',
    platformVersion: '8.0.0',
    platformVersionMajor: '8',
    platformVersionMinor: '0',
    platformVersionDot: '0',
    screenWidth: 3840,
    screenHeight: 2160,
  });
  const r = parsePalmDeviceInfo(json);
  assert.equal(r.modelName, 'OLED65G3');
  assert.equal(r.platformVersionMajor, 8);
  assert.equal(r.screenWidth, 3840);
});

test('parsePalmDeviceInfo tolerates objects, garbage, and null', () => {
  assert.equal(parsePalmDeviceInfo({ modelName: 'X' }).modelName, 'X');
  const empty = parsePalmDeviceInfo('not json');
  assert.equal(empty.modelName, null);
  assert.equal(parsePalmDeviceInfo(null).modelName, null);
  assert.equal(parsePalmDeviceInfo(undefined).platformVersion, null);
});

test('detectPlatform: browser fallback when nothing webOS is present', () => {
  const p = detectPlatform({ userAgent: 'Mozilla/5.0 Chrome/126.0.0.0', innerWidth: 800, innerHeight: 600 });
  assert.equal(p.kind, 'browser-fallback');
  assert.equal(p.isWebOSTV, false);
  assert.equal(p.modelName, 'unknown');
  assert.equal(p.platformVersion, 'unknown');
});

test('detectPlatform: webOS TV via PalmSystem.deviceInfo', () => {
  const p = detectPlatform({
    userAgent: 'Mozilla/5.0 SmartTV Chrome/108.0.0.0',
    innerWidth: 1920,
    innerHeight: 1080,
    devicePixelRatio: 1,
    palmDeviceInfo: JSON.stringify({ modelName: 'OLED65G3', platformVersion: '8.1.2', screenWidth: 3840, screenHeight: 2160 }),
    hasPalmSystem: true,
  });
  assert.equal(p.kind, 'webos-tv');
  assert.equal(p.modelName, 'OLED65G3');
  assert.equal(p.platformVersion, '8.1.2');
  assert.equal(p.chromeMajor, 108);
  assert.equal(p.screen.width, 3840); // PalmSystem screen wins over viewport
});
