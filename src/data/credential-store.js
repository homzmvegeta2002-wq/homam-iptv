// Local credential persistence for the Xtream login (Phase 2).
//
// Storage: one namespaced key in the platform storage adapter (see
// src/platform/storage.js for the backend + security limitations).
// This module is the ONLY place credential values are serialized, and
// it never logs them. Shape on disk:
//   { v: 1, serverUrl, username, password, savedAt }
// `load()` is defensive: corrupt/foreign data yields null (and the bad
// entry is removed), never a throw into the boot path.

import { validateLoginInput } from './xtream-validate.js';

export const CREDENTIAL_STORAGE_KEY = 'homam.iptv.credentials.v1';

const hasCredentialShape = (v) =>
  v &&
  typeof v === 'object' &&
  typeof v.serverUrl === 'string' &&
  typeof v.username === 'string' &&
  typeof v.password === 'string';

/**
 * @param {ReturnType<typeof import('../platform/storage.js').createStorageAdapter>} storage
 */
export function createCredentialStore(storage) {
  function save(credentials) {
    const result = validateLoginInput(credentials);
    if (!result.ok) return false;
    const record = { v: 1, ...result.value, savedAt: Date.now() };
    return storage.setItem(CREDENTIAL_STORAGE_KEY, JSON.stringify(record));
  }

  function load() {
    const raw = storage.getItem(CREDENTIAL_STORAGE_KEY);
    if (raw === null) return null;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      storage.removeItem(CREDENTIAL_STORAGE_KEY);
      return null;
    }
    if (!hasCredentialShape(parsed)) {
      storage.removeItem(CREDENTIAL_STORAGE_KEY);
      return null;
    }
    // Full login validation (not just shape): empty/malformed values
    // are cleared so a bad entry cannot trigger a failing restore on
    // every launch. Valid entries return the normalized value.
    const validation = validateLoginInput(parsed);
    if (!validation.ok) {
      storage.removeItem(CREDENTIAL_STORAGE_KEY);
      return null;
    }
    return validation.value;
  }

  function clear() {
    return storage.removeItem(CREDENTIAL_STORAGE_KEY);
  }

  return { save, load, clear, has: () => load() !== null };
}
