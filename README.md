# Color Anything

When you're bored, make something. A calm color-by-number: open it, start coloring, stop whenever.
No account, no onboarding, no streaks, no network needed to color.

Built on [FeltKit](https://www.npmjs.com/package/@feltdb/feltkit) (scaffolded with `npm create feltkit@latest`).
Needs **Node 26+** (`nvm use 26`).

```bash
npm install
npm run dev        # app + FeltKit dev server (Studio link is printed)
npm test           # unit tests (engine) + the scaffold's FeltKit tests
npm run typecheck
npm run build && npm run e2e   # real-browser checks (coloring, navigation, backup/restore) on the production build; writes docs/evidence/
npm run convert:gallery        # conversion sheets (docs/conversion); also convert:bench, convert:jank
```

Open it on a phone: run `npm run build && npx feltkit start`, then visit the machine's address (Add to Home Screen
for a full-screen app). The service worker caches the app after the first visit, so it also works offline.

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
| FeltKit backend | `feltkit/`, `native/` | Still the scaffold's task-manager sample. **Not used by coloring.** Kept for the future sync adapter; will be replaced |

FeltDB is a future sync/backup target, not the authority for a fill. Sync would plug in beside `ProgressPersistence`
without touching the engine.

## Not yet built

Importing a photo through the UI (the conversion engine exists but is not connected), sharing, automatic backup reminders, native build. `?debug` on the URL exposes `window.__ca`
(session + controller) for the e2e script.


See also: [Color your photo, beat the clock, and the finish](docs/photos-and-play.md).
