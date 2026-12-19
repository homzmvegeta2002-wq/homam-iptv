# Architecture — HOMAM IPTV for LG webOS TV

Status: **Phase 11 implemented** (PC readiness completion — Settings
screen, dashboard overflow fix, track-menu aria state; fake-media
tested only, no streaming verified on any device/panel). See
`PHASE2.md`–`PHASE11.md`.
Target: **LG webOS 23 (2023 models) only for V1.** Stack: vanilla
JavaScript / HTML5 / CSS3, native webOS APIs, no React or heavy
frameworks, no bundler, no runtime dependencies.

## Approved amendments (Phase 1 brief)

1. webOS 23 / 2023 models only for V1.
2. Native HTML5 `<video>` playback; test `.m3u8` first. No HLS.js/Shaka
   unless real-device testing proves they are necessary.
3. Verify every Luna Service API + permission against official LG
   documentation before relying on it (see `VERIFICATION.md` for what is
   verified, from where, and what is still pending).
4. Git repository in this folder; GitHub-ready layout + Actions `.ipk` build.
5. `.gitignore` blocks credentials, secrets, private config, generated
   files.
6. Xtream credentials are never committed and never exist in this repo.
7. Modular architecture + performance requirements preserved.
8. **No streaming compatibility is claimed until verified on the actual
   LG TV.**

## Layers

```
PRESENTATION   Views + components (login*, home, catalog, details,
               player, EPG guide; virtual grid/list, on-screen keyboard)
APPLICATION    Router (view stack) · tiny store · app lifecycle
NAVIGATION     Spatial engine (pure scoring) + DOM focus adapter,
               dual D-pad / Magic Remote pointer, last-input-wins
DATA           Xtream client · normalizers · EPG service/parser ·
               IndexedDB cache with TTL            (* Phase 2+)
PLATFORM       Platform detection · Luna wrapper · keymap ·
               (webOS calls live ONLY in this layer)
PLAYER         Single-owner <video> manager with explicit
               stop()/destroy() cleanup            (* Phase 4)
```

Phase 1 implements: app shell, router, store, platform detection,
Luna wrapper (one best-effort call), keymap, spatial navigation +
Magic Remote handling, on-screen keyboard, diagnostics + keyboard-test
views, design tokens.

Phase 2 adds (see `PHASE2.md`): Xtream client with typed errors and
timeouts, pure validators/normalizers, credential store (localStorage,
documented limitations), session orchestration with remember-me /
restore / logout policy, and boot → login → dashboard flow. It never
logs credential-bearing URLs.

Phase 3 adds (see `PHASE3.md`): content repository (per-type cache,
dedupe, stale-response protection, invalidation on connect/logout),
list/series-info endpoints + normalizers (playback fields dropped),
pure search/filter and browse-navigation/grid cores, a windowed
virtual grid + category sidebar, browse screens for Live/Movies/
Series with search, and channel/movie/series detail screens.
Remember-Me now defaults **OFF**. Still **no playback and no stream
URLs anywhere** (Phase 4).

## Performance rules (carry into every phase)

- Windowed rendering for catalogs: only viewport + buffer DOM nodes,
  recycled as focus moves (Phase 3).
- One persistent `<video>` element owned by PlayerManager; every view
  and player session cleans up listeners (`AbortController`), timers,
  and media resources on unmount (Phase 4).
- Catalog/EPG data lives in IndexedDB, never fully in RAM/DOM (Phase 2+).
- No backdrop-blur/heavy shadows; transform/opacity motion only.
- Budgets to verify on-device: catalog DOM < 60 nodes, focus frame
  < 16ms, cold start to interactive < 2s, `.ipk` < ~2MB.

## Phase gates

| Phase | Scope | Gate (must pass before next phase) |
|---|---|---|
| 1 | This foundation | Unit tests green; `.ipk` installs + launches on the real 2023 TV; diagnostics/keyboard/Back/Magic Remote behave; device report reviewed |
| 2 | Xtream login, credential storage, categories, cache | Login against a real panel entered on the TV |
| 3 | Virtualized Live/Movies/Series + details | Smooth focus scroll over thousands of items |
| 4 | PlayerManager, overlay, short EPG, cleanup; **`.m3u8` playback test** | Real playback verified on-device; heap returns to baseline after exit |
| 5 | EPG guide | Guide load time + memory on full channel set |
| 6 | Design polish, packaging, QA | Release `.ipk` signed off |

**Phase 2 requires explicit review/approval of the Phase 1 on-device
report.**
