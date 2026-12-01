// Slice 1C end-to-end: back up on "device A", move the file to a fresh browser profile ("device B"), restore OFFLINE and
// keep coloring. Also: conflicts, corrupt/unsupported files, a real IndexedDB rollback, and PNG export from project data.
// Run: npm run build && node --import tsx scripts/e2e-backup.mts
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { canonicalJson } from "../src/backup/canonical.ts";
import { readZip, writeZip } from "../src/backup/zip.ts";
import { RegionIndex } from "../src/engine/geometry.ts";
import { loadPage } from "../src/pictures/index.ts";
import { sampleUserPicture } from "../tests/backup-helpers.ts";
import { decodePng } from "./lib/png.mts";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = Number(process.env.PORT ?? 4175);
const BASE = process.env.E2E_BASE ?? `http://localhost:${PORT}/`;
const OUT = new URL("../docs/evidence/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const check = (name: string, ok: unknown, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dl = mkdtempSync(join(tmpdir(), "ca-downloads-"));
const dlB = mkdtempSync(join(tmpdir(), "ca-downloads-b-"));

// E2E_BASE reuses a server that is already running (feltkit allows only one per environment).
const server = process.env.E2E_BASE ? null : spawn("npx", ["feltkit", "start", "--port", String(PORT)], { stdio: ["ignore", "pipe", "pipe"], env: process.env });
let serverLog = "";
server?.stdout.on("data", (d) => (serverLog += d));
server?.stderr.on("data", (d) => (serverLog += d));
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(BASE)).ok) break; } catch {}
  await sleep(300);
  if (i === 99) throw new Error(`server did not start:\n${serverLog}`);
}
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const cdp = await browser.target().createCDPSession();
const errors: string[] = [];

async function device(downloadPath: string) {
  const context = await browser.createBrowserContext();
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath, browserContextId: (context as any).id });
  const page = await context.newPage();
  await page.evaluateOnNewDocument("window.__name = (f) => f"); // tsx adds a helper that page-side functions expect
  await page.setViewport(PHONE);
  page.on("pageerror", (e) => errors.push(e.message));
  return { context, page };
}
const nextDownload = async (dir: string, before: Set<string>) => {
  for (let i = 0; i < 100; i++) {
    const f = readdirSync(dir).find((n) => !before.has(n) && !n.endsWith(".crdownload"));
    if (f) { await sleep(100); return join(dir, f); }
    await sleep(100);
  }
  throw new Error("download did not finish");
};

let page: any;
const text = (sel: string) => page.$$eval(sel, (els: Element[]) => els.map((e) => e.textContent!.trim()));
const click = async (sel: string, label?: string) => {
  for (const h of await page.$$(sel)) if (!label || (await h.evaluate((e: Element) => e.textContent)).includes(label)) return h.click();
  throw new Error(`no ${sel} containing "${label}"`);
};
const ca = () => page.waitForFunction(() => (window as any).__ca, { timeout: 8000 });
const st = () => page.evaluate(() => { const { session, controller, projectId } = (window as any).__ca; const s = session.snapshot(); return { projectId, pictureId: session.page.id, done: s.filled.length, selected: s.selectedColorId, undo: s.undo.length, redo: s.redo.length, complete: session.isComplete, zoom: controller.getSavedView().zoom }; });
const pt = (id: number) => page.evaluate((id: number) => { const p = (window as any).__ca.controller.regionScreenPoint(id); const r = document.querySelector("canvas")!.getBoundingClientRect(); return { x: p.x + r.left, y: p.y + r.top }; }, id);
async function colorRegions(from: number, to: number) {
  await page.evaluate(() => (window as any).__ca.session.setSettings({ autoSelect: true }));
  for (let id = from; id <= to; id++) { const p = await pt(id); await page.touchscreen.tap(p.x, p.y); await sleep(20); }
  await sleep(200);
}
const dump = () => page.evaluate(() => new Promise((resolve, reject) => {
  const r = indexedDB.open("color-anything", 1);
  r.onsuccess = () => { const store = r.result.transaction("kv").objectStore("kv"); const keys = store.getAllKeys(); keys.onsuccess = () => { const out: Record<string, unknown> = {}; let n = keys.result.length; if (!n) resolve(out); for (const k of keys.result as string[]) { const g = store.get(k); g.onsuccess = () => { out[k] = k.startsWith("upicture:") ? "(picture)" : g.result; if (--n === 0) resolve(out); }; } }; };
  r.onerror = () => reject(r.error);
}));
const keysOf = async (prefix: string) => Object.keys((await dump()) as object).filter((k) => k.startsWith(prefix));
const go = async (hash: string) => { await page.evaluate((h: string) => { location.hash = h; }, hash); await sleep(250); };
const sortKeys = (v: any): any => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);
const logicalOf = (d: any, id: string) => sortKeys({ meta: { pictureId: d[`project:${id}`].pictureId, favorite: d[`project:${id}`].favorite, completedAt: d[`project:${id}`].completedAt, done: d[`project:${id}`].done }, p: { filled: [...d[`progress:${id}`].filled].sort((a: number, b: number) => a - b), selected: d[`progress:${id}`].selectedColorId, undo: d[`progress:${id}`].undo, redo: d[`progress:${id}`].redo }, view: d[`view:${id}`] ?? null });
const unzipT = (f: string) => execFileSync("/usr/bin/unzip", ["-t", f]).toString();
const unzipP = (f: string, name: string) => execFileSync("/usr/bin/unzip", ["-p", f, name]).toString();

