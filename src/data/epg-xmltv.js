// Conservative XMLTV parser (Phase 10A).
//
// No DOMParser and no external entities: DOCTYPE/ENTITY declarations
// are rejected outright, input size and programme/channel counts are
// bounded, and parsing is a bounded linear scan (regex over a capped
// string) — malformed input yields an empty/truncated result or a
// coded safe error, never a crash and never entity expansion.

import { createXtreamError } from './xtream-client.js';
import { normalizeProgrammeList } from './epg-normalize.js';

export const XMLTV_MAX_INPUT_CHARS = 6_000_000;
export const XMLTV_MAX_PROGRAMMES = 20_000;
export const XMLTV_MAX_CHANNELS = 5_000;

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeXmlEntities(text) {
  if (typeof text !== 'string') return '';
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, body) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body] ?? match;
  });
}

function stripTags(fragment) {
  return String(fragment).replace(/<[^>]*>/g, '');
}

function tagText(body, tag) {
  const match = body.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'));
  return match ? decodeXmlEntities(stripTags(match[1])).trim() : null;
}

function tagAttr(attrs, name) {
  const match = attrs.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  return match ? decodeXmlEntities(match[1] ?? match[2] ?? '') : null;
}

function iconAttr(body) {
  const match = body.match(/<icon\b([^>]*)>/i);
  return match ? tagAttr(match[1], 'src') : null;
}

/**
 * Parse an XMLTV document.
 * @returns {{channels:Object<string,{id:string,name:string|null}>,
 *            byChannel:Object<string,object[]>, truncated:boolean}}
 */
export function parseXmltv(xmlText, { baseUrl = null } = {}) {
  if (typeof xmlText !== 'string' || xmlText === '') {
    return { channels: {}, byChannel: {}, truncated: false };
  }
  if (xmlText.length > XMLTV_MAX_INPUT_CHARS) {
    throw createXtreamError('INVALID_RESPONSE', 'The EPG response was too large to process safely.');
  }
  if (/<!DOCTYPE/i.test(xmlText) || /<!ENTITY/i.test(xmlText)) {
    throw createXtreamError('INVALID_RESPONSE', 'The EPG response was rejected for safety.');
  }

  const channels = {};
  let truncated = false;
  for (const match of xmlText.matchAll(/<channel\b([^>]*)>([\s\S]*?)<\/channel>/gi)) {
    const id = tagAttr(match[1], 'id');
    if (!id) continue;
    if (Object.keys(channels).length >= XMLTV_MAX_CHANNELS) {
      truncated = true;
      continue;
    }
    channels[id] = { id, name: tagText(match[2], 'display-name') };
  }

  const grouped = new Map();
  let programmeCount = 0;
  for (const match of xmlText.matchAll(/<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi)) {
    programmeCount += 1;
    if (programmeCount > XMLTV_MAX_PROGRAMMES) {
      truncated = true;
      break;
    }
    const channelId = tagAttr(match[1], 'channel');
    if (!channelId) continue;
    const body = match[2];
    const raw = {
      title: tagText(body, 'title'),
      description: tagText(body, 'desc'),
      category: tagText(body, 'category'),
      start: tagAttr(match[1], 'start'),
      end: tagAttr(match[1], 'stop'),
      icon: iconAttr(body),
    };
    if (!grouped.has(channelId)) grouped.set(channelId, []);
    grouped.get(channelId).push(raw);
  }

  const byChannel = {};
  for (const [channelId, list] of grouped) {
    const programmes = normalizeProgrammeList(list, channelId, { baseUrl, source: 'xmltv' });
    if (programmes.length > 0) byChannel[channelId] = programmes;
  }
  return { channels, byChannel, truncated };
}
