import { buildBackup } from "../backup/export";
import { commitRestore, planRestore, readBackup } from "../backup/restore";
import { ColoringSession, type SavedProgress } from "../engine/session";
import { IndexedDbStore, ProgressPersistence, loadProgress } from "../engine/store";
import { fitViewport, zoomAt } from "../engine/viewport";
import { PICTURES, loadPage } from "../pictures";
import { PictureCatalog } from "../pictures/catalog";
import { ProjectRepository } from "../projects/repository";
import { drawPage } from "../ui/render";

/** Measurements for real-device acceptance. Pure facts: no pass/fail judgments are made here. */
const pct = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] ?? 0;
const r1 = (n: number) => Math.round(n * 10) / 10;
const stat = (a: number[]) => ({ n: a.length, p50: r1(pct(a, 0.5)), p95: r1(pct(a, 0.95)), max: r1(Math.max(0, ...a)) });
const drop = (name: string) => new Promise<void>((resolve) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });

export async function environment() {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;top:0;left:0;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);visibility:hidden";
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  const safe = { top: cs.paddingTop, right: cs.paddingRight, bottom: cs.paddingBottom, left: cs.paddingLeft };
  probe.remove();
  const est = await navigator.storage?.estimate?.().catch(() => undefined);
  const persisted = await navigator.storage?.persisted?.().catch(() => undefined);
  const reg = await navigator.serviceWorker?.getRegistration?.().catch(() => undefined);
  const nav = navigator as Navigator & { standalone?: boolean; deviceMemory?: number };
  return {
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    screen: { width: screen.width, height: screen.height, availWidth: screen.availWidth, availHeight: screen.availHeight },
    window: { innerWidth: innerWidth, innerHeight: innerHeight },
    devicePixelRatio: devicePixelRatio,
    orientation: screen.orientation?.type ?? null,
    displayMode: matchMedia("(display-mode: standalone)").matches ? "standalone" : "browser-tab",
    iosStandalone: nav.standalone ?? null,
    secureContext: isSecureContext,
    online: navigator.onLine,
    maxTouchPoints: navigator.maxTouchPoints,
    hardwareConcurrency: navigator.hardwareConcurrency,
    deviceMemoryGB: nav.deviceMemory ?? null,
    safeAreaInsets: safe,
    storage: { persisted: persisted ?? null, quotaMB: est?.quota ? Math.round(est.quota / 1e6) : null, usageMB: est?.usage != null ? r1(est.usage / 1e6) : null },
    serviceWorker: { supported: "serviceWorker" in navigator, controlled: !!navigator.serviceWorker?.controller, active: reg?.active?.state ?? null },
    cachesAvailable: typeof caches !== "undefined",
    apis: { share: typeof navigator.share === "function", canShare: typeof navigator.canShare === "function", compressionStream: typeof DecompressionStream !== "undefined", fileSystemAccess: "showOpenFilePicker" in window, offscreenCanvas: typeof OffscreenCanvas !== "undefined" },
  };
}

/** Raw IndexedDB: how long does a committed write take on this device, and does everything read back? */
export async function probeIndexedDb(n = 200) {
  await drop("ca-probe");
  const store = new IndexedDbStore("ca-probe");
  const times: number[] = [];
  const payload = "x".repeat(4000);
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    await store.set(`k${i}`, { i, payload });
    times.push(performance.now() - t);
  }
  let ok = 0;
  for (let i = 0; i < n; i++) if (((await store.get<{ i: number }>(`k${i}`)) ?? { i: -1 }).i === i) ok++;
  await drop("ca-probe");
  return { writes: n, committedMs: stat(times), readBackOk: ok === n };
}

/** The real save path, hammered: rapid fills, then compare requested / durable / restored. */
export async function probePersistence() {
  await drop("ca-probe-persist");
  const store = new IndexedDbStore("ca-probe-persist");
  const page = loadPage("cottage-garden")!;
  const session = new ColoringSession(page, null, { autoSelect: true });
  const persistence = new ProgressPersistence(store, session, { id: "probe" });
  persistence.start();
  const lag: number[] = [];
  const t0 = performance.now();
  for (const r of page.regions.slice(0, 80)) {
    session.tapRegion(r.id);
    await new Promise((res) => setTimeout(res, 8)); // ~ a fast tapper
    lag.push(persistence.stats.requestedVersion - persistence.stats.durableVersion);
  }
  const requested = persistence.stats.requestedVersion;
  const durableAtLastTap = persistence.stats.durableVersion;
  await persistence.flush();
  const settleMs = performance.now() - t0;
  persistence.stop();
  const restored = new ColoringSession(page, (await loadProgress(store, "probe")) as SavedProgress | null);
  await drop("ca-probe-persist");
  return { fills: session.progress().done, requestedVersion: requested, durableWhenLastTapReturned: durableAtLastTap, maxVersionsBehind: Math.max(...lag), writes: persistence.stats.writes, failures: persistence.stats.failures, restoredFills: restored.progress().done, allRestored: restored.progress().done === session.progress().done, totalMs: r1(settleMs) };
}