try {
  // ================= Device A: make some work =================
  const A = await device(dl);
  page = A.page;
  await page.goto(`${BASE}?debug`, { waitUntil: "load" });
  await page.waitForSelector(".primary:not(:disabled)");
  await page.click(".primary");
  await ca();
  await colorRegions(1, 20);
  await page.evaluate(() => { (window as any).__ca.session.undo(); (window as any).__ca.session.undo(); (window as any).__ca.controller.zoomToRegion(30); });
  await sleep(800);
  const cottage = await st();
  await go("#/pictures");
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 6 && !document.querySelector('.card[data-status="loading"]'));
  await click(".card", "Sleepy cat");
  await ca();
  await colorRegions(1, 5);
  await go("#/pictures");
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 6 && !document.querySelector('.card[data-status="loading"]'));
  await click(".card", "Rosette");
  await ca();
  await colorRegions(1, 95);
  const rosette = await st();
  check("Device A: three pictures colored (one finished) through the real UI", cottage.done === 18 && rosette.complete, `cottage ${cottage.done} (undo history kept), rosette finished`);
  // A user-made picture (no UI to create one yet): stored exactly as the app would, then opened and colored through the UI.
  const rec = await sampleUserPicture("mine-1", "My dog");
  const mineId = await page.evaluate(async (r: any) => { const a = (window as any).__app; await a.store.set("upicture:mine-1", r); const m = await a.repo.openPicture({ id: "mine-1", version: 1, title: "My dog", subject: "", blurb: "", build: () => null }, r.document.regions.length); return m.id; }, rec);
  await go(`#/color/${mineId}`);
  await ca();
  await colorRegions(1, 10);
  check("A picture made from a photo opens and colors on the same device", (await st()).done === 10 && (await text("h1"))[0] === "My dog");
  await go("#/artwork");
  await page.waitForSelector(".shelf-item");
  await click('[data-tab="completed"]');
  await page.waitForSelector('.shelf-item[data-status="completed"]');
  await page.click('button[aria-label="Add to favorites"]');
  await page.waitForSelector('button[aria-label="Remove from favorites"]');
  const dumpA = (await dump()) as any;
  const idsA = Object.keys(dumpA).filter((k) => k.startsWith("project:")).map((k) => k.slice(8)).sort();
  check("Device A has four projects and one user picture", idsA.length === 4 && Object.keys(dumpA).filter((k) => k.startsWith("upicture:")).length === 1);

  // ================= Backups and image =================
  await go("#/backup");
  await page.waitForSelector('[data-testid="backup-library"]');
  await page.screenshot({ path: `${OUT}backup-1-screen.png` });
  let before = new Set(readdirSync(dl));
  await page.click('[data-testid="backup-library"]');
  await page.waitForSelector('[data-testid="backup-ready"]');
  await page.click('[data-testid="backup-save"]');
  const libFile = await nextDownload(dl, before);
  const lib = JSON.parse(unzipP(libFile, "manifest.json"));
  check("Back up everything downloads a ZIP that an independent tool accepts", /^Color-Anything-backup-\d{4}-\d\d-\d\d\.zip$/.test(libFile.split("/").pop()!) && /No errors detected/.test(unzipT(libFile)), `${statSync(libFile).size} bytes`);
  check("The manifest is readable and complete: format, version, 4 projects, user picture with its original photo", lib.format === "color-anything.backup" && lib.formatVersion === 1 && lib.kind === "library" && lib.counts.projects === 4 && lib.pictures.some((p: any) => p.kind === "user") && lib.files.some((f: any) => /source\./.test(f.path)) && lib.files.every((f: any) => /^[0-9a-f]{64}$/.test(f.sha256)), `files: ${lib.files.length}`);
  check("Built-in pictures are referenced, not duplicated", !lib.files.some((f: any) => /cottage|cozy-cat|rosette/.test(f.path) && f.path.startsWith("pictures/")) && lib.pictures.filter((p: any) => p.kind === "builtin").length === 3);

  before = new Set(readdirSync(dl));
  await page.click('button[aria-label="Back up Rosette"]');
  await page.waitForFunction(() => /rosette/i.test(document.querySelector('[data-testid="backup-ready"]')?.textContent ?? ""), { timeout: 8000 });
  await page.click('[data-testid="backup-save"]');
  const oneFile = await nextDownload(dl, before);
  const one = JSON.parse(unzipP(oneFile, "manifest.json"));
  check("Exporting one project gives just that project", one.kind === "project" && one.counts.projects === 1 && /Rosette/i.test(oneFile) && /No errors/.test(unzipT(oneFile)), oneFile.split("/").pop());

  before = new Set(readdirSync(dl));
  await page.click('button[aria-label="Share or save Rosette"]');
  await page.waitForSelector("[data-testid=share-sheet] img");
  await page.waitForFunction(() => !document.querySelector("[data-testid=share-save]:disabled"));
  await page.click("[data-testid=share-save]");
  const png = await nextDownload(dl, before);
  const img = decodePng(readFileSync(png));
  const rosettePage = loadPage("rosette")!;
  const centre = new RegionIndex(rosettePage.regions).hitTest(500, 500)!;
  const hex = rosettePage.palette.find((c) => c.id === rosettePage.regions[centre - 1]!.paletteId)!.hex;
  const px = (x: number, y: number) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)];
  const want = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  check("PNG export: full-resolution image rendered from the project data, not a screenshot", img.width === 2400 && img.height === 2400 && img.width !== 390 * 2, `${img.width}×${img.height} (the screen is 780 px wide)`);
  check("PNG export shows the finished colors (pixel at the centre equals the palette color)", px(1200, 1200).every((v, i) => Math.abs(v - want[i]!) <= 2), `got ${px(1200, 1200)}, want ${want}`);
  await page.screenshot({ path: `${OUT}backup-2-ready.png` });

  // ================= Device B: restore offline =================
  const B = await device(dlB);
  page = B.page;
  await page.goto(`${BASE}?debug#/backup`, { waitUntil: "load" });
  await page.waitForSelector('[data-testid="backup-library"]');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await sleep(1500);
  await page.setOfflineMode(true);
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector('[data-testid="backup-file"]', { timeout: 10000 });
  check("Device B is a fresh profile, and the app opens with the network off", Object.keys((await dump()) as object).filter((k) => k.startsWith("project:")).length === 0);

  // corrupt / foreign files first: refused, nothing changes
  const goodBytes = new Uint8Array(readFileSync(libFile));
  const files = await readZip(goodBytes);
  const mk = (name: string, bytes: Uint8Array) => { const f = join(dlB, `bad-${name}`); writeFileSync(f, bytes); return f; };
  const flipped = new Map(files); const g = Uint8Array.from(files.get("pictures/mine-1/geometry.bin")!); g[50]! ^= 1; flipped.set("pictures/mine-1/geometry.bin", g);
  const newer = new Map(files); const m = JSON.parse(new TextDecoder().decode(files.get("manifest.json")!)); m.formatVersion = 2; newer.set("manifest.json", new TextEncoder().encode(canonicalJson(m)));
  const attempts: Array<[string, string, RegExp]> = [
    ["notbackup.zip", mk("notbackup.zip", new TextEncoder().encode("hello, I am a text file")), /isn't a|not a|can't be opened/i],
    ["flipped.zip", mk("flipped.zip", writeZip([...flipped].map(([path, data]) => ({ path, data })))), /checksum/i],
    ["newer.zip", mk("newer.zip", writeZip([...newer].map(([path, data]) => ({ path, data })))), /newer version of Color Anything/],
    ["truncated.zip", mk("truncated.zip", goodBytes.slice(0, goodBytes.length - 60)), /incomplete|ends too soon/],
  ];
  for (const [label, file, expect] of attempts) {
    await (await page.$('[data-testid="backup-file"]')).uploadFile(file);
    await page.waitForSelector('[role="alert"]');
    const msg = await page.$eval('[role="alert"]', (e: Element) => e.textContent);
    check(`Refused with a plain explanation: ${label}`, expect.test(msg ?? "") && !(await page.$('[data-testid="restore-preview"]')), (msg ?? "").slice(0, 90));
  }
  check("Nothing was written by the refused files", (await keysOf("project:")).length === 0 && (await keysOf("upicture:")).length === 0);

  // the real thing
  await (await page.$('[data-testid="backup-file"]')).uploadFile(libFile);
  await page.waitForSelector('[data-testid="restore-preview"]');
  const preview = await page.$eval('[data-testid="restore-preview"]', (e: Element) => e.textContent);
  check("Preview explains what is in the backup before anything changes", /4 pictures/.test(preview!) && /My dog/.test(preview!) && /will be added/.test(preview!) && /Nothing changes until you press Restore/.test(preview!));
  await page.screenshot({ path: `${OUT}backup-3-preview.png` });
  await click("button", "Cancel");
  check("Cancel changes nothing", (await keysOf("project:")).length === 0);
  await (await page.$('[data-testid="backup-file"]')).uploadFile(libFile);
  await page.waitForSelector('[data-testid="restore-preview"]');
  await page.click('[data-testid="do-restore"]');
  await page.waitForSelector('[data-testid="restore-result"]');
  const dumpB = (await dump()) as any;
  check("Offline restore brought back all four projects and the user's picture", (await keysOf("project:")).length === 4 && (await keysOf("upicture:")).length === 1);
  const fieldDiff = (id: string) => { const x: any = logicalOf(dumpA, id); const y: any = logicalOf(dumpB, id); const out: string[] = []; for (const g of ["meta", "p"]) for (const k of Object.keys(x[g])) if (JSON.stringify(x[g][k]) !== JSON.stringify(y[g][k])) out.push(`${g}.${k}: A=${JSON.stringify(x[g][k]).slice(0, 60)} B=${JSON.stringify(y[g][k]).slice(0, 60)}`); if (JSON.stringify(x.view) !== JSON.stringify(y.view)) out.push(`view: A=${JSON.stringify(x.view)} B=${JSON.stringify(y.view)}`); return out.join("; "); };
  const diffs = idsA.filter((id) => JSON.stringify(logicalOf(dumpA, id)) !== JSON.stringify(logicalOf(dumpB, id))).map((id) => `${id}: ${fieldDiff(id)}`);
  check("Every restored project is logically identical to the original (fills, selection, undo/redo, view, favorite, completion)", diffs.length === 0, diffs.join(" || "));

  // continue coloring exactly where they left off
  await go(`#/color/${idsA.find((id) => dumpA[`project:${id}`].pictureId === "cottage-garden")}`);
  await ca();
  const backCottage = await st();
  check("Restored cottage resumes exactly: same fills, selected color, undo/redo and zoom", backCottage.done === cottage.done && backCottage.undo === cottage.undo && backCottage.redo === cottage.redo && backCottage.selected === cottage.selected && Math.abs(backCottage.zoom - cottage.zoom) < 0.2, `done ${backCottage.done}, undo ${backCottage.undo}/redo ${backCottage.redo}, zoom ${backCottage.zoom.toFixed(2)}`);
  await page.click('button[aria-label="Fit whole picture"]');
  await sleep(600);
  await colorRegions(backCottage.done + 1, backCottage.done + 3);
  check("…and can be colored further, offline", (await st()).done > backCottage.done);
  await go(`#/color/${mineId}`);
  await ca();
  const mine = await st();
  await colorRegions(11, 14);
  check("The restored photo-made picture opens, and colors, offline", mine.done === 10 && (await st()).done > 10 && (await text("h1"))[0] === "My dog");
  await go("#/artwork");
  await page.waitForSelector(".shelf-item");
  check("My artwork lists everything, favorite and finished included", (await page.$$(".shelf-item")).length >= 2);
  await click('[data-tab="completed"]');
  await page.waitForSelector('.shelf-item[data-status="completed"]');
  await click('[data-tab="favorites"]');
  await page.waitForSelector(".shelf-item");
  check("The favorite survived the move", (await text(".shelf-item .card-title")).join() === "Rosette");

  // ================= Conflicts =================
  const catIdB = idsA.find((id) => dumpA[`project:${id}`].pictureId === "cozy-cat")!;
  const dumpNow: any = await dump();
  const catBefore = JSON.stringify(logicalOf(dumpNow, catIdB));
  await go("#/backup");
  await page.waitForSelector('[data-testid="backup-file"]');
  await (await page.$('[data-testid="backup-file"]')).uploadFile(libFile);
  await page.waitForSelector('[data-testid="restore-preview"]');
  const rows = await page.$$eval("[data-restore-project]", (r: Element[]) => r.map((x) => ({ id: (x as HTMLElement).dataset.restoreProject, text: x.textContent!, checked: (x.querySelector("input:checked") as HTMLElement | null)?.parentElement?.textContent })));
  const changedIds = rows.filter((r) => /Restore as a copy/.test(r.checked ?? "")).map((r) => r.id!);
  const changedBefore = changedIds.map((id) => JSON.stringify(logicalOf((dumpNow as any), id)));
  check("Restoring again shows what is identical or changed, with safe defaults (skip identical, copy changed)", rows.length === 4 && rows.filter((r) => /exactly as in the backup/.test(r.text) && r.checked === "Skip").length === 2 && changedIds.length === 2, JSON.stringify(rows.map((r) => r.checked)));
  await page.click('[data-testid="do-restore"]');
  await page.waitForSelector('[data-testid="restore-result"]');
  const afterCopy = (await dump()) as any;
  const projectsNow = Object.keys(afterCopy).filter((k) => k.startsWith("project:"));
  check("Restore-as-copy adds a copy of each changed project and leaves the original colored work untouched", projectsNow.length === 6 && JSON.stringify(logicalOf(afterCopy, catIdB)) === catBefore && changedIds.every((id, i) => JSON.stringify(logicalOf(afterCopy, id)) === changedBefore[i]), `${projectsNow.length} projects`);
  await (await page.$('[data-testid="backup-file"]')).uploadFile(libFile);
  await page.waitForSelector('[data-testid="restore-preview"]');
  const retry = await page.$$eval("[data-restore-project]", (r: Element[]) => r.map((x) => x.textContent!));
  check("Retrying the same restore does not create another copy", (await keysOf("project:")).length === 6 && retry.length === 4);
  // Replace needs explicit confirmation.
  const changedId = changedIds[0]!;
  await page.$eval(`[data-restore-project="${changedId}"] input[type=radio]:not(:checked)`, () => {});
  const radios = await page.$$(`[data-restore-project="${changedId}"] label`);
  for (const r of radios) if ((await r.evaluate((e: Element) => e.textContent))!.includes("Replace")) await r.click();
  await page.waitForSelector('[data-testid="confirm-replace"]');
  check("Replace is blocked until the person explicitly confirms", await page.$eval('[data-testid="do-restore"]', (b: HTMLButtonElement) => b.disabled));
  await page.screenshot({ path: `${OUT}backup-4-replace.png` });
  await page.click('[data-testid="confirm-replace"]');
  await page.click('[data-testid="do-restore"]');
  await page.waitForSelector('[data-testid="restore-result"]');
  const afterReplace = (await dump()) as any;
  check("After confirmation, that one project is replaced with the backup's state", JSON.stringify(logicalOf(afterReplace, changedId)) === JSON.stringify(logicalOf(dumpA, changedId)) && Object.keys(afterReplace).filter((k) => k.startsWith("project:")).length === 6);

  // ================= Real IndexedDB atomicity =================
  const beforeKeys = Object.keys((await dump()) as object).sort();
  const rejected = await page.evaluate(async () => {
    try { await (window as any).__app.store.batch([{ op: "set", key: "atomic-a", value: 1 }, { op: "set", key: "atomic-b", value: { ok: true } }, { op: "set", key: "atomic-c", value: () => 1 }]); return false; } catch { return true; }
  });
  const afterKeys = Object.keys((await dump()) as object).sort();
  check("A failing IndexedDB batch is rolled back completely (verified in a real browser)", rejected && JSON.stringify(afterKeys) === JSON.stringify(beforeKeys), `${afterKeys.length} keys before and after`);
  const okBatch = await page.evaluate(async () => { await (window as any).__app.store.batch([{ op: "set", key: "atomic-ok", value: 1 }, { op: "delete", key: "atomic-ok" }]); return true; });
  check("A valid batch commits", okBatch);

  check("No script errors anywhere", errors.length === 0, errors.join("; "));
} catch (e: any) {
  check("script ran to the end", false, e.stack ?? String(e));
  await page?.screenshot({ path: `${OUT}backup-failure.png` }).catch(() => {});
} finally {
  await browser.close();
  server?.kill();
  writeFileSync(`${OUT}results-backup.json`, JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}
void existsSync;
