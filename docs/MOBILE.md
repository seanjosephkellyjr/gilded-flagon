# The Gilded Flagon on phones

Research notes on OpenChamber's mobile support for extensions, with a concrete
checklist for the game panel. Every source cited was accessed **2026-12-22**.

## TL;DR

**Mobile works.** The OpenChamber mobile app and OpenChamber in a phone's
browser load extensions from the server they connect to, including panels —
panels show on the phone once the author marks them phone-ready. The SDK
authoring skill's line "VS Code and the phone load no extensions" is **outdated
for phones** (it remains true for VS Code only). Current official docs say the
opposite for phones, in two places:

> "Extensions run on OpenChamber web, desktop, and the mobile app; the phone
> shows a part of each… VS Code does not load them."
> — https://docs.openchamber.dev/extensions/ (accessed 2026-12-22)

> "The mobile app, and OpenChamber opened in a phone's browser, load the
> extensions installed on the server they connect to. **Settings → Extensions**
> is there too, to add, approve, pause, and remove them."
> — https://docs.openchamber.dev/extensions/#on-the-phone (accessed 2026-12-22)

## How phones connect (what the player does)

Source: https://docs.openchamber.dev/mobile/ (accessed 2026-12-22),
https://openchamber.dev/ (accessed 2026-12-22).

