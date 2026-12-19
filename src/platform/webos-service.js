// Minimal Luna Service Bus wrapper for LG webOS TV.
//
// API shape verified against the webOSTV.js 1.2.13 library shipped in the
// official TV SDK template (@webos-tools/cli 3.2.6, see
// docs/VERIFICATION.md):
//   webOS.service.request("luna://<service>", {
//     method: "<method>", parameters: {...},
//     onSuccess(resp) {}, onFailure(resp) {}, onComplete(resp) {},
//   })
// The library calls onFailure when the response carries an errorCode or
// returnValue === false, and onSuccess otherwise.
//
// Phase 1 deliberately uses exactly ONE Luna call:
//   luna://com.webos.service.tv.systemproperty  /  getSystemInfo
// as a best-effort corroboration of modelName / firmwareVersion /
// sdkVersion. The primary device identity comes from
// window.PalmSystem.deviceInfo (no service call, no permission needed).
//
// Permissions — verified against LG's official ACG guide
// (https://webostv.developer.lge.com/develop/guides/acg-guide, fetched
// during Phase 1; see docs/VERIFICATION.md):
//   * getSystemInfo on com.webos.service.tv.systemproperty belongs to
//     the ACG group "systemconfig.query", which is the ONLY entry in
//     appinfo.json's requiredACG. (We do not call webOS.deviceInfo(),
//     whose 1.2.13+ internally-triggered ACGs — settings.query,
//     arc.query, externalinput.query, profile.query — therefore do not
//     apply to this app.)
//   * ACG enforcement does not exist on webOS TV 25 or lower — which
//     includes our webOS 23 target — so the declaration is inert on the
//     2023 TV and exists for webOS TV 26 (early adoption) / 27+
//     (mandatory, incl. Seller Lounge eligibility) readiness. It also
//     clears the ares-package "requiredACG not defined" warning.
//   * If a call is ever denied, the Luna error reads
//     'Denied method call "<method>" ...' per the guide; the
//     diagnostics view surfaces failures verbatim rather than hiding
//     them.
//
// The wrapper takes the webOS global by injection so it is unit-testable
// with a mock and degrades cleanly in a desktop browser (where
// window.webOS does not exist).

export const SYSTEM_PROPERTY_SERVICE = 'luna://com.webos.service.tv.systemproperty';
export const GET_SYSTEM_INFO_METHOD = 'getSystemInfo';

function makeError(code, message, cause) {
  const err = new Error(message);
  err.code = code;
  if (cause !== undefined) err.cause = cause;
  return err;
}

/**
 * @param {object|null|undefined} webOSGlobal  window.webOS (from webOSTV.js)
 * @param {{timeoutMs?:number}} [options]
 */
export function createWebOSService(webOSGlobal, options = {}) {
  const timeoutMs = options.timeoutMs ?? 3000;

  function isAvailable() {
    return typeof webOSGlobal?.service?.request === 'function';
  }

  /**
   * Promise-based one-shot Luna request with timeout.
   * Rejects with an Error carrying `.code`:
   *   'UNAVAILABLE' — webOSTV.js / webOS.service.request not present
   *   'TIMEOUT'     — no response within timeoutMs
   *   'LUNA_ERROR'  — service reported failure (raw response on .cause)
   */
  function request(service, method, parameters = {}, requestOptions = {}) {
    if (!isAvailable()) {
      return Promise.reject(
        makeError(
          'UNAVAILABLE',
          'webOS.service.request is not available (webOSTV.js not loaded or not running on webOS)',
        ),
      );
    }
    const limit = requestOptions.timeoutMs ?? timeoutMs;
    return new Promise((resolve, reject) => {
      let settled = false;
      let handle = null;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          handle?.cancel?.();
        } catch {
          /* best effort only */
        }
        reject(makeError('TIMEOUT', `No response from ${service} (${method}) within ${limit}ms`));
      }, limit);

      const settle = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(value);
      };

      try {
        handle = webOSGlobal.service.request(service, {
          method,
          parameters,
          onSuccess: (resp) => settle(resolve, resp ?? {}),
          onFailure: (resp) =>
            settle(
              reject,
              makeError(
                'LUNA_ERROR',
                resp?.errorText || `Luna call failed: ${service} ${method}`,
                resp,
              ),
            ),
        });
      } catch (err) {
        settle(reject, makeError('LUNA_ERROR', String(err?.message ?? err), err));
      }
    });
  }

  /** Best-effort system properties; resolves {}-subset or rejects like request(). */
  function getSystemInfo(keys = ['modelName', 'firmwareVersion', 'sdkVersion']) {
    return request(SYSTEM_PROPERTY_SERVICE, GET_SYSTEM_INFO_METHOD, { keys });
  }

  /**
   * Platform Back / app-exit hand-off (official Back Button guide:
   * webOS.platformBack() shows the system exit-confirmation popup on
   * webOS TV 6.0+, or launches Home on older versions; ACG: None).
   * Returns true if the webOS library handled it, false in a browser.
   */
  function platformBack() {
    if (typeof webOSGlobal?.platformBack === 'function') {
      webOSGlobal.platformBack();
      return true;
    }
    return false;
  }

  return { isAvailable, request, getSystemInfo, platformBack };
}
