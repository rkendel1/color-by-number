# Device acceptance and reliability (Slice 1D)

Date: 2026-12-01. **Read this first: no physical iPhone or Android phone was available, so none was tested.** Everything below
is labelled by the environment that actually produced it. Where a scenario needs hardware, it is marked **NOT TESTED** and
a protocol for running it is in [section 7](#7-physical-device-protocol-for-you). Nothing here claims coverage for a device
that was not used.

## 1. Environments actually tested

| Environment | What it is | What it can and cannot tell us |
|---|---|---|
| **A. Chrome 158 (desktop, Apple silicon Mac)**, headless, phone-like viewport 390×844 @3×, touch emulation, CDP touch input | The real Blink engine and the real IndexedDB, service worker and cache implementations | Real force-kill, lifecycle, storage and SW behaviour of *Chrome*. Touch is synthetic. CPU throttling slows JavaScript only, not graphics, and a phone's GPU is not modelled |
| **B. iOS Simulator: iPhone 16 Pro, iOS 18.4, Mobile Safari 18.4** (UA `…iPhone OS 18_4… Version/18.4 Mobile/15E148 Safari/604.1`), screen 402×874 @3× | The real Safari/WebKit engine on iOS, running on this Mac's CPU | WebKit's IndexedDB, canvas, and APIs for real. It cannot inject touch, cannot "Add to Home Screen", has no real storage pressure, and its speed is the Mac's, not a phone's |
| Physical iPhone (Safari tab, Home Screen app), physical Android (Chrome, installed PWA) | — | **NOT TESTED** |

Not run: Playwright WebKit (the iOS Simulator already provides a real WebKit and was a closer match).

## 2. Defects found and fixed

| # | Found by | Defect | Fix | Regression test |
|---|---|---|---|---|
| 1 | Code review while planning the slice; then proven in A | **A failed save was silent.** If IndexedDB refused a write (storage full/blocked) the app recorded the error internally and said nothing: someone could color for an hour with nothing being saved | `ProgressPersistence` now reports status, retries every 3 s with the newest state, and the workspace shows a quiet banner ("Couldn't save your colors on this device… We'll keep trying. Back up now") that clears when saving recovers | unit: failing store → told once, recovers, both fills saved (`tests/persistence.test.ts`); browser: banner appears, coloring continues, all 24 fills present after recovery (`e2e-reliability`) |
| 2 | Writing the above | **Durability was not measurable.** There was no distinction between "write requested" and "transaction completed" | `persistence.stats` now keeps `requestedVersion` (asked), `durableVersion` (IndexedDB transaction completed) and restored state is checked by reloading | unit: gated store shows requested > durable and a reload finds nothing until released |
| 3 | Writing the above | Retry timer would keep a Node process alive | timer is `unref`'d (no effect in browsers) | the existing storage-failure test no longer hangs |
| 4 | Harness | The first device-check report was sent before the last probe was recorded (stale React state) | results accumulate in a ref | the report now contains every section |

| 5 | **Your iPhone** (first real-device report) | **Home stayed blank, then everything appeared at once.** Nothing painted until IndexedDB had been read, the Slice 1A migration had run, and four pictures had been built and drawn, all in one main-thread task. Measured (cold load, Chrome, CPU throttle): title visible at 129 / 485 / **743 ms** at 1× / 4× / 6×, with a **632 ms** blocking task at 6×. A phone adds slower IndexedDB and Wi-Fi to that | Home's shell paints immediately; data loads after the first paint; the migration no longer blocks the app and needs one key listing instead of ~12 transactions; thumbnails draw one at a time through a queue (yielding between each) and only after the data is in, so the Start button is never kept waiting; placeholders hold the layout | `scripts/measure-home.mts`. After: title **27 / 90 / 133 ms**, Start button usable at **80 / 303 / 449 ms** (was 129 / 485 / 743), longest blocking task **283 ms** at 6× (was 632). All suites updated to wait for the progressive UI and green |
| 6 | Your iPhone | The picture title looks **blurred** at the top while the menu is open | **Not reproduced.** In iOS 18.4 Safari (Simulator) the title is crisp, menu open or closed. Needs details from the phone (see section 8) | none yet |

Not defects, but checked because they looked suspicious: the service-worker update removes the old cache (just later than my
first sample), and the "333 ms" tap latencies were a test-instrument artifact (a settings notification measured against a stale
pointer-up), now fixed so only real taps are counted.

## 3. Verified results

### 3.1 Storage durability and interruption (environment A, plus B for the probe)

Distinguishing *write requested* → *IndexedDB transaction completed* → *state restored*.

**Force-kill** (a real `SIGKILL` of the whole Chrome process group during rapid tapping, then relaunching the same profile and
reopening the project; 3 trials):

| Waited after last tap | Filled at kill | Writes in flight | Restored after relaunch |
|---|---|---|---|
| 0 ms | 60 | 1 | **59** |
| 30 ms | 60 | 0 | 60 |
| 200 ms | 60 | 0 | 60 |

So: **everything the browser had acknowledged was restored; the only thing lost was the single write still in flight at that
instant.** After about 30 ms a fill is safe. `SIGKILL` is not power loss, and Chrome is not iOS: this says nothing about an OS
terminating Safari, or a phone losing power.

Other storage behaviour (environment A, simulated at the IndexedDB API): with every `put` throwing `QuotaExceededError`, the banner
appears, coloring continues in memory, and once writes succeed again the banner clears, `requested == durable`, and after a reload all
24 fills are present. **Chrome's own quota override did not make writes fail**, so real quota enforcement was not exercised.

Environment B (iOS Safari engine): 200 sequential 4 KB writes, p50 0 ms / p95 1 ms / max 46 ms to *transaction complete*, all read back;
80 rapid fills (8 ms apart) kept `requested − durable = 0` and all 80 restored.

### 3.2 Lifecycle (environment A)

| Scenario | Result |
|---|---|
| Page frozen (CDP `Page.setWebLifecycleState`) then resumed | Fills, selected color, undo history and zoom unchanged |
| …then a fresh tab at the same route | Everything saved; coloring works |
| Tab hidden by another tab, then returned | `visibilityState` was `hidden`; state intact and `requested == durable` |
| Rotation to landscape and back | Picture, fills and zoom preserved; canvas resized to 844×230 and back |
| Back navigation; reload at the project route | Same project, same state |
| Service-worker update while project data exists | New worker took over, old cache removed, **project data untouched**, app still works offline afterwards |

*Tooling limit:* after CDP's emulated freeze Chrome stops accepting synthetic touch input and reloads, so the frozen tab was discarded and a new
tab was used to prove the data was saved. A real phone suspending a page is not the same event.

### 3.3 Offline and network (A)

Covered by the production suites (all green): offline reload of Home/My artwork/a project, coloring offline, creating a picture offline,
backup restore offline, reload after the service worker is active. Server requests during coloring: none (only the app's own files).
**Not tested: airplane mode on a phone, launching from a Home Screen icon.**

### 3.4 Interaction (A: real CDP touch events; B: not possible)

3 seconds of continuous gesture per run: pinch out to the zoom limit, four pans, pinch back in. Frame gaps measured with `requestAnimationFrame`.

| CPU throttle | Frames | Frame gap p50 / p95 / max | Frames > 25 ms | Accidental fills | Tap → next frame (n, median, max) |
|---|---|---|---|---|---|
| 1× | 401 | 16.7 / 17.5 / 18.1 ms | 0 | 0 | 10, 31.5, 33.2 ms |
| 4× | 784 | 16.6 / 17.6 / 18.6 ms | 0 | 0 | 3, 30.8, 32.9 ms |
| 6× | 1167 | 16.7 / 17.8 / 19.8 ms | 0 | 0 | 2, 34.2, 34.2 ms |

Caveats that matter: headless Chrome's compositor, no real GPU limits; throttling affects JS, not rasterisation; tap latency is event
time → next frame *start* (not photons) and includes CDP delivery; the 4×/6× tap samples are small because some taps landed on already-filled regions.
Drawing cost for the heaviest picture (cottage: 99 regions, 2,210 vertices, 1206×1440 canvas) is 0.1-0.5 ms of main-thread time per frame at
fit, 4× and 12× zoom in both A and B, but that is only command recording: **GPU rasterisation on a real phone is the open question the touch
lab answers.** Smooth pan/pinch at 60 fps on a phone is therefore **not claimed**.

### 3.5 Performance (A, 1× CPU unless stated)

| Measure | Result |
|---|---|
| Cold launch to Home (empty cache) | ~195 ms |
| Warm launch to Home (service worker cache) | ~150 ms |
| Home → coloring (new project) | 58-65 ms |
| Open an existing project | ~52 ms |
| My artwork with 250 projects (250 thumbnails) | 443 ms (1×), 788 ms (4× CPU) |
| Backup screen with 250 projects | 249 ms (1×), 376 ms (4×) |
| 250-project backup: export / read+validate / restore commit | A: 62 / 4 / 31 ms (297 KB). B (iOS Safari engine): 123 / 8 / 48 ms |

No bottleneck was found, so nothing was optimised. These are fast-Mac numbers; real phones will be slower by an unmeasured factor.

### 3.6 Environment B: iOS Safari facts

| Fact | Value |
|---|---|
| Secure context | true (`localhost`) |
| `navigator.share` / `canShare` | available (so the backup "Share…" button would show) |
| `DecompressionStream` | available (compressed archives readable) |
| File System Access API | not available (the plain file input is the path; it is what the app uses) |
| `navigator.storage.persisted()` | `false` (not persistent; expected in a Safari tab) |
| Safe-area insets in a Safari tab | 0 on all sides (the toolbar owns them); **Home Screen app mode not tested** |
| `maxTouchPoints` | 5 |

Screenshot: `docs/evidence/device/ios-sim-device-check.png`. Raw reports: `docs/device-reports/`.

## 4. Assumptions (not verified here)

* **iOS can delete a website's storage, IndexedDB included, after 7 days of not using Safari ("ITP cap")**, with home-screen web apps
  counted on their own days-of-use clock. Sources conflict on details ([WebKit bug 211775](https://bugs.webkit.org/show_bug.cgi?id=211775),
  [237350](https://bugs.webkit.org/show_bug.cgi?id=237350), [Apple forum](https://developer.apple.com/forums/thread/710157)); behaviour must be
  confirmed on a real iPhone. Consequence either way: someone who colors in a Safari tab and doesn't return for a week may lose their work,
  which makes backups matter most on iOS, and installing to the Home Screen the better default.
* **A phone cannot install or run offline from a plain `http://` LAN address.** Service workers, Add to Home Screen and offline need a secure
  context (`https://` or `localhost`). Android Chrome can reach `localhost` through USB port forwarding; an iPhone needs real HTTPS.
* How each phone's browser saves a downloaded ZIP (Safari "Downloads", Chrome's download manager) and shows the share sheet is **unverified**.
* The layout was written for `viewport-fit=cover`, `100dvh`, `env(safe-area-inset-*)`, `touch-action: none` on the canvas and
  `overscroll-behavior`; whether Safari honours each as intended in Home Screen mode is **unverified**.

## 5. Scenario status

| Scenario | Status |
|---|---|
| Tap/pinch/pan/double-tap on a real touchscreen; small regions; palette scroll; safe areas; pull-to-refresh | **NOT TESTED (needs a phone)**; synthetic touch in A shows no accidental fills |
| Home Screen icon launch, installed PWA on iOS / Android | **NOT TESTED** |
| Background, lock/unlock, app switch on a phone | **NOT TESTED**; page freeze/hide emulated in A (pass) |
| Rotation | Emulated in A (pass); **not on a device** |
| Export one project / library, native share sheet, Files app, import from Files | **NOT TESTED on iOS/Android**; archive validity, restore, offline restore, conflicts verified in A (see slice 1C suite) |
| Moving a backup to another device | Verified as moving a file between two browser profiles (A); not between phones |
| Rapid fills, close and reopen immediately; app killed | A: verified (force-kill table). **iOS/Android: NOT TESTED** |
| Low-storage on a device | Simulated API error only (A) |
| Airplane-mode launch from Home Screen | **NOT TESTED** |
| Service-worker update with data present | Verified in A |
| VoiceOver / TalkBack | **NOT TESTED** (labels and roles exist: buttons, dialogs, radio groups, progress bar) |
| Dialog focus and confirmation | The restart dialog focuses the safe button; verified in the navigation suite |
| Large backup crash safety on a phone | **NOT TESTED** (a 250-project/297 KB backup is fine in A and B; the whole archive is held in memory: 1 GB cap) |

## 6. Regression state

`npm test`: 121 unit tests pass. `npm run e2e`: coloring 26/26, navigation 34/34, backup 32/32. `npm run e2e:reliability`: 20/20.
Typecheck clean.

## 7. Physical-device protocol (for you)

**Tools in the repo.** A hidden page, `#/device-check`, with (1) a device label, (2) one-tap automatic probes (environment, safe areas, storage
speed, save durability, a 250-project backup, drawing cost), (3) a **touch lab**: the real canvas with a live frame-gap recorder (pinch, pan, tap
for ~20 s, then read "over 25 ms", "worst gap", taps vs fills), and (4) report Send/Copy/Download. It is not linked from the product.

**Serve it.** `npm run build && npm run device:lab` prints the URLs (this machine's LAN address was `192.168.1.179`). Reports from the page POST
back to `docs/device-reports/`.

* **Plain LAN (`http://192.168.1.179:4180/?debug#/device-check`)**: enough for touch, rendering, IndexedDB, backup export/restore, and the probes.
  Service worker, install and offline will *not* work (not a secure context).
* **Android Chrome with USB**: enable USB debugging, `chrome://inspect` → port forwarding `4180 → localhost:4180`, open `http://localhost:4180`:
  secure context, so install-to-Home-Screen and offline can be tested. (`adb` is not installed on this Mac.)
* **iPhone, secure context**: needs HTTPS the phone trusts. Options: host `dist/client` on any HTTPS static host, or an HTTPS tunnel. I have **not**
  published or exposed anything; tell me if you want me to set one up. Then: Share → Add to Home Screen, and repeat the checks in that mode.

**On each device record**: model, OS, browser and version, Safari tab vs Home Screen, the device-check report, and pass/fail for: tap and tiny regions
at max zoom; pinch/pan together; double-tap; palette scrolling while zoomed; undo/redo; Find; finishing a picture; lock-unlock and app-switch mid-coloring;
airplane mode launch; Export one project → where did the file go → Share → Import it from Files into a fresh Safari profile/another device → offline restore.

**Please judge, because no instrument can:** does coloring feel relaxing or are you fighting the interface? does it feel at home on the phone? would you
open it while waiting somewhere instead of a social feed?

## 8. Open: details needed from the phone

For the blurred title: Safari tab or Home Screen app? Does it happen with the menu closed too, or only while it is open? Does it clear when you scroll or tap? Which iOS version? A second screenshot with the menu closed would settle whether the menu is involved.

## 9. Untested, summarised

Every physical-device scenario; Home Screen/standalone mode; real GPU frame rates; real file saving and sharing on phones; real storage pressure and OS
termination on iOS/Android; the iOS 7-day storage policy; assistive technology; Samsung Internet, Firefox and other browsers; tablets.
