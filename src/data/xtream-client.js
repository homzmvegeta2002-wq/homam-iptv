// Secure-ish Xtream Codes API client (Phase 2).
//
// Protocol reality (documented, not fixable client-side): Xtream's
// `player_api.php` takes username/password as URL query parameters,
// and most panels are plain HTTP. We therefore treat every URL this
// client builds as a SECRET: URLs are never logged, never included in
// thrown errors, and error messages are written for the TV login
// screen. Verified by unit tests (no error string may contain the
// password). Prefer HTTPS panels; see docs/PHASE2.md.
//
// Transport is injected (`fetchFn`) so the client is unit-testable in
// Node with a mock and uses the TV's native fetch on webOS. Every
// request has an AbortController timeout.

import {
  normalizeAccountInfo,
  normalizeCategories,
  normalizeLiveStreams,
  normalizeVodStreams,
  normalizeSeriesList,
  normalizeSeriesInfo,
  isAccountExpired,
} from './xtream-normalize.js';

export const CATEGORY_TYPES = Object.freeze(['live', 'vod', 'series']);

const CATEGORY_ACTIONS = Object.freeze({
  live: 'get_live_categories',
  vod: 'get_vod_categories',
  series: 'get_series_categories',
});

export function createXtreamError(code, message) {
  const err = new Error(message);
  err.name = 'XtreamError';
  err.code = code;
  return err;
}

function userFacingCategoryError(type, err) {
  return { code: err.code ?? 'UNKNOWN', message: err.message ?? 'Unknown error.' };
}

/**
 * @param {object} [options]
 * @param {Function} [options.fetchFn] fetch-compatible (url, init) => Promise<Response-like>
 * @param {number} [options.timeoutMs]
 */
