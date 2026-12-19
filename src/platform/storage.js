// Synchronous key/value storage adapter (webOS-compatible).
//
// On a real LG webOS TV the backend is window.localStorage, which the
// TV's Chromium persists per-app across launches. If localStorage is
// unavailable or throws (quota, private mode, desktop browser quirks)
// we fall back to an in-memory store: the app keeps working for the
// current session, but nothing persists — callers can read
// `persistent` to surface that honestly in diagnostics.
//
// SECURITY LIMITATION (see docs/PHASE2.md): localStorage on webOS is a
// per-app store readable by any script running in the app's context
// (and by anyone who can attach the remote inspector to their own TV).
// There is no secure-enclave/keychain API exposed to webOS TV web apps
// in the sources verified for Phase 1, so credentials saved here are
// stored *unencrypted* in the app profile. We mitigate by (1) never
// logging values, (2) keeping exactly one namespaced key, and
// (3) offering a remember-me toggle + logout that clears the entry.
// We deliberately do NOT pretend base64/obfuscation is encryption.

export function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

function probeLocalStorage() {
  try {
    const ls = globalThis.localStorage;
    if (!ls) return null;
    const probeKey = '__homam_iptv_probe__';
    ls.setItem(probeKey, '1');
    ls.removeItem(probeKey);
    return ls;
  } catch {
    return null;
  }
}

/**
 * @param {{getItem:Function,setItem:Function,removeItem:Function}|null} [backend]
 *   explicit backend for tests; defaults to localStorage with memory fallback.
 * @returns {{getItem:(k:string)=>string|null,setItem:(k:string,v:string)=>boolean,
 *            removeItem:(k:string)=>boolean,persistent:boolean}}
 */
export function createStorageAdapter(backend) {
  const resolved = backend ?? probeLocalStorage();
  const persistent = resolved !== null;
  const store = resolved ?? createMemoryStorage();

  return {
    persistent,
    getItem(key) {
      try {
        const value = store.getItem(key);
        return typeof value === 'string' ? value : null;
      } catch {
        return null;
      }
    },
    setItem(key, value) {
      try {
        store.setItem(key, String(value));
        return true;
      } catch {
        return false;
      }
    },
    removeItem(key) {
      try {
        store.removeItem(key);
        return true;
      } catch {
        return false;
      }
    },
  };
}
