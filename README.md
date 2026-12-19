# HOMAM IPTV — LG webOS TV (2023 / webOS 23)

**Project identity:** App name `HOMAM IPTV` · Package ID `com.homam.iptv` ·
Version `1.0.0` · Repository `homam-iptv`.

A commercial IPTV application built with **vanilla JavaScript, HTML5,
CSS3 and native webOS APIs** — no React, no heavy frameworks, no
bundler, no runtime dependencies.

> **Current status: Phase 11 implemented (PC readiness completion —
> Settings screen, dashboard overflow fix; fake-media tested) —
> on-device verification pending.**
> Implemented: Phases 1–2 (foundation, navigation, Xtream login,
> account dashboard) **plus** Live TV / Movies / Series browsing with
> category sidebars, windowed virtualized lists, local search,
> channel/movie/series detail screens, a caching content repository,
> and (Phase 4) a modular playback engine (controller/state/adapters/
> source resolver) verified only against a fake media adapter;
> (Phase 5) Live TV player integration, (Phase 6) Movies/VOD playback,
> (Phase 7) series episode playback, (Phase 8) player completeness
> (capability-gated seek/time, seek bar, stall watchdog, key-repeat
> guard, overlay auto-hide), (Phase 10A) EPG engine + TV Guide,
> (Phase 10B) audio/subtitle capability menus, resume playback +
> Continue Watching, next-episode preparation, and (Phase 11) PC
> readiness completion including the Settings screen — all fake-media
> tested. Remember-Me defaults to **OFF**. See
> [docs/PHASE2.md](docs/PHASE2.md) through [docs/PHASE11.md](docs/PHASE11.md).
>
> **Not implemented yet:** recording/catch-up, cloud sync. **Next
> phase starts only after the Phase 11 report is reviewed and
> approved (device spike evidence still required for all playback).**
>
> **No streaming compatibility is claimed anywhere in this repo.**
> Playback (including `.m3u8`) is unverified until it is tested on the
> physical TV in the Phase 5 spike. See
> [docs/VERIFICATION.md](docs/VERIFICATION.md) and
> [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Project layout

```
appinfo.json        webOS manifest (id / main / icons) — see VERIFICATION.md
index.html          entry point (loads LG webOSTV.js, then the app)
icon.png            80x80 launcher icon (SDK placeholder — replace before release)
largeIcon.png       130x130 launcher icon (SDK placeholder — replace before release)
src/
  main.js           bootstrap: detect platform -> Luna + Xtream session -> start app
  app/              app shell · view-stack router · tiny store
  platform/         platform detection · Luna wrapper · LG keymap · storage adapter ·
                    video capability probe · webOSTVjs-1.2.13/ (LG lib, Apache-2.0)
  navigation/       spatial scoring (pure) + focus manager (DOM, D-pad + pointer)
  data/             Xtream client · validators/normalizers (pure) · credential store ·
                    session orchestration (Phase 2)
  playback/         engine: controller/state/adapters/source contract/resolver ·
                    live service (Phase 4–5; no player UI beyond the live view)
  ui/views/         boot · login · dashboard (Phase 2) · home · platform diagnostics ·
                    keyboard test (Phase 1, preserved)
  ui/components/    on-screen keyboard (pure core + DOM component)
  design/           tokens.css · base.css (1920x1080 TV canvas, overscan-safe)
tests/              node:test unit tests for pure logic (no streaming data, no real credentials)
scripts/            check · package · desktop preview server
docs/               ARCHITECTURE.md · VERIFICATION.md · PHASE2.md
.github/workflows/  ipk-build.yml (tests + ares-package + .ipk artifact)
```

## Security policy (hard rules)

- **Never commit Xtream credentials, tokens, server URLs with secrets,
  or private configuration.** There is intentionally no config file
  containing credentials anywhere in this repo, and `.gitignore`
  blocks `.env*`, `*.pem/key/p12`, `credentials.json`, `secrets/`,
  local config files, and build artifacts (see the top of
  `.gitignore`).
- Credentials are entered on the TV at runtime and stored only on the
  device (localStorage, one namespaced key) — never in Git, never in
  logs, never in error messages. **Limitation, stated plainly:**
  localStorage is unencrypted and readable by any script with inspector
  access to the app; Xtream itself sends the password in the URL query
  (often over HTTP). The app mitigates what it can (no URL/password
  logging — unit-tested, password stripped from account objects,
  remember-me toggle, logout clears storage) and documents the rest in
  [docs/PHASE2.md](docs/PHASE2.md). Prefer HTTPS panels where offered.
- The GitHub Actions workflow needs **no secrets** and must stay that
  way: it only builds/tests/packages. It never touches a TV.

## Prerequisites (development machine)

- Node.js ≥ 20 (developed against Node 26; any modern LTS works —
  tests use the built-in `node:test` runner, zero npm dependencies).
- webOS CLI (ares tools), pinned to the verified version:

  ```bash
  npm install -g @webos-tools/cli@3.2.6
  ares-package --version   # expect 3.2.6
  ```

## 1. Run the unit tests and syntax check

```bash
npm test          # node --test tests/  (pure logic: keys, spatial nav, keyboard core,
                  #   platform parsing, Luna wrapper, store/router, probe, Xtream
                  #   validation/normalizers/client/session + credential store)
npm run check     # node --check over all first-party JS
```

Expected: all tests pass. These tests prove the pure logic only —
device behaviour is proven in §3 on the TV.

## 2. Preview in a desktop browser (optional, no TV)

```bash
npm run serve     # zero-dependency static server
# open http://localhost:8000
```

Arrow keys / mouse stand in for D-pad / Magic Remote. The diagnostics
view will report `browser-fallback` and Luna *unavailable* — correct
off-TV behaviour, not a bug. This preview proves nothing about the TV.

## 3. Install and test on the LG TV (exact steps)

### 3.1 One-time TV + PC setup

Per LG's official "App Testing with Developer Mode App" guide
(https://webostv.developer.lge.com/develop/getting-started/developer-mode-app):

1. Create an **LG Developer site account** if you don't have one
   (SIGN IN → create account, on the developer site).
2. On the TV: confirm it is connected to a network. Go to the **LG
   Apps** store, search **"Developer Mode"**, and install the app.
3. Run the Developer Mode app, sign in with your LG Developer site
   account, and click the **Dev Mode Status** button to enable
   Developer Mode. The TV will reboot. (Developer Mode runs on a
   limited session — the app shows the remaining time and an **EXTEND**
   button while network-connected. If the session expires, Developer
   Mode disables and dev-installed apps are removed.)
4. On the PC (same network as the TV, webOS CLI installed above),
   register the TV — interactive form per the official guide
   (device name `mylg2023`, your TV's IP — Settings → Network — port
   `9922`, ssh user `prisoner`; **no password is needed**):

   ```bash
   ares-setup-device
   # interactive: select "add", then enter name / IP / port / user / description, set as default
   ares-setup-device --list
   ```

   (`ares-setup-device --add <name> --info "username=prisoner" --info "host=<TV_IP>" --info "port=9922"` is the equivalent one-shot form.)
5. On the TV's Developer Mode app, click the **Key Server** button.
   Then on the PC fetch the key file, entering the 6-character
   passphrase shown at the bottom-left of the Developer Mode app
   screen (case-sensitive):

   ```bash
   ares-novacom --device mylg2023 --getkey
   ```
6. Verify the connection — this prints the TV's real `modelName`,
   `sdkVersion`, and `firmwareVersion`, and is the first proof the
   toolchain + Developer Mode + network are all correct:

   ```bash
   ares-device --system-info --device mylg2023
   ```

### 3.2 Build the `.ipk`

```bash
npm test
npm run check
ares-package --check .
npm run package
# -> dist/com.homam.iptv_1.0.0_all.ipk   (name derived from appinfo.json)
```

`scripts/package.mjs` excludes tests/docs/scripts/CI/VCS from the
package. Optionally inspect what shipped:

```bash
ares-package --info dist/com.homam.iptv_1.0.0_all.ipk
```

### 3.3 Install, launch, inspect

```bash
# Install (Windows/macOS/Linux — PowerShell use the same relative path)
ares-install dist/com.homam.iptv_1.0.0_all.ipk --device mylg2023

# Launch
ares-launch com.homam.iptv --device mylg2023

# Remote Web Inspector (prints a URL; -o opens it in your browser)
ares-inspect com.homam.iptv --device mylg2023

# Close / remove
ares-launch --close com.homam.iptv --device mylg2023
ares-install --remove com.homam.iptv --device mylg2023
```

Quick alternative without installing (hosted app served from this PC):

```bash
ares-launch --hosted . --device mylg2023
```

### 3.4 Phase 1 acceptance checklist (on the real TV)

Work through this on the physical 2023 TV and report the results —
this report is the Phase 1 gate:

- [ ] App installs and launches from the launcher / `ares-launch`.
- [ ] **Platform Diagnostics** shows the real `modelName` and
      `platformVersion` (record them), viewport/screen sizes, Chrome
      major (from UA).
- [ ] The **Luna getSystemInfo** row shows either real values
      (record them) or the exact failure (record code + message —
      failures here inform the Phase 2 permission decision; a failure
      is information, not necessarily a Phase 1 defect).
- [ ] **Video capability probe** row recorded as-is. Remember: probe
      answers are *not* playback proof.
- [ ] D-pad: focus moves between the two home tiles and through every
      keyboard key predictably (no focus loss, no stuck keys).
- [ ] Magic Remote: hover focuses tiles/keys, click activates; after
      pointer use, an arrow key resumes D-pad movement from the
      pointer-focused element.
- [ ] **Keyboard Test**: type letters/digits/punctuation, test Shift
      (one-shot uppercase), `?123` symbols layout, Space, Del, Clear,
      Done (status line updates). Nothing is saved or sent anywhere.
- [ ] Back (remote, 461): keyboard/diagnostics → home; back again at
      home hands off to the platform (`webOS.platformBack()`), which on
      webOS TV 6.0+ shows the system exit-confirmation popup. Cancel
      the popup to return to the app — do not confirm exit until the
      rest of the checklist is done.
- [ ] In `ares-inspect` console (optional): `window.HOMAMIPTV.platform`
      matches the diagnostics screen.

### 3.5 Phase 2 acceptance checklist (on the real TV, with your own panel)

Use **your own Xtream server/username/password entered only on the TV
or your desktop browser** — never put real credentials in this repo,
in chat, or in screenshots. The app now boots to Login (or straight to
the Dashboard when a remembered sign-in exists).

- [ ] Fresh start (no remembered entry) lands on the **Login** screen.
      Tab/arrow through Server URL → Username → Password; selecting a
      field loads it into the keyboard; password shows as `••••`.
      Verify keyboard entry of a URL (needs `?123` symbols for `.`/`:`),
      Done jumps focus to **Connect**.
- [ ] **Wrong password** (deliberately): clear rejection message, app
      stays on Login, and after force-closing/relaunching the app it
      does **not** auto-login (nothing was saved on failure).
- [ ] **Unreachable server** (e.g. wrong port): network/timeout error
      message, stays on Login.
- [ ] **Correct credentials** (your real panel, entered on the TV):
      lands on **Dashboard**. Record: username shown, account type,
      expiry date, active/max connections, server host, and the three
      category counts + name previews — and sanity-check them against
      your panel. Record the "Remembered sign-in storage" row
      (persisted vs session-only).
- [ ] **Remember defaults to OFF:** the toggle reads Off before you
      touch it. Sign in with it Off, close and relaunch: lands on
      Login (nothing persisted).
- [ ] Turn **Remember = On**, sign in, relaunch: boots straight to
      Dashboard without typing. This confirms webOS 23 localStorage
      persistence.
- [ ] **Refresh** on Dashboard re-fetches and updates the counts.
- [ ] **Log out**, relaunch: lands on empty **Login** (storage cleared).
- [ ] Phase 1 regression: Platform Diagnostics and Keyboard Test still
      reachable from the Dashboard and behave as in §3.4; Back from
      Dashboard/Login root shows the platform exit popup.
- [ ] (Optional, `ares-inspect` console) `window.HOMAMIPTV` exists and
      has **no** credential/session property attached.

Report the outcome of each item (never including credentials, server
passwords, or full credential-bearing URLs). Known limitations and
what the mock-based tests do/don't prove are in `docs/PHASE2.md` and
`docs/VERIFICATION.md`.

### 3.6 Phase 3 acceptance checklist (on the real TV, browsing only)

With your own panel signed in (no playback exists yet — selecting
anything must never start a stream):

- [ ] Dashboard **Live TV / Movies / Series** buttons open the three
      browse screens. Record category counts and item counts
      (`filtered of total`) vs. your panel for one section each.
- [ ] D-pad: ↑ from content reaches Search/Refresh; ← from the first
      column reaches the category sidebar; sidebar ↑/↓ previews
      categories live; OK on a category moves into the content;
      focus is always visible, including after scrolling fast through
      a long list (windowed rendering — record any blank/stale cells,
      broken images should show initials fallbacks, not broken icons).
- [ ] Magic Remote: hover moves the same focus indexes; click on a
      category/cell behaves like OK; an arrow key resumes D-pad from
      the hovered item.
- [ ] **Search** (each section once): type a partial name — results
      filter without any reload/spinner per keystroke; gibberish shows
      an empty-results message; Clear/Done/Back behaviors work; focus
      returns to the grid afterwards.
- [ ] **Live TV**: channel rows show logos where the panel provides
      valid ones, sane fallbacks otherwise. OK on a channel opens its
      detail (name/category/EPG id) with the Phase 4 note — no playback.
- [ ] **Movies**: poster grid scrolls smoothly; OK opens detail with
      poster/year/rating/genre where supplied; missing posters show
      initials.
- [ ] **Series**: OK on a series opens detail with seasons; selecting
      seasons swaps episode lists; OK on an episode shows the Phase 4
      note only. Back returns to the series grid **at the same
      category and focused poster** as before.
- [ ] **Refresh** in a browse screen reloads that section; simulate a
      failure if you can (e.g. disconnect network, then Refresh):
      friendly error + retry via Refresh, other sections still work,
      app does not crash or exit.
- [ ] **Log out** from Dashboard, then open Live TV via a fresh
      sign-in with a *different* account if available: no stale
      categories/items from the previous account appear.
- [ ] Phase 1/2 regression (§3.4/§3.5 essentials): diagnostics,
      keyboard test, login errors, Remember=Off default, Back-at-root
      exit popup.

Report per item (counts and behaviour notes only, never credentials
or full credential-bearing URLs). Limitations: `docs/PHASE3.md`.

**Stop there. Do not start Phase 4 until this report is reviewed.**

## 4. Git / GitHub

This folder is a Git repository on branch `main`. One-time local
identity (needed once to create commits — not set by the tooling that
scaffolded Phase 1):

```bash
git config user.name "<Your Name>"
git config user.email "<you@example.com>"
git add -A
git commit -m "Phase 1: webOS 23 foundation, navigation, keyboard, tests"
```

To publish (create an empty repo on GitHub first, then):

```bash
git remote add origin https://github.com/<OWNER>/homam-iptv.git
git push -u origin main
```

`.github/workflows/ipk-build.yml` then runs on every push/PR: unit
tests → `ares-package --check` → `.ipk` build → downloadable artifact
(named `homam-iptv-ipk`). The workflow uses no secrets and never contacts
a TV.

## Project identity

Approved identity, used consistently in `appinfo.json`, packaging,
install/launch commands, and CI:

- App name: `HOMAM IPTV` (`title` in `appinfo.json`)
- Package ID: `com.homam.iptv` (`id` in `appinfo.json`)
- Version: `1.0.0` (`version` in `appinfo.json` and `package.json`)
- Repository: `homam-iptv`

The built package is therefore
`dist/com.homam.iptv_1.0.0_all.ipk`.