/** A 250-project library: export it, restore it into an empty database, and time both. */
export async function probeBackup(projects = 250) {
  await Promise.all([drop("ca-probe-lib"), drop("ca-probe-restore")]);
  const a = new IndexedDbStore("ca-probe-lib");
  const b = new IndexedDbStore("ca-probe-restore");
  const repoA = new ProjectRepository(a);
  const repoB = new ProjectRepository(b);
  const catA = new PictureCatalog(a);
  const catB = new PictureCatalog(b);
  const ids = ["cottage-garden", "cozy-cat", "rosette", "balloon-village"];
  const ops = [];
  for (let i = 0; i < projects; i++) {
    const pictureId = ids[i % ids.length]!;
    const page = loadPage(pictureId)!;
    const filled = page.regions.slice(0, 1 + (i % 50)).map((r) => r.id);
    const t = new Date(1_700_000_000_000 + i * 1000).toISOString();
    ops.push({ op: "set" as const, key: `project:lib-${i}`, value: { v: 1, id: `lib-${i}`, pictureId, createdAt: t, updatedAt: t, favorite: false, done: filled.length, total: page.regions.length, completedAt: null } });
    ops.push({ op: "set" as const, key: `progress:lib-${i}`, value: { v: 1, pageId: pictureId, filled, selectedColorId: 1, undo: filled.slice(-20), redo: [], completedAt: null, updatedAt: t } });
  }
  await a.batch(ops);
  const t0 = performance.now();
  const built = await buildBackup({ repo: repoA, store: a, catalog: catA }, Array.from({ length: projects }, (_, i) => `lib-${i}`), "library");
  const exportMs = performance.now() - t0;
  const t1 = performance.now();
  const backup = await readBackup(built.bytes, catB);
  const readMs = performance.now() - t1;
  const plan = await planRestore(backup, { repo: repoB, store: b, catalog: catB });
  const t2 = performance.now();
  const res = await commitRestore(plan, {}, { repo: repoB, store: b, catalog: catB });
  const commitMs = performance.now() - t2;
  const restored = (await repoB.list()).length;
  await Promise.all([drop("ca-probe-lib"), drop("ca-probe-restore")]);
  return { projects, archiveKB: Math.round(built.bytes.length / 1000), exportMs: r1(exportMs), readAndValidateMs: r1(readMs), commitMs: r1(commitMs), restoredProjects: restored, added: res.added.length };
}

/** Drawing cost and frame cadence for the most complex starter picture, at fit and two zoom levels. */
export async function probeRender() {
  const heaviest = PICTURES.map((p) => ({ p, page: loadPage(p.id)! })).sort((x, y) => y.page.regions.reduce((n, r) => n + r.polygon.length, 0) - x.page.regions.reduce((n, r) => n + r.polygon.length, 0))[0]!;
  const page = heaviest.page;
  const canvas = document.createElement("canvas");
  const W = Math.min(innerWidth, 480);
  const H = 480;
  const dpr = Math.min(devicePixelRatio || 1, 3);
  canvas.style.cssText = `position:fixed;left:0;top:0;width:${W}px;height:${H}px;opacity:0.01;pointer-events:none`;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d")!;
  const session = new ColoringSession(page, null, { autoSelect: true });
  for (const r of page.regions.slice(0, Math.floor(page.regions.length / 2))) session.tapRegion(r.id);
  const size = { width: W, height: H };
  const content = { width: page.width, height: page.height };
  const out: Record<string, unknown> = { picture: heaviest.p.id, regions: page.regions.length, vertices: page.regions.reduce((n, r) => n + r.polygon.length, 0), dpr, canvasPx: `${canvas.width}x${canvas.height}` };
  for (const zoom of [1, 4, 12]) {
    let vp = fitViewport(size, content);
    vp = zoomAt(vp, W / 2, H / 2, zoom, size, content);
    const draw: number[] = [];
    const gaps: number[] = [];
    let last = performance.now();
    for (let i = 0; i < 90; i++) {
      await new Promise((res) => requestAnimationFrame(res));
      const now = performance.now();
      gaps.push(now - last);
      last = now;
      vp = { ...vp, tx: vp.tx + Math.sin(i / 8) * 6, ty: vp.ty + Math.cos(i / 8) * 6 }; // a continuous pan
      const t = performance.now();
      drawPage(ctx, { page, session, viewport: vp, size, dpr, now: 1e9, fills: new Map(), pulses: new Map(), ripples: [], reveal: 0 });
      draw.push(performance.now() - t);
    }
    out[`zoom${zoom}x`] = { drawMs: stat(draw), frameGapMs: stat(gaps.slice(2)), framesOver25ms: gaps.slice(2).filter((g) => g > 25).length, framesOver50ms: gaps.slice(2).filter((g) => g > 50).length };
  }
  canvas.remove();
  return out;
}

export async function probeServiceWorker() {
  const reg = await navigator.serviceWorker?.getRegistration?.().catch(() => undefined);
  const names = typeof caches !== "undefined" ? await caches.keys() : [];
  let cached = 0;
  for (const n of names) cached += (await (await caches.open(n)).keys()).length;
  return { registered: !!reg, activeState: reg?.active?.state ?? null, scope: reg?.scope ?? null, controlled: !!navigator.serviceWorker?.controller, cacheNames: names, cachedEntries: cached, appShellCached: typeof caches !== "undefined" ? !!(await caches.match("/")) : false };
}