export function createXtreamClient(options = {}) {
  const fetchFn = options.fetchFn ?? ((...args) => globalThis.fetch(...args));
  const timeoutMs = options.timeoutMs ?? 15000;

  async function requestJson(credentials, action, extraParams = {}) {
    const url = apiUrl(credentials, action, extraParams);

    const controller = new AbortController();
    let timedOut = false;
    const timeoutError = () =>
      createXtreamError(
        'TIMEOUT',
        'The server took too long to respond. Check the address and your network connection.',
      );
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(timeoutError());
      }, timeoutMs);
    });

    const operation = (async () => {
      let response;
      try {
        response = await fetchFn(url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
      } catch {
        if (timedOut || controller.signal.aborted) throw timeoutError();
        // Deliberately generic: fetch errors must never echo the URL
        // (which contains the password) into UI or logs.
        throw createXtreamError(
          'NETWORK',
          'Could not reach the server. Check the server URL and your network connection.',
        );
      }
      if (!response || response.ok !== true) {
        const status = response?.status ?? 'unknown';
        throw createXtreamError('HTTP_ERROR', `The server returned an error (HTTP ${status}). Try again later.`);
      }
      try {
        return await response.json();
      } catch {
        if (timedOut || controller.signal.aborted) throw timeoutError();
        throw createXtreamError('INVALID_RESPONSE', 'The server response could not be understood. It may not be an Xtream server.');
      }
    })();
    operation.catch(() => {}); // swallowed if the timeout wins the race

    try {
      return await Promise.race([operation, timeoutPromise]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Text variant of requestJson (XMLTV): same timeout race + error taxonomy. */
  async function requestText(url) {
    const controller = new AbortController();
    let timedOut = false;
    const timeoutError = () =>
      createXtreamError(
        'TIMEOUT',
        'The server took too long to respond. Check the address and your network connection.',
      );
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(timeoutError());
      }, timeoutMs);
    });
    const operation = (async () => {
      let response;
      try {
        response = await fetchFn(url, {
          method: 'GET',
          headers: { Accept: 'text/xml, application/xml, text/plain' },
          signal: controller.signal,
        });
      } catch {
        if (timedOut || controller.signal.aborted) throw timeoutError();
        throw createXtreamError(
          'NETWORK',
          'Could not reach the server. Check the address and your network connection.',
        );
      }
      if (!response || response.ok !== true) {
        const status = response?.status ?? 'unknown';
        throw createXtreamError('HTTP_ERROR', `The server returned an error (HTTP ${status}). Try again later.`);
      }
      try {
        return await response.text();
      } catch {
        if (timedOut || controller.signal.aborted) throw timeoutError();
        throw createXtreamError('INVALID_RESPONSE', 'The server response could not be understood.');
      }
    })();
    operation.catch(() => {});
    try {
      return await Promise.race([operation, timeoutPromise]);
    } finally {
      clearTimeout(timer);
    }
  }

  function apiUrl(credentials, action, extraParams = {}) {
    const params = new URLSearchParams();
    params.set('username', credentials.username);
    params.set('password', credentials.password);
    if (action) params.set('action', action);
    for (const [key, value] of Object.entries(extraParams)) params.set(key, String(value));
    return `${credentials.serverUrl}/player_api.php?${params.toString()}`;
  }

  /** Authenticate; resolves the normalized account or throws a coded XtreamError. */
  async function authenticate(credentials) {
    const payload = await requestJson(credentials, null);
    const account = normalizeAccountInfo(payload);
    if (!account) {
      throw createXtreamError('INVALID_RESPONSE', 'The server response did not include account information.');
    }
    if (!account.auth) {
      throw createXtreamError('AUTH_FAILED', 'Login failed: the server rejected this username or password.');
    }
    if (isAccountExpired(account)) {
      const date = new Date(account.expDateMs).toISOString().slice(0, 10);
      throw createXtreamError('ACCOUNT_EXPIRED', `This account expired on ${date}. Renew it with your provider, then sign in again.`);
    }
    return account;
  }

  /** Fetch one category list ('live' | 'vod' | 'series'). */
  async function getCategories(credentials, type) {
    const action = CATEGORY_ACTIONS[type];
    if (!action) {
      throw createXtreamError('VALIDATION', `Unknown category type: ${String(type)}`);
    }
    const payload = await requestJson(credentials, action);
    if (!Array.isArray(payload)) {
      throw createXtreamError('INVALID_RESPONSE', 'The server returned an unexpected categories response.');
    }
    return normalizeCategories(payload);
  }

  /**
   * Authenticate, then fetch all three category lists in parallel.
   * Category failures are partial (reported in categoryErrors), only
   * authentication failures reject the whole call.
   */
  async function fetchAccountAndCategories(credentials) {
    const account = await authenticate(credentials);
    const settled = await Promise.allSettled(
      CATEGORY_TYPES.map((type) => getCategories(credentials, type)),
    );
    const categories = { live: [], vod: [], series: [] };
    const categoryErrors = {};
    CATEGORY_TYPES.forEach((type, i) => {
      const outcome = settled[i];
      if (outcome.status === 'fulfilled') categories[type] = outcome.value;
      else categoryErrors[type] = userFacingCategoryError(type, outcome.reason);
    });
    return { account, categories, categoryErrors };
  }

  // --- Phase 3 content listings (browsing only; no playback URLs) ---

  async function getList(credentials, action, normalize, label) {
    const payload = await requestJson(credentials, action);
    if (!Array.isArray(payload)) {
      throw createXtreamError('INVALID_RESPONSE', `The server returned an unexpected ${label} response.`);
    }
    return normalize(payload, credentials.serverUrl);
  }

  /** `get_live_streams` → normalized channel rows (no stream location retained). */
  function getLiveStreams(credentials) {
    return getList(credentials, 'get_live_streams', normalizeLiveStreams, 'Live TV');
  }

  /** `get_vod_streams` → normalized movie rows (metadata only). */
  function getVodStreams(credentials) {
    return getList(credentials, 'get_vod_streams', normalizeVodStreams, 'Movies');
  }

  /** `get_series` → normalized series listing rows. */
  function getSeriesList(credentials) {
    return getList(credentials, 'get_series', normalizeSeriesList, 'Series');
  }

  /** `get_series_info&series_id=…` → normalized seasons/episodes for browsing. */
  async function getSeriesInfo(credentials, seriesId) {
    const id = seriesId === null || seriesId === undefined ? '' : String(seriesId);
    if (id === '') {
      throw createXtreamError('VALIDATION', 'A series ID is required.');
    }
    const payload = await requestJson(credentials, 'get_series_info', { series_id: id });
    const detail = normalizeSeriesInfo(payload, { baseUrl: credentials.serverUrl, requestedId: id });
    if (!detail) {
      throw createXtreamError('INVALID_RESPONSE', 'The server returned an unexpected series detail response.');
    }
    return detail;
  }

  // --- Phase 10A EPG endpoints (provisional conventions, see docs/PHASE10.md) ---

  /** `get_short_epg&stream_id=…` raw payload (normalization lives in epg-normalize). */
  async function getShortEpg(credentials, streamId) {
    const id = streamId === null || streamId === undefined ? '' : String(streamId);
    if (id === '') throw createXtreamError('VALIDATION', 'A channel stream ID is required.');
    return requestJson(credentials, 'get_short_epg', { stream_id: id });
  }

  /** `get_simple_data_table` raw payload (bulk EPG, provisional shape). */
  async function getSimpleDataTable(credentials) {
    return requestJson(credentials, 'get_simple_data_table');
  }

  /** `xmltv.php` text (provisional endpoint; bounded + sanitized by epg-xmltv). */
  async function getXmltvText(credentials) {
    const params = new URLSearchParams();
    params.set('username', credentials.username);
    params.set('password', credentials.password);
    return requestText(`${credentials.serverUrl}/xmltv.php?${params.toString()}`);
  }

  return {
    authenticate,
    getCategories,
    fetchAccountAndCategories,
    getLiveStreams,
    getVodStreams,
    getSeriesList,
    getSeriesInfo,
    getShortEpg,
    getSimpleDataTable,
    getXmltvText,
  };
}
