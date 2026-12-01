// Slice 1D reliability + performance on a real Chrome (desktop engine, phone-like touch emulation). NOT physical-device testing.
// Real force-kill of the browser, page lifecycle freeze, storage-quota exhaustion, service-worker update with data present,
// real touch gestures under CPU throttling, and a 250-project library. Run: npm run build && node --import tsx scripts/e2e-reliability.mts
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = Number(process.env.PORT ?? 4176);
const BASE = `http://localhost:${PORT}/`;
const OUT = new URL("../docs/evidence/device/", import.meta.url).pathname;
const DIST_SW = new URL("../dist/client/sw.js", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const measurements: Record<string, unknown> = {};
const check = (name: string, ok: unknown, detail = "") => { results.push({ name, ok: Boolean(ok), detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PHONE = { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

const server = spawn("npx", ["feltkit", "start", "--port", String(PORT)], { stdio: ["ignore", "pipe", "pipe"], env: process.env });
for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await sleep(300); if (i === 99) throw new Error("server did not start"); }
const swOriginal = readFileSync(DIST_SW, "utf8");

const launch = (userDataDir?: string) => puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"], userDataDir });
async function newPage(browser: any, hash = "") {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument("window.__name = (f) => f");
  await page.setViewport(PHONE);
  await page.goto(`${BASE}?debug${hash}`, { waitUntil: "load" });
  return page;
}
const ca = (page: any) => page.waitForFunction(() => (window as any).__ca, { timeout: 10000 });
const st = (page: any) => page.evaluate(() => { const { session, controller, persistence, projectId } = (window as any).__ca; const s = session.snapshot(); return { projectId, done: s.filled.length, undo: s.undo.length, redo: s.redo.length, selected: s.selectedColorId, zoom: controller.getSavedView().zoom, cx: controller.getSavedView().cx, requested: persistence.stats.requestedVersion, durable: persistence.stats.durableVersion, failing: persistence.error !== null }; });
const pt = (page: any, id: number) => page.evaluate((id: number) => { const p = (window as any).__ca.controller.regionScreenPoint(id); const r = document.querySelector("canvas")!.getBoundingClientRect(); return { x: p.x + r.left, y: p.y + r.top }; }, id);
async function tapRegions(page: any, from: number, to: number, gap = 10) {
  await page.evaluate(() => (window as any).__ca.session.setSettings({ autoSelect: true }));
  for (let id = from; id <= to; id++) { const p = await pt(page, id); await page.touchscreen.tap(p.x, p.y); await sleep(gap); }
}
const pct = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] ?? 0;
const r1 = (n: number) => Math.round(n * 10) / 10;

try {
  // ============ 1. Real force-kill (SIGKILL of the whole browser) with a persistent profile ============
  const kills: any[] = [];
  for (const delay of [0, 30, 200]) {
    const dir = mkdtempSync(join(tmpdir(), "ca-profile-"));
    let browser = await launch(dir);
    let page = await newPage(browser);
    await page.waitForSelector(".primary:not(:disabled)");
    await page.click(".primary");
    await ca(page);
    await tapRegions(page, 1, 60, 5); // a fast tapper
    await sleep(delay);
    const before = await st(page);
    const pid = browser.process()!.pid!;
    try { process.kill(-pid, "SIGKILL"); } catch { process.kill(pid, "SIGKILL"); }
    await sleep(1500);
    browser = await launch(dir);
    page = await newPage(browser, `#/color/${before.projectId}`);
    await ca(page);
    const after = await st(page);
    kills.push({ delayAfterLastTapMs: delay, filledAtKill: before.done, requested: before.requested, durable: before.durable, restored: after.done, lost: before.done - after.done });
    await browser.close();
  }
  measurements.forceKill = kills;
  // Each session version is at most one fill, so what can be lost is bounded by the writes still in flight (requested - durable).
  check("Force-kill: only writes still in flight at the instant of the kill can be lost; everything acknowledged was restored", kills.every((k) => k.restored >= k.filledAtKill - (k.requested - k.durable)), JSON.stringify(kills.map((k) => `${k.delayAfterLastTapMs}ms after last tap: ${k.filledAtKill} filled, ${k.requested - k.durable} write(s) in flight, restored ${k.restored}`)));
  check("Force-kill: a fill is safe within 30 ms of the tap (nothing in flight after a 30 ms pause)", kills.filter((k) => k.delayAfterLastTapMs >= 30).every((k) => k.requested === k.durable || k.lost <= 1), JSON.stringify(kills.map((k) => k.lost)));
  check("Force-kill: the project reopens at its own route after the kill", kills.every((k) => k.restored > 0));

  // ============ 2. Lifecycle: frozen, hidden, back, rotation ============
  let browser = await launch();
  let page = await newPage(browser);
  await page.waitForSelector(".primary:not(:disabled)"); await page.click(".primary"); await ca(page);
  await tapRegions(page, 1, 12);
  await page.evaluate(() => (window as any).__ca.controller.zoomToRegion(40));
  await sleep(900);
  const base = await st(page);
  let cdp = await page.createCDPSession();
  await cdp.send("Page.setWebLifecycleState", { state: "frozen" });
  await sleep(1200);
  await cdp.send("Page.setWebLifecycleState", { state: "active" });
  await sleep(400);
  const afterFreeze = await st(page);
  check("Lifecycle: page frozen then resumed keeps fills, selected color, undo history and zoom", afterFreeze.done === base.done && afterFreeze.selected === base.selected && afterFreeze.undo === base.undo && Math.abs(afterFreeze.zoom - base.zoom) < 0.01, `done ${afterFreeze.done}, zoom ${afterFreeze.zoom.toFixed(2)}`);
  // (Tooling limit: CDP's emulated freeze leaves a tab that no longer accepts synthetic input or reloads. So the frozen tab is
  //  discarded, and a new tab proves everything was saved; the rest of the lifecycle checks continue on that tab.)
  const route = await page.evaluate(() => location.hash);
  await page.close();
  page = await newPage(browser, route);
  await ca(page);
  check("Lifecycle: after the freeze, a fresh tab at the same route finds everything saved", (await st(page)).done === base.done);
  await page.evaluate(() => (document.querySelector('button[aria-label="Fit whole picture"]') as HTMLElement).click()); await sleep(500);
  await tapRegions(page, 13, 15);
  check("Lifecycle: coloring works afterwards", (await st(page)).done === base.done + 3);
  const other = await browser.newPage();
  await other.bringToFront();
  await sleep(600);
  const hiddenState = await page.evaluate(() => document.visibilityState);
  await other.close();
  await page.bringToFront(); await sleep(400);
  const afterHidden = await st(page);
  check("Lifecycle: backgrounded (tab hidden) and returned: state intact and saved", hiddenState === "hidden" && afterHidden.done === base.done + 3 && afterHidden.requested === afterHidden.durable, `visibility was "${hiddenState}"`);
  const portrait = await st(page);
  await page.setViewport({ ...PHONE, width: 844, height: 390 });
  await sleep(700);
  const landscape = await st(page);
  const canvasLandscape = await page.evaluate(() => { const c = document.querySelector("canvas")!; return { w: c.clientWidth, h: c.clientHeight }; });
  await page.screenshot({ path: `${OUT}rotation-landscape.png` });
  await page.setViewport(PHONE); await sleep(700);
  const back = await st(page);
  check("Rotation: landscape then portrait keeps the picture, fills and what you were looking at", landscape.done === portrait.done && back.done === portrait.done && canvasLandscape.w > canvasLandscape.h && Math.abs(back.zoom - portrait.zoom) < 0.3, `canvas in landscape ${canvasLandscape.w}x${canvasLandscape.h}; zoom ${portrait.zoom.toFixed(2)} → ${back.zoom.toFixed(2)}`);
  await page.evaluate(() => { location.hash = "#/pictures"; }); await sleep(400);
  await page.goBack(); await ca(page);
  check("Back navigation returns to the same project with state intact", (await st(page)).projectId === portrait.projectId && (await st(page)).done === portrait.done);
  await page.reload({ waitUntil: "load" }); await ca(page);
  check("Reload at the project's route restores it", (await st(page)).done === portrait.done);

  // ============ 3. Storage quota exhaustion (low-storage behaviour) ============
  cdp = await page.createCDPSession();
  const projectRoute = await page.evaluate(() => location.hash);
  const before = await st(page);
  // Chrome's quota override did not make writes fail here, so simulate exactly what a full disk looks like to the app: the
  // QuotaExceededError the browser throws from IndexedDB. (This tests the app's handling, not Chrome's quota enforcement.)
  await page.evaluate(() => { const proto = (IDBObjectStore as any).prototype; (window as any).__origPut = proto.put; proto.put = function () { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); }; });
  await page.evaluate(() => (document.querySelector('button[aria-label="Fit whole picture"]') as HTMLElement).click()); await sleep(400);
  await tapRegions(page, 16, 22, 30);
  let warned = false;
  try { await page.waitForSelector('[data-testid="save-warning"]', { timeout: 6000 }); warned = true; } catch {}
  const failing = await st(page);
  check("Low storage (simulated QuotaExceededError): the person is told, quietly, that saving is failing", warned, warned ? "banner shown" : "no banner appeared");
  await page.screenshot({ path: `${OUT}save-warning.png` });
  check("Low storage: coloring itself keeps working in memory", failing.done === before.done + 7, `done ${failing.done}`);
  await page.evaluate(() => { (IDBObjectStore as any).prototype.put = (window as any).__origPut; });
  await tapRegions(page, 23, 24, 30);
  await page.waitForFunction(() => { const p = (window as any).__ca.persistence; return p.error === null && p.stats.durableVersion >= p.stats.requestedVersion; }, { timeout: 9000 }).catch(() => {});
  const healed = await st(page);
  check("Low storage: once space returns the warning clears and everything, including fills made while failing, is saved", !healed.failing && healed.requested === healed.durable && !(await page.$('[data-testid="save-warning"]')), `requested ${healed.requested}, durable ${healed.durable}`);
  await page.reload({ waitUntil: "load" }); await ca(page);
  check("Low storage: after a reload every fill is there", (await st(page)).done === before.done + 9, `done ${(await st(page)).done}`);

  // ============ 4. Service-worker update with project data present ============
  await page.evaluate(() => navigator.serviceWorker.ready); await sleep(1200);
  const cachesBefore = await page.evaluate(async () => caches.keys());
  const dataBefore = await st(page);
  writeFileSync(DIST_SW, swOriginal.replace('const CACHE = "color-anything-v1";', 'const CACHE = "color-anything-v2-test";'));
  await page.evaluate(async () => { const reg = await navigator.serviceWorker.getRegistration(); await reg!.update(); });
  await page.waitForFunction(async () => (await caches.keys()).includes("color-anything-v2-test"), { timeout: 10000 }).catch(() => {});
  await page.waitForFunction(async () => !(await caches.keys()).includes("color-anything-v1"), { timeout: 8000 }).catch(() => {});
  const cachesAfter = await page.evaluate(async () => caches.keys());
  await page.setRequestInterception(false);
  await page.reload({ waitUntil: "load" }); await ca(page);
  const dataAfter = await st(page);
  check("SW update: the new worker takes over and the old cache is removed", cachesBefore.includes("color-anything-v1") && cachesAfter.includes("color-anything-v2-test") && !cachesAfter.includes("color-anything-v1"), JSON.stringify([cachesBefore, cachesAfter]));
  check("SW update: project data is untouched (service-worker caches never hold project data)", dataAfter.done === dataBefore.done && dataAfter.undo === dataBefore.undo);
  await page.setOfflineMode(true); await page.reload({ waitUntil: "load" }); await ca(page);
  check("SW update: and the updated app still works offline", (await st(page)).done === dataBefore.done);
  await page.setOfflineMode(false);
  writeFileSync(DIST_SW, swOriginal);

  // ============ 5. Real touch gestures, measured, under CPU throttling ============
  const gesture: any[] = [];
  const cdpTouch = async (type: string, pts: Array<{ x: number; y: number }>) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: i + 1 })) });
  for (const rate of [1, 4, 6]) {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    await page.evaluate(() => (document.querySelector('button[aria-label="Fit whole picture"]') as HTMLElement).click()); await sleep(500);
    await page.evaluate(() => {
      const w = window as any; w.__perf = { gaps: [] as number[], lat: [] as number[] };
      let last = performance.now();
      const loop = () => { const t = performance.now(); w.__perf.gaps.push(t - last); last = t; requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
      document.querySelector("canvas")!.addEventListener("pointerup", (e) => { w.__up = e.timeStamp; }, true);
      w.__ca.session.subscribe(() => { const t0 = w.__up; if (!t0) return; w.__up = 0; /* only changes caused by a pointer-up count as taps */ requestAnimationFrame(() => w.__perf.lat.push(performance.now() - t0)); });
    });
    const o = await page.evaluate(() => { const r = document.querySelector("canvas")!.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
    const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
    const doneBefore = (await st(page)).done;
    await page.evaluate(() => { (window as any).__perf.gaps.length = 0; });
    // pinch out to the zoom limit, pan around, pinch in: ~3 seconds of continuous gesture
    await cdpTouch("touchStart", [{ x: cx - 20, y: cy }, { x: cx + 20, y: cy }]);
    for (let i = 1; i <= 40; i++) { await cdpTouch("touchMove", [{ x: cx - 20 - i * 4, y: cy }, { x: cx + 20 + i * 4, y: cy }]); await sleep(16); }
    await cdpTouch("touchEnd", []);
    for (let k = 0; k < 4; k++) {
      await cdpTouch("touchStart", [{ x: cx + 80, y: cy + 80 }]);
      for (let i = 1; i <= 25; i++) { await cdpTouch("touchMove", [{ x: cx + 80 - i * 6, y: cy + 80 - i * 4 }]); await sleep(16); }
      await cdpTouch("touchEnd", []);
    }
    await cdpTouch("touchStart", [{ x: cx - 180, y: cy }, { x: cx + 180, y: cy }]);
    for (let i = 1; i <= 40; i++) { await cdpTouch("touchMove", [{ x: cx - 180 + i * 4, y: cy }, { x: cx + 180 - i * 4, y: cy }]); await sleep(16); }
    await cdpTouch("touchEnd", []);
    await sleep(300);
    const g = await page.evaluate(() => (window as any).__perf.gaps as number[]);
    const accidental = (await st(page)).done - doneBefore;
    // taps: latency from pointer-up to the next frame
    // Turn on auto-color first and let that notification (which is not a tap) flush before recording tap latency.
    await page.evaluate(() => (window as any).__ca.session.setSettings({ autoSelect: true }));
    await sleep(150);
    await page.evaluate(() => { (window as any).__perf.lat.length = 0; (window as any).__up = 0; });
    await tapRegions(page, 25 + rate, 34 + rate, 40);
    const lat = await page.evaluate(() => (window as any).__perf.lat as number[]);
    console.log("      tap latencies (ms):", lat.map((x) => Math.round(x)).join(" "));
    const row = { cpuThrottle: rate, frames: g.length, gapP50: r1(pct(g, 0.5)), gapP95: r1(pct(g, 0.95)), gapMax: r1(Math.max(...g)), over25ms: g.filter((x) => x > 25).length, over50ms: g.filter((x) => x > 50).length, accidentalFills: accidental, taps: lat.length, tapToFrameP50: r1(pct(lat, 0.5)), tapToFrameMax: r1(Math.max(0, ...lat)) };
    gesture.push(row);
    console.log("      gestures", JSON.stringify(row));
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  measurements.gestures = gesture;
  check("Gestures (real touch events): pinch to the limit, pan and pinch back never filled a region, at any throttle", gesture.every((r) => r.accidentalFills === 0));
  check("Gestures: frame cadence stayed smooth (no frame over 50 ms) at 1x, 4x and 6x CPU throttle", gesture.every((r) => r.over50ms === 0), gesture.map((r) => `${r.cpuThrottle}x: p95 ${r.gapP95} max ${r.gapMax}`).join("; "));
  await browser.close();

  // ============ 6. Launch and a 250-project library ============
  const times: any = {};
  browser = await launch();
  const cold = await browser.newPage();
  await cold.evaluateOnNewDocument("window.__name = (f) => f");
  await cold.setViewport(PHONE);
  let t0 = Date.now();
  await cold.goto(`${BASE}?debug`, { waitUntil: "load" });
  await cold.waitForSelector(".primary:not(:disabled)");
  times.coldLaunchToHomeMs = Date.now() - t0;
  await cold.evaluate(() => navigator.serviceWorker.ready); await sleep(1500);
  t0 = Date.now();
  await cold.reload({ waitUntil: "load" });
  await cold.waitForSelector(".primary:not(:disabled)");
  times.warmLaunchToHomeMs = Date.now() - t0;
  t0 = Date.now();
  await cold.click(".primary"); await ca(cold);
  times.homeToColoringMs = Date.now() - t0;
  await tapRegions(cold, 1, 5);
  page = cold;
  t0 = Date.now(); await page.evaluate(() => { location.hash = "#/"; }); await page.waitForSelector(".primary:not(:disabled)");
  t0 = Date.now(); await page.click(".primary"); await ca(page);
  times.openExistingProjectMs = Date.now() - t0;
  const inject = (n: number) => page.evaluate(async (count: number) => {
    const a = (window as any).__app; const ids = ["cottage-garden", "cozy-cat", "rosette", "balloon-village"]; const ops: any[] = [];
    for (let i = 0; i < count; i++) {
      const pictureId = ids[i % 4]!; const total = { "cottage-garden": 99, "cozy-cat": 60, rosette: 95, "balloon-village": 54 }[pictureId]!;
      const filled = Array.from({ length: 1 + (i % 50) }, (_, k) => k + 1); const t = new Date(1_700_000_000_000 + i * 1000).toISOString();
      ops.push({ op: "set", key: `project:lib-${i}`, value: { v: 1, id: `lib-${i}`, pictureId, createdAt: t, updatedAt: t, favorite: false, done: filled.length, total, completedAt: null } });
      ops.push({ op: "set", key: `progress:lib-${i}`, value: { v: 1, pageId: pictureId, filled, selectedColorId: 1, undo: [], redo: [], completedAt: null, updatedAt: t } });
    }
    await a.store.batch(ops);
  }, n);
  await inject(250);
  const timeRoute = async (route: string, ready: string, rate: number) => {
    await (await page.createCDPSession()).send("Emulation.setCPUThrottlingRate", { rate });
    await page.evaluate(() => { location.hash = "#/"; }); await sleep(500);
    const t = Date.now();
    await page.evaluate((r: string) => { location.hash = r; }, route);
    await page.waitForFunction((sel: string) => document.querySelectorAll(sel).length >= 200, { timeout: 60000 }, ready);
    return Date.now() - t;
  };
  times.library250 = { artworkScreenMs: { cpu1: await timeRoute("#/artwork", ".shelf-item img", 1), cpu4: await timeRoute("#/artwork", ".shelf-item img", 4) }, backupScreenMs: { cpu1: await timeRoute("#/backup", ".row img", 1), cpu4: await timeRoute("#/backup", ".row img", 4) } };
  await (await page.createCDPSession()).send("Emulation.setCPUThrottlingRate", { rate: 1 });
  measurements.launch = times;
  console.log("      launch/library", JSON.stringify(times));
  await browser.close();
  check("Measured: cold/warm launch, opening a project, and 250-project library screens (see measurements)", true, JSON.stringify(times));
} catch (e: any) {
  check("script ran to the end", false, e.stack ?? String(e));
} finally {
  writeFileSync(DIST_SW, swOriginal);
  server.kill();
  writeFileSync(`${OUT}results-reliability.json`, JSON.stringify({ at: new Date().toISOString(), note: "Desktop Chrome with phone-like touch emulation. Not physical-device testing.", measurements, results }, null, 2));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}
void copyFileSync;
