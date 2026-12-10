# FeltKit gaps found building "Play with a friend" and the native app

Audited against `@feltdb/feltkit@0.5.4` (the version this repo's lockfile installs; npm's latest is 0.5.7 and was not
checked), on Linux, Node 22.23.5. Each gap has the evidence that shows it, what this app does about it today, and what
FeltKit would need. Native gaps already in FeltKit's own register (`docs/NATIVE.md`, N1–N8) are referenced, not repeated.

Severity: **High** = blocks a product requirement; **Medium** = forces a workaround in app code; **Low** = friction.

| # | Gap | Severity | Workaround here |
|---|---|---|---|
| G1 | No client API to redeem a guest link | Medium | Hand-written `fetch` to `/api/auth/guest` |
| G2 | No push channel (web or native) | **High** | Notify only while the page or app is alive |
| G3 | Test harness has no guest caller | Low | `runtime.redeemGuestLink` + `runtime.call` |
| G4 | `createTestApp` cannot issue guest links (no public URL) | Low | Set `runtime.serverUrl` in tests |
| G5 | A guest's `afterCommit` notification is **dropped silently** without `notifications.send` | **High** | Friend role holds `notifications.send` |
| G6 | Guest identity is per visit; 12 h session vs 30-day link; guests cannot be notified | Medium | Seat is tied to the game, not the principal |
| G7 | Guest links / resource bindings are not portable to AppBoundry | Medium | Run on FeltKit's runtime only |
| G8 | Native build typecheck cannot see `native.json` dependencies | Medium | `@ts-ignore` + `npm run typecheck:native` |
| G9 | Generated Metro config cannot resolve `.js`-suffixed TypeScript imports | Medium | Shared engine imports are extensionless |
| G10 | Native host renders nothing until the instance answers | **High** | None possible in app code |
| G11 | App deep links and web→app links are not routed to the app | Low | `expo-linking` used directly; N8 |
| G12 | `feltkit dev` refuses Node < 26 while `test` and `build` run | Low | `startDev` from `@feltdb/feltkit/server` |

## G1. No client method to redeem a guest link

**Evidence.** `GrantsWriter.guestLink` issues `{ token, url: <publicUrl>/?guest=<token> }` and the server redeems it at
`POST /api/auth/guest` (`dist/server/index.js`), but `FeltKitClient` (`dist/client/index.d.ts`) has no `signInAsGuest`
/ `redeemGuestLink`, and `@feltdb/feltkit/react` has no `<JoinAsGuest>` component, unlike invitations (`AcceptInvitation`).
The link also lands on `/` with nothing in FeltKit that reads `?guest=`.

**Here.** `src/friends/connection.ts` posts to the endpoint itself with `X-FeltKit-Session: cookie`, then calls
`client.session()` so the next write carries the CSRF token; `src/friends/invite.ts` reads and clears `?guest=`.
This duplicates protocol details (the header name, the payload, error hints) that belong to the client.

**Needed.** `client.redeemGuestLink(token, displayName)` (cookie and bearer modes, `#accept` the payload, notify session
listeners), `client.handleRedirect()` recognising `?guest=`, and a React `<JoinAsGuest>` like `AcceptInvitation`.

## G2. No push notifications, on the web or natively

