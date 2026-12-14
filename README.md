# Color Anything

When you're bored, make something. A calm color-by-number: open it, start coloring, stop whenever.
No account, no onboarding, no streaks, no network needed to color.

**Play with a friend:** take turns coloring one picture. Start a game, send the link; your friend opens it in any
browser, picks a name and plays. No app or account for them. See [docs/play-with-a-friend.md](docs/play-with-a-friend.md).

**Order a print** (iOS): turn a finished picture, or the photo it came from, into a print, poster, canvas, framed or
metal print, made and shipped by Prodigi; paid once through Stripe; orders and tracking in the app's Orders tab. Closed
until configured. Status, evidence and setup: [docs/print-fulfillment/](docs/print-fulfillment/README.md).

Built on [FeltKit](https://www.npmjs.com/package/@feltdb/feltkit) (scaffolded with `npm create feltkit@latest`).
Needs **Node 26+** (`nvm use 26`).

```bash
npm install
npm run dev        # app + FeltKit dev server (Studio link is printed)
npm test           # unit tests (engine) + friend-game tests on a real FeltDB
npm run typecheck
npm run e2e:friends            # two browsers playing a friend game against a running instance
npx feltkit build ios          # native bundle (also: android); then npm run typecheck:native
npm run build && npm run e2e   # real-browser checks (coloring, navigation, backup/restore) on the production build; writes docs/evidence/
npm run convert:gallery        # conversion sheets (docs/conversion); also convert:bench, convert:jank
```

iOS Simulator (needs Xcode and CocoaPods; Ruby 4 needs `gem install nkf benchmark logger base64 bigdecimal mutex_m drb csv observer`):
`npx feltkit dev --port 3200`, then `npm run build:ios -- --compile --instance http://localhost:3200`, then `npm run start:ios`
(Metro; it has to run from `.feltkit/native`, not from the project root), then in `.feltkit/native` `xcrun simctl install booted build/ios/Build/Products/Debug-iphonesimulator/ColorAnything.app`
and `xcrun simctl launch booted com.kendelconsulting.coloranything`. The Debug app loads its JavaScript from Metro. It is
unsigned: it runs on the Simulator only; a device or App Store build needs signing (`eas.json` is generated for EAS).

The iOS app talks to the deployed server, https://color-by-number.fly.dev (`"instance"` in `native/native.json`). To use a local one
instead, build with `--instance http://localhost:3200` as above, or start Metro with `EXPO_PUBLIC_FELTKIT_URL=http://<this Mac's address>:3000`
and run `npx feltkit dev --host 0.0.0.0` (on a phone `localhost` is the phone itself). If the server cannot be reached,
"With a friend" says so; coloring on your own works either way.

Open it on a phone: run `npm run build && npx feltkit start`, then visit the machine's address. Coloring works there.
Offline use (the service worker) needs https, or `localhost`.

Signing in (only needed to start a game with a friend) also needs https in production: the session cookie is `Secure`, so
over plain http the browser drops it (Chrome makes an exception for `localhost`). To try it on your own network over
http, start with `ALLOW_HTTP_SIGN_IN=1 npx feltkit start`. The session is then sent unencrypted: local testing only.

## Black and white, shades, and sending a picture

**Black & white** shows every picture in shades of black and grey, numbered from **1 (darkest)** to the lightest. It only changes how pictures look: progress is the same in both.

**One number at a time** (the layers button) shows one shade by itself, or **Build up** shows 1 through that number together, with outlines on or off. It never colors anything.

**Procreate**: the app makes a layered PSD (line art on top, one layer per number, white paper underneath) and a matching `.swatches` palette (`src/export/`, no canvas, so web and iOS share it). Layers survive only when Procreate opens the file as a new artwork (Gallery › Import, or the share sheet); Actions › Add flattens it. Opening it in Procreate itself has not been tried: the Simulator can't run Procreate.

**Share** (web) sends a link or a file. A link to a starter picture carries the picture in the address (`#/p/<picture>/<colored regions>[/bw]`), so it needs no account or server, but the app has to be hosted at an address the other person can reach. **Line art** exports black outlines on white with no numbers.

The iOS app has black and white, the shade views and Procreate export. It does not have picture links or line art export.

**Shades** (on the create screen, web and iOS): **Color** keeps the photo's own colors. **3, 5 or 7** makes a value study in greys, 1 darkest (`src/conversion/values.ts`); smooth shading becomes a few broad shapes instead of many rings. **Line work** is for drawings: the page is the ink (1) and the paper (2), and it is preselected when a picture looks like a drawing. Very tight hatching merges into a solid patch. These have been judged on synthetic pictures and drawings, not yet on real photos or artwork.

**Add your own (iOS app)** makes a coloring page from a photo, a picture taken with the camera, or artwork exported from Procreate as PNG or JPEG. It is the web app's create screen running in a WebView (`src/studio/`), because the shape finder is WebAssembly. `npm run build:studio` turns it into a single page bundled with the app, which is not allowed to use the network; `npm run build:ios` runs that first and sets the permission texts the app shows (`scripts/build-ios.mjs`), so use it rather than `feltkit build ios` directly. Pictures and originals are stored in the app's documents folder. They are not part of friend games, and the iOS app has no backup or "another version" yet. `node --import tsx scripts/e2e-studio.mts` checks the page in Chrome.

## Accounts, the legal links and the icon

- **Delete account** is under "With a friend" (web and iOS) and under About (iOS). It erases the person's games, e-mail address, password and sessions from the server. It needs the app's own build of FeltKit in `vendor/` (docs/feltkit-gaps.md, G14). `npm run e2e:account` checks it.
- **Legal links:** the privacy policy, terms and user privacy pages (stacklive.dev) are in `shared/links.ts`. They show under "Legal" at the bottom of the About screen (iOS), in the welcome and sign-up text, and at the foot of the web app.
- **Welcome screens** (iOS) show on first launch, and again from About.
- **Icon and launch screen** come from `assets/brand/mark.svg`; `npm run brand` redraws every PNG. The app draws the same mark in `native/Logo.tsx`.

## Architecture (Slice 1A)

Web-first UI, local-first data. See [docs/native-target-audit.md](docs/native-target-audit.md) for why: FeltKit's
native target is a thin client of a server instance with no offline writes, which conflicts with this product's rules.

| Layer | Where | Notes |
|---|---|---|
| Coloring engine (pure TS, no DOM) | `src/engine/` | geometry + hit testing, viewport math, gesture recognizer, session rules (fill / wrong / undo / redo / complete), persistence |
| Rendering and input | `src/ui/` | Canvas 2D from region geometry; pointer events → engine. No raster painting |
| App shell | `src/App.tsx`, `src/app/` | Hash routes; Home, New picture, My artwork; see [docs/navigation-and-projects.md](docs/navigation-and-projects.md) |
| Backup & restore | `src/backup/`, `src/app/Backup.tsx` | ZIP backup of projects and user-made pictures, preview + atomic restore, PNG export; format in [docs/backup-format.md](docs/backup-format.md) |
| Device acceptance | `docs/device-acceptance.md`, `scripts/device-lab.mts`, hidden `#/device-check` | Measurements and the real-device protocol; the physical-device results are still to be recorded |
| Pictures and projects | `src/pictures/`, `src/projects/` | Six starter pictures (templates) and per-person projects on them; local only |
| Coloring screen | `src/Workspace.tsx`, `Palette.tsx` | React |
| Storage | IndexedDB (`color-anything` / `kv`) | Progress is written on every change; no network, no session |
| Offline | `public/sw.js`, `manifest.webmanifest` | App shell cached after first load |
| Fixture page | `src/engine/fixtures/cottage.ts` | ~100 regions, built from code, deterministic |
| Image-to-coloring engine (Slice 2) | `src/conversion/` | Standalone and deterministic; not wired into the app yet. See [docs/conversion/](docs/conversion/README.md) |
| Play with a friend | `feltkit/games.ts`, `shared/friendGame.ts`, `src/friends/` | Games and every turn in the starter's FeltDB; the friend joins by a FeltKit guest link. The only part that talks to a server, loaded only when opened |
| Native app (iOS/Android) | `native/` | React Native + Expo via `feltkit build ios\|android`: pictures, coloring (SVG, pinch/pan/tap through the shared engine), friend games, sharing, haptics, turn notifications. Bundles build; not yet run on a device |
| FeltKit gaps | [docs/feltkit-gaps.md](docs/feltkit-gaps.md) | What FeltKit lacks for this (guest redeem API, push, silent notification drop, native typecheck/Metro, host gating) |

For coloring on your own, FeltDB is a future sync/backup target, not the authority for a fill (for a friend game it is the
authority: the server checks every turn). Sync would plug in beside `ProgressPersistence`
without touching the engine.

## Not yet built

Automatic backup reminders; push notifications when the app or tab is closed (FeltKit gap G2); the native app on a real
device (bundles compile, see docs/feltkit-gaps.md); playing a photo picture with a friend (starter pictures only). `?debug` on the URL exposes `window.__ca`
(session + controller) for the e2e script.


See also: [Color your photo, beat the clock, and the finish](docs/photos-and-play.md).