- **Native apps (beta):** iPhone/iPad via TestFlight
  (https://testflight.apple.com/join/5ek6GU1E), Android via the APK on the
  nightly Canary release
  (https://github.com/openchamber/openchamber/releases/tag/canary).
- **Pairing:** on the computer/server running OpenChamber: **Settings →
  Machines → Who can use this computer → Use this computer from a phone or
  another computer → Phone (QR code)**; choose *Anywhere* (Private Relay,
  end-to-end encrypted, no open port) or *Home network only*; scan in the app.
  Single-use QR, per-device revocable tokens; multiple servers can be paired.
- **PWA (no app):** web app installs from the browser — desktop address-bar
  **Install**, iOS Safari **Share → Add to Home Screen**, Android Chrome
  **Install app**. WAN access for the PWA needs a tunnel and a strong UI
  password; the native apps handle remote access via the relay.
- **Phone-side settings:** under **Settings → OpenChamber** — installed name,
  screen orientation, on-screen keyboard behaviour.

## What of an extension runs on the phone

Sources: https://docs.openchamber.dev/extensions/#on-the-phone and
https://docs.openchamber.dev/sdk/#on-the-phone (both accessed 2026-12-22).

Shows on every phone with **no author action**:
- everything OpenChamber draws from the manifest: chat links, tool layouts,
  provider logos, `@` menu rows, sidebar marks, account cards;
- blocks in agent replies;
- the extension's **Work status** section (gets the phone's full width);
- file editors (fill the Files tab);
- slash commands and `"mode": "background"` actions (in the phone's own menus);
- popovers, rendered in the app's bottom sheet.

Show **only with the author opt-in** (`"panel": { "entry": …, "mobile": true }`):
- the **panel becomes a tab in the phone's workspace** (after Work status, Git,
  Files, Terminal, Project knowledge; order/hiding via **Settings → General →
  Workspace panel tabs**), with the badge on it;
- the `+` menu entry, non-background actions, chip taps, `links`-`open` links,
  `openSurface("plugin:<id>")`;
- a full-screen `page` follows `page.mobile: true` (its own entry) or the
  panel's flag when it reuses the panel; listed under **More** in the sessions
  list.

Without the opt-in the panel, `+` entry and panel-opening actions simply do not
appear on the phone, and `openSurface` rejects with `UNSUPPORTED`. Older
OpenChamber versions ignore `mobile` and omit `device` from `ready` — treat a
missing `device` as desktop-with-mouse.

**For the Gilded Flagon:** ship `"panel": { "entry": "panel/index.html",
"mobile": true }`. The tavern is the game: the player must be able to open the
tavern, tap tips and the Golden Flagon from their phone. Marks' taps open the
workspace tab only when `panel.mobile` is set.

**Architecture note (lead's call, flagged here):** the extension's *service*
and state live on the connected OpenChamber **server** (e.g. the home server);
the phone is a thin client over `host.serviceRequest`. Offline earnings accrue
server-side while the phone is away — good for an idle game. The phone can
install/approve extensions itself via its Settings → Extensions.

## Device signal from the host

Source: https://docs.openchamber.dev/sdk/#on-the-phone (accessed 2026-12-22).

`onReady` context carries `ready.device`, re-sent on rotation/keyboard changes:

| Field | Meaning |
|---|---|
| `formFactor` | `phone` \| `tablet` \| `desktop` |
| `pointer` | `coarse` (finger) \| `fine` (mouse) |
| `insets` | `{ top, right, bottom, left }` px safe area (notches); zeros on desktop |
| `keyboard` | px of the frame covered by the on-screen keyboard, `0` when down |

Docs guidance: "Lay an opted-in page out for about **360px** wide and for
touch." The SDK UI kit auto-grows controls under `pointer: coarse` (list rows
and select options ≥44px, buttons and inputs 40px, small buttons/triggers/tabs
36px; inputs keep ≥16px text "because iOS zooms into a smaller focused
field").

## Panel checklist for this game

From OpenChamber docs (cited above) — required:

- [ ] `"panel": { "mobile": true }` in the manifest (panel workspace tab).
- [ ] Layout at **360px** width (docs say plan for ~360px; app screenshots show
      ~390px devices). No horizontal scrolling of the tavern scene; scale the
      320x180 bg canvas with nearest-neighbor integer zoom to fit width.
- [ ] **Touch targets ≥44px** (docs' UI-kit floor for coarse pointers; mission
      rule 44px+). Tap targets for seated patrons and the Golden Flagon should
      be ≥44 CSS px even though the sprites are 16px — hit-boxes bigger than
      sprites.
- [ ] Read `ready.device` in `onReady`; re-layout on every `onReady` (rotation,
      keyboard). Pad content by `device.insets` (safe area) and never place the
      Golden Flagon's flight path under `insets.top` (notch) or below
      `insets.bottom` (home indicator).
- [ ] When `device.keyboard > 0`, keep the coin counter and active modals above
      the keyboard; move input forms (tavern name) so they are not covered.
- [ ] Prefer the SDK UI kit for buttons/fields/tabs so touch sizing and theme
      follow the host; any custom control gets its own 44px target and 16px
      input text.
- [ ] Popovers (staff details, welcome-back modal actions) use the SDK popover
      calls — they become bottom sheets on the phone; remember a tap opens the
      popover and does **not** fire the element's click handler.
- [ ] Rail width on desktop and phone tab width share one fluid layout: single
      column, stack sections vertically, no fixed widths above ~320px.
- [ ] Sandbox rules (https://docs.openchamber.dev/sdk/#accounts-and-network,
      accessed 2026-12-22): no network in the page, all data via
      `host.serviceRequest`; ship all images/fonts inside the package (no CDN);
      `fetch` reaches only package files + approved `origins`.

General iOS Safari / mobile-web engineering pitfalls (standard web-platform
knowledge, not OpenChamber-specific — apply to the panel page):

- [ ] Avoid `100vh` (iOS Safari's viewport grows/shrinks with the URL bar);
      use `100dvh`/`-webkit-fill-available` or fill the host frame (`height:
      100%` on a sized parent — inside OpenChamber the frame is app-sized,
      which mostly sidesteps this).
- [ ] `touch-action: manipulation` on tap targets to kill the double-tap-zoom
      delay; `-webkit-tap-highlight-color: transparent` so taps don't flash
      blue; `-webkit-touch-callout: none` + `user-select: none` on the game
      canvas so long-presses don't summon copy/menu.
- [ ] `overscroll-behavior: contain` on scrollable panels — iOS rubber-banding
      makes dragging in the tavern feel like the whole app bounces.
- [ ] WebAudio: iOS starts audio contexts **suspended**; resume inside a real
      tap handler (coin sounds), never on load.
- [ ] `requestAnimationFrame` is throttled/stopped when the app backgrounds —
      the game's RAF loop must pause on `visibilitychange` (already a tech
      rule) and reconcile state from the service on resume (timestamp
      arithmetic, not frame counting).
- [ ] `image-rendering: pixelated` for the canvas upscale (supported in iOS
      Safari; add `-ms-pixelated`/`crisp-edges` fallbacks).
- [ ] Keep the whole RAF frame cheap: single `drawImage` per sprite from
      preloaded atlases, no per-frame allocations — phones throttle big
      canvases on low power mode.
- [ ] Test at 360px in Chrome device emulation **and** on the real app
      (TestFlight/Canary APK) plus the PWA "Add to Home Screen" mode.

## Verdict

Sean is right, the SDK skill line is stale (phones load extensions; VS Code
does not). The game panel is fully viable on phones: workspace tab with
`panel.mobile: true`, touch metrics from `ready.device`, service + idle
earnings on the home server, Private Relay for away-from-home play.

### Sources (all accessed 2026-12-22)

1. https://docs.openchamber.dev/extensions/ — "Extensions run on OpenChamber
   web, desktop, and the mobile app"; "VS Code does not load them"; "On the
   phone" section (server extensions load on phone; panel opt-in; phone
   workspace tab; full-screen page under More).
2. https://docs.openchamber.dev/mobile/ — native apps (TestFlight iOS beta,
   Android Canary APK), QR pairing, Private Relay, PWA install steps, mobile
   settings.
3. https://docs.openchamber.dev/sdk/ — "On the phone" section:
   `panel.mobile`/`page.mobile` opt-ins, `ready.device` fields, 360px layout
   guidance, UI-kit touch sizes (44/40/36px, 16px input text), bottom-sheet
   popovers, older-version fallback, sandbox/network rules.
4. https://openchamber.dev/ — iOS beta / Android beta / Browser downloads;
   "Remote access: Scan a QR code to connect your phone to your computer.
   Private Relay encrypts the connection end to end without opening a port."
5. https://openchamber.dev/extensions/build/ — the "map of every place an
   extension can add something" (linked from docs pages 1 and 3).
