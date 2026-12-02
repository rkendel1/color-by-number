# Slice 0 — Native target audit

> Update: the native app now exists (`native/`) and both bundles build. Gaps found since are in
> [feltkit-gaps.md](feltkit-gaps.md) (G8–G11 are native).

Audited: `create-feltkit@0.5.4` (`tasks` template), `@feltdb/feltkit@0.5.4`, on macOS, Xcode 27.0, Node 26.14.0.
Sources: `node_modules/@feltdb/feltkit/docs/NATIVE.md`, `dist/native/build.js`, and commands run in this repo.

Statuses: **Native**, **Existing bridge**, **Missing**, **Blocked**.

## Architecture finding (the important one)

The FeltKit native target is a **thin host**, not an on-device runtime. `NATIVE.md`: "the backend never runs on the
device"; the app is a client of a FeltKit *instance* over HTTP with a bearer session; `@feltdb/core` is "not used" on
device; there is **no offline write path** (gap N4) and the app shows `offline` when disconnected.

Product-spec rules this conflicts with:

| Spec rule | Reality |
|---|---|
| §3.8 Offline-first; §20 "requires a network connection to color" is a hard blocker | Reads show last data only while the client lives; writes fail offline. |
| §13 "One FeltDB instance" holding projects, palette, regions, progress | FeltDB lives on the server instance. Not on the phone. |
| §20 "Users need an account before they can start" is a hard blocker | A session is required to call any function (dev user in development; accounts in production). |
| §14 durable progress, crash-safe | Only as durable as the last successful mutation reaching the instance. |

## Capability table

| Capability | Pri | Status | Evidence |
|---|---|---|---|
| Native app builds (iOS bundle) | P0 | **Native** | `feltkit build ios` → typecheck 0.7s, Hermes 4.0s, 1.6 MB `.hbc` (run here). |
| Native app builds (Android bundle) | P0 | **Native** | `feltkit build android` → Hermes 1.6 MB (run here). |
| Installable app / real device | P0 | **Blocked here** | Not yet run: `--compile` + Simulator. No JDK, no `ANDROID_HOME` (Android). `pod` fails: Homebrew Ruby `nkf` gem missing (NATIVE.md notes FeltKit scrubs gem env; unverified here). Real-device signing is not done by FeltKit (N7). |
| Native graphics surface (canvas) | P0 | **Missing** | Pins are only `expo, expo-linking, expo-secure-store, expo-status-bar, react, react-native` (`dist/native/build.js:34`). No Skia/canvas. Extra modules are allowed via `native/native.json` `dependencies` (exact versions), so `@shopify/react-native-skia` is the likely route. Unverified. |
| Touch input (tap) | P0 | **Native** | React Native `Pressable`/responder system (used in `native/App.tsx`). |
| Multi-touch (pinch/pan) | P0 | **Missing** | No gesture-handler/reanimated in pins. Adding is possible via `native.json`; needs a device test. |
| Image picker | P0 | **Missing** | Gap N3: "No camera, media or file-picker adapter". `expo-image-picker` addable. |
| Image decoding | P0 | **Missing** | Nothing pinned. Needs Skia or a pure-JS decoder in Hermes. |
| Asset storage (durable images) | P0 | **Missing** | Only `client.uploadFile` to the instance's Files service (server-side). No on-device file storage (`expo-file-system` not pinned). |
| Lifecycle (background/recovery) | P0 | **Existing bridge** | Host reconnects on foreground (`AppState` → `client.wake()`); tested at client level in Node, not Hermes. |
| Export full-res PNG | P0 | **Missing** | Depends on graphics surface + file system. |
| Native share sheet | P0 | **Missing** | RN `Share` exists in core but untested with files; `expo-sharing` not pinned. |
| Photo library save | P1 | **Missing** | `expo-media-library` not pinned. |
| Camera | P1 | **Missing** | Gap N3. |
| Haptics | P2 | **Missing** | `expo-haptics` not pinned. Addable. |
| Safe areas | P0 | **Native** | `SafeAreaView` used in scaffold (RN core, iOS only; Android needs `react-native-safe-area-context` or insets). |
| Memory handling (large images) | P0 | **Missing** | No evidence either way; must be measured on device. |
| Offline persistence of project data | P0 | **Missing** | Gap N4; backend never on device. |

## Test evidence

- `npm test` (scaffold): 8/8 pass on Node 26.14.0.
- `feltkit build ios` / `feltkit build android`: both succeed (bundle only, not installable).
- Not yet exercised: `--compile`, Simulator launch, any real device. Spec exit criterion for Slice 0
  ("launches on a real device and a graphics/touch proof works") is **not met**.

## Environment notes

- `create-feltkit` requires **Node ≥ 26**; the default shell had 24.9. Use `nvm use 26.14.0`.
- Scaffolded with `--template tasks` (frontend + local FeltDB + native host). The task-manager sample code in
  `feltkit/`, `src/`, `native/App.tsx` is placeholder and will be replaced.

## Decision needed before Slice 1

The spec's offline-first / no-account / on-device-durability requirements cannot be met by the FeltKit native target as
shipped. Options:

1. **Local-instance model.** Keep the FeltKit architecture honestly: the app talks to an instance. Fine for a
   self-hosted/dev experiment; violates the spec's hard blockers (network, account). Cheapest.
2. **Close gap N4 on the app side.** Keep project state, assets and the coloring engine on-device (e.g. `expo-file-system`
   + a local store), and treat FeltKit/FeltDB as optional sync. Meets the product, but FeltDB is no longer "the" store,
   so it weakens the "test of FeltKit" goal. Reports this as a target gap.
3. **Web-first.** Build the full coloring experience as a FeltKit web app (canvas + pointer events, which work today)
   and treat native as a later slice once the gaps close. Fastest route to a usable product and a testable engine.

Independent of the choice, the **image-conversion engine (Slice 2)** is pure TypeScript, deterministic and UI-free per
§15, so it can be built and unit-tested now.

## Decision (recorded after the audit)

**Hybrid: web-first UI, local-first coloring engine and storage, FeltKit as the app foundation, FeltDB sync optional
and later, native once the gaps above close.** Where the UI runs and where the data lives are separate decisions:
choosing a web UI does not mean a server round trip between a finger and the canvas. Coloring never needs a session,
a network, or FeltDB. Slice 1A (canvas proof on a fixture page) is built to this, with evidence in `docs/evidence/`.
