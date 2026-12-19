// Phase 1 platform diagnostics view.
//
// Shows ONLY values measured on the running device at runtime:
// detected platform (PalmSystem.deviceInfo + UA + viewport), a
// best-effort Luna getSystemInfo result, and a canPlayType capability
// probe. Every value is rendered with textContent (device-supplied
// strings are never injected as HTML). Anything undeterminable reads
// "unknown" / shows the raw failure — this view must never paper over
// a failed Luna call, because Phase 2 decisions depend on seeing it.

import { probeVideoCapabilities } from '../../platform/video-capability.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function row(label, value) {
  const li = el('li', 'diag-row');
  li.append(el('span', 'diag-row__label', label), el('span', 'diag-row__value', String(value ?? 'unknown')));
  return li;
}

export function createPlatformView(ctx) {
  const root = el('section', 'view view--platform');
  const list = el('ul', 'diag-list');
  root.append(el('h1', 'view__heading', 'Platform Diagnostics'), list);
  root.append(
    el(
      'p',
      'view__warning',
      'Capability probe ≠ playback proof. No streaming format is claimed compatible until an actual on-device playback test (Phase 4).',
    ),
  );

  let abort = null;

  async function loadLunaRow() {
    const service = ctx.webosService;
    if (!service?.isAvailable()) {
      return row(
        'Luna getSystemInfo',
        'unavailable — webOS.service.request not present (expected in a desktop browser)',
      );
    }
    try {
      const info = await service.getSystemInfo(['modelName', 'firmwareVersion', 'sdkVersion']);
      const parts = [
        info.modelName ? `modelName=${info.modelName}` : null,
        info.firmwareVersion ? `firmwareVersion=${info.firmwareVersion}` : null,
        info.sdkVersion ? `sdkVersion=${info.sdkVersion}` : null,
      ].filter(Boolean);
      return row('Luna getSystemInfo', parts.length > 0 ? parts.join(' · ') : JSON.stringify(info));
    } catch (err) {
      return row('Luna getSystemInfo', `FAILED (${err.code ?? 'error'}): ${err.message}`);
    }
  }

  return {
    el: root,
    mount() {
      abort = new AbortController();
      const p = ctx.platform;
      const video = document.createElement('video');
      const caps = probeVideoCapabilities((mime) => video.canPlayType(mime));
      const capSummary = Object.entries(caps)
        .map(([format, r]) => `${format}: ${r.supported ? 'probe=maybe/probably' : 'probe=empty'}`)
        .join('  ·  ');

      list.replaceChildren(
        row('Kind', p.kind),
        row('Model (PalmSystem.deviceInfo)', p.modelName),
        row('Platform version (PalmSystem.deviceInfo)', p.platformVersion),
        row(
          'Platform major.minor.dot',
          `${p.palmDeviceInfo.platformVersionMajor ?? '?'} . ${p.palmDeviceInfo.platformVersionMinor ?? '?'} . ${p.palmDeviceInfo.platformVersionDot ?? '?'}`,
        ),
        row('Viewport', `${p.viewport.width ?? '?'} × ${p.viewport.height ?? '?'} @1xCSSpx (DPR ${p.viewport.devicePixelRatio ?? '?'})`),
        row('Screen (device px, from PalmSystem/screen)', `${p.screen.width ?? '?'} × ${p.screen.height ?? '?'}`),
        row('Chrome major (from UA)', p.chromeMajor ?? 'unknown'),
        row('Video capability probe (NOT playback proof)', capSummary),
      );

      const lunaRowSlot = el('li', 'diag-row');
      lunaRowSlot.append(el('span', 'diag-row__label', 'Luna getSystemInfo'), el('span', 'diag-row__value', 'querying…'));
      list.append(lunaRowSlot);
      loadLunaRow().then((lunaRow) => {
        if (!abort.signal.aborted) lunaRowSlot.replaceWith(lunaRow);
      });

      ctx.focusManager.refresh();
    },
    unmount() {
      abort?.abort();
      abort = null;
      list.replaceChildren();
    },
    onActivate() {},
  };
}