**Evidence.** `services.notifications` is an inbox (`NotificationsReader.list`); there is no Web Push (VAPID), APNs or FCM
code in `dist/` (FeltKit's own N2 covers native). A notification is only seen by polling the inbox.

**Here.** The turn is announced by whoever is watching: the web page's live query (`becameYourTurn`) shows a system
notification through the service worker, vibrates and marks the tab title (`src/friends/notify.ts`); the native app
schedules an immediate local notification from its live `games.list` (`native/App.tsx`, `WatchGames`). Both work only
while the page or app is alive. A closed tab, or a phone that has suspended the app, learns on its next open. "Tell the
user it's their turn" is therefore **only partly met**.

**Needed.** A delivery channel on the notifications service: device/browser subscription as a capability (Web Push
subscription objects and APNs/FCM tokens), sending on `notifications.send`, and `expo-notifications` registration in the
generated host.

## G3. The test harness has no guest caller

**Evidence.** `TestApp.as(who)` builds a principal from a dev user or a plain object; it cannot carry
`principal.guest`, so the resource gate's guest path is untestable through it (`dist/testing/index.js`).

**Here.** `tests/games.test.ts` redeems the real link with `t.runtime.redeemGuestLink(token, name)` and calls
`t.runtime.call(name, args, { principal })` with the principal FeltKit resolved.

**Needed.** `t.asGuest(linkUrlOrToken, displayName)` returning a `Caller`.

## G4. `createTestApp` cannot issue guest links

**Evidence.** `ctx.grants.guestLink` builds its URL with `runtime.publicUrl()`, which throws `CONFIGURATION: Set
FELTKIT_PUBLIC_URL…` in a test app: the harness passes `env: {}` and has no option for it.

**Here.** Tests set `t.runtime.serverUrl = "http://localhost:3000"` (what `feltkit dev` does).

**Needed.** `createTestApp({ publicUrl })`, or a test default.

## G5. A guest's notification is dropped silently

**Evidence.** With the friend role at `["games.play"]`, `playTurn` committed and returned success, but the starter's
inbox stayed empty (the test "a friend … the starter is told it's their turn" failed). `ctx.afterCommit.notifications.send`
runs as the caller and the guest lacked `notifications.send`; nothing was thrown, logged to the test, or returned.

**Here.** `feltkit/app.ts` gives the `friend` role `notifications.send`. That is broader than intended: it lets a guest's
code paths send to anyone (still only through the game's own functions, since guests reach nothing else).

**Needed.** (1) A refused after-commit effect must be visible: an error in the mutation's result or at least in the
activity record surfaced to tests. (2) A way for application code to send *as the application* (a system principal for
`afterCommit` effects), so guests need no service permissions.

## G6. Guest identity is per visit

**Evidence.** `redeemGuestLink` mints `guest:<random>` on every redemption; the session lasts at most 12 h
(`GUEST_SESSION_MAX_MS`) while the link may last 30 days. There is no stable id for "the friend", so the friend cannot
be a notification recipient, cannot have history attributed across visits, and must open the link again after 12 h.

**Here.** The friend's seat belongs to the game (any guest of that game is the friend); the link id is recorded on the
game (`friendLinkId`) and each turn keeps the visit's principal (`turns.by`) for provenance. After 12 h the page says
"Open the game link again".

**Needed.** A stable guest identity per link (or per link + device), sessions renewable for the life of the link, and
that identity usable as a notification recipient (with G2, a Web Push subscription).

## G7. Guest links are not portable to AppBoundry

**Evidence.** `feltkit build` warns: `ctx.grants is served by FeltKit's runtime … an AppBoundry host has no interface
for it` and `resource: { guests } … the AppBoundry host has no guest sessions or grants` (also FeltKit's APPBOUNDRY.md, item 6).

**Here.** The app must be run with `feltkit start` / `feltkit deploy` to a FeltKit runtime, not as an AppBoundry artifact.

**Needed.** Host interfaces for guest sessions and resource grants in AppBoundry.

## G8. The native build's typecheck cannot see `native.json` dependencies

**Evidence.** `native/native.json` accepts extra modules (exact versions) and Metro resolves them at bundle time, but the
generated `tsconfig.check.json` maps only `react`, `react-native` and `expo*`
(`dist/native/build.js`, line ~190). `react-native-svg` and `react-native-safe-area-context` failed with
`TS2307: Cannot find module`, which stops the build before bundling.

**Here.** Those two imports carry `@ts-ignore`, and `scripts/typecheck-native.mjs` (`npm run typecheck:native`) runs the
same check with every `native.json` dependency mapped, so nothing is actually unchecked.

**Needed.** Generate a `paths` entry for each `native.json` dependency.

## G9. Metro cannot resolve `.js`-suffixed TypeScript imports

**Evidence.** `feltkit build ios` failed with `Unable to resolve "../engine/fixtures/cottage.js" from
"../../src/pictures/index.ts"`. The `.js` suffix is the TypeScript convention for ESM, which FeltKit's own backend and
generated code use (`feltkit/_generated/api.ts` imports `../app.js`). The generated `metro.config.js` adds no
`.js`→`.ts` resolution.

**Here.** The engine and starter-picture modules that native imports use extensionless relative imports (valid for Vite,
tsx, FeltKit's loader and Metro).

**Needed.** A `resolveRequest` fallback in the generated Metro config that tries `.ts`/`.tsx` for a missing `.js`.

## G10. The native host renders nothing until the instance answers

**Evidence.** The generated `.feltkit/native/host.tsx` shows "Connecting…" and then "Cannot start … Try again" unless
`client.session()` succeeds; only then does it render `native/App.tsx`. This extends N4 (no offline writes): even
features that need no server cannot run.

**Here.** Nothing app code can do. Coloring on your own is fully on-device on the phone (`native/store.ts`), but the app
cannot open without a reachable instance. This contradicts the product's offline-first rule for native.

**Needed.** A host option to render the app while disconnected (pass the connection state down instead of gating), with
FeltKit features reporting `offline`.

## G11. App-defined deep links are not routed to the app

**Evidence.** `NativeAppProps.link` carries only the auth redirects `handleDeepLink` understands. A game link is a web
URL (`https://…/?guest=…`), and without universal/app links (FeltKit's N8) a phone opens it in the browser even when
the app is installed. A guest token also cannot be redeemed in the native client (G1).

**Here.** `native/App.tsx` listens with `expo-linking` itself for `coloranything://game/<id>` and handles notification
taps. Friends play in the browser, which the requirement allows.

**Needed.** N8 plus forwarding unknown links to `App`, and G1 in the native client.

## G12. `feltkit dev` refuses Node < 26; other commands do not

**Evidence.** `feltkit dev` exits with `✗ Node.js version: Node 22.23.5 — Install Node.js 26 or newer`, while
`feltkit test`, `feltkit build`, `feltkit build ios|android` and `startDev()` all ran on Node 22 here (FeltKit's own
NATIVE.md records the same workaround on Node 24).

**Here.** `scripts/e2e-friends.mts` starts the instance with `startDev` from `@feltdb/feltkit/server`.

**Needed.** One consistent engine policy.

## What was verified, and how

* `npm test`: the game rules, guest access limits, a whole game to the end, durability across restart
  (`tests/games.test.ts`), and the session gate (`tests/session.test.ts`).
* `node --import tsx scripts/e2e-friends.mts`: two real browser contexts against a running instance (14 checks; screenshots
  `docs/evidence/friends-*.png`).
* `npx feltkit build ios` and `npx feltkit build android`: typecheck plus Hermes bundles (2.0 MB each); `npm run
  typecheck:native` with every native module resolved.
* `npx feltkit build android --compile --release`: with the Android SDK installed (command-line tools, platform 36,
  build-tools 36) and JDK 21, `expo prebuild` succeeded and Gradle started, then failed resolving plugins because Maven
  Central answered **429 Too Many Requests** to this container. That is this environment's network, not FeltKit or the
  app; **no APK was produced here**. On a normal machine: `ANDROID_HOME=<sdk> npx feltkit build android --compile`.
* **Not verified:** the native app on a device, Simulator or emulator (this machine has no macOS, no KVM); push of any
  kind (G2); a real phone's notification or share sheet; an iPhone/Android browser as the friend.

## G13. `native.json` cannot set Info.plist entries or config plugins

**Evidence.** `feltkit build ios` (0.6.2) rewrites `app.json` each time, and `native.json` accepts only `dependencies`
among the things that shape it. The photo import needs a camera permission text, without which iOS closes the app.

**Here.** `scripts/build-ios.mjs` runs FeltKit's build, adds the plugin options to `app.json` (our camera and photo
texts; no microphone or Face ID entry; the launch screen and app icon), then regenerates and recompiles the native project.

**Needed.** `plugins` and `ios.infoPlist` in `native.json`.

## G14. Accounts cannot be deleted

**Evidence.** `auth.accounts` has sign-up, sign-in, password and e-mail changes, and an operator `setDisabled`; nothing
deletes an account (0.6.2, 0.6.3 and the source at `0278cb1`). App code is refused the account collections, including
through `ctx.unsafe.feltdb`.

**Why it matters.** Apple requires apps that let people create an account to let them delete it (guideline 5.1.1(v)).

**Here.** The app installs its own build of FeltKit, `vendor/feltdb-feltkit-0.6.2-delete.tgz`, made by
`scripts/vendor-feltkit.mjs`: `POST /api/auth/delete`, `client.deleteAccount()` and `useSession().deleteAccount`.
`feltkit/account.ts` erases the person's games first. It is a packaged dependency so that `feltkit deploy` carries it.
Notifications are dismissed, not erased (the Notifications service offers no erase). To move to a newer FeltKit:
`node scripts/vendor-feltkit.mjs <version>`, install the file it names, then run `npm run e2e:account`.

**Needed.** An account deletion method and route (account, address record, sessions), a client call for web and native,
and a hook for the app to delete its own records about that person.
