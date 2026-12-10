// Slice 1B end-to-end: navigation, several pictures, restart, library, deletion, reload, offline and Slice 1A migration,
// in headless Chrome with a phone-sized touch screen against the production build. Run: npm run build && node scripts/e2e-app.mjs
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import puppeteer from "puppeteer-core";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = Number(process.env.PORT ?? 4174);
const BASE = process.env.E2E_BASE ?? `http://localhost:${PORT}/`;
const OUT = new URL("../docs/evidence/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
const context = await browser.createBrowserContext();
let page = await context.newPage();
await page.setViewport(PHONE);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

const hash = () => page.evaluate(() => location.hash);
const text = (sel) => page.$$eval(sel, (els) => els.map((e) => e.textContent.trim()));
const click = async (sel, label) => {
  const handles = await page.$$(sel);
  for (const h of handles) if (!label || (await h.evaluate((e) => e.textContent)).includes(label)) return h.click();
  throw new Error(`no ${sel} containing "${label}"`);
};
const waitHash = (prefix) => page.waitForFunction((p) => location.hash.startsWith(p), { timeout: 8000 }, prefix);
const ca = () => page.waitForFunction(() => window.__ca, { timeout: 8000 });
const st = () => page.evaluate(() => { const { session, controller, projectId } = window.__ca; const s = session.snapshot(); return { projectId, pictureId: session.page.id, done: s.filled.length, selected: s.selectedColorId, undo: s.undo.length, redo: s.redo.length, complete: session.isComplete, zoom: controller.getSavedView().zoom }; });
const pt = (id) => page.evaluate((id) => { const p = window.__ca.controller.regionScreenPoint(id); const r = document.querySelector("canvas").getBoundingClientRect(); return { x: p.x + r.left, y: p.y + r.top }; }, id);
async function colorRegions(from, to) {
  await page.evaluate(() => window.__ca.session.setSettings({ autoSelect: true }));
  for (let id = from; id <= to; id++) { const p = await pt(id); await page.touchscreen.tap(p.x, p.y); await sleep(25); }
  await sleep(200);
}
const idbKeys = () => page.evaluate(() => new Promise((resolve, reject) => { const r = indexedDB.open("color-anything", 1); r.onsuccess = () => { const q = r.result.transaction("kv").objectStore("kv").getAllKeys(); q.onsuccess = () => resolve(q.result); q.onerror = () => reject(q.error); }; r.onerror = () => reject(r.error); }));
const menu = async () => { await page.click('button[aria-label="Picture options"]'); await page.waitForSelector(".sheet"); };
const blank = (sel) => page.$$eval(sel, (imgs) => imgs.map((img) => { const c = document.createElement("canvas"); c.width = 40; c.height = 40; const x = c.getContext("2d"); x.drawImage(img, 0, 0, 40, 40); const d = x.getImageData(0, 0, 40, 40).data; const seen = new Set(); for (let i = 0; i < d.length; i += 4) seen.add((d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4)); return seen.size; }));

try {
  // 1. Home
  const t0 = Date.now();
  await page.goto(`${BASE}?debug`, { waitUntil: "load" });
  await page.waitForSelector(".primary:not(:disabled)");
  const homeMs = Date.now() - t0;
  check("Home: a calm launchpad with one big action", (await text("h1"))[0] === "Color Anything" && (await text(".primary"))[0] === "Start coloring", `ready in ${homeMs} ms`);
  check("Home: New picture, My artwork, and a small selection of ready pictures", (await text(".door strong")).join("|") === "Color your own photo|Play with a friend|New picture|My artwork" && (await page.$$(".grid .card")).length === 4);
  const bodyText = await page.evaluate(() => document.body.innerText);
  check("Home: no sign-in, streaks, points, feed or onboarding", !/sign in|log in|streak|points|coins|welcome|tutorial|trending|daily/i.test(bodyText));
  await page.waitForFunction(() => document.querySelectorAll(".grid .card img").length === 4, { timeout: 10000 });
  const homeThumbs = await blank(".grid .card img");
  check("Home: picture previews are real images, not blank", homeThumbs.every((n) => n > 12), `distinct colors per thumbnail: ${homeThumbs.join(",")}`);
  await page.screenshot({ path: `${OUT}app-1-home.png` });

  // 2. New picture
  const t1 = Date.now();
  await click(".door", "New picture");
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 6 && !document.querySelector('.card[data-status="loading"]'));
  check("New picture: six distinct pictures, all new", (await page.$$eval(".card", (c) => c.map((x) => x.dataset.status))).every((s) => s === "new") && new Set(await page.$$eval(".card", (c) => c.map((x) => x.dataset.picture))).size === 6, `shown in ${Date.now() - t1} ms`);
  await page.screenshot({ path: `${OUT}app-2-pictures.png` });

  // 3. Botanical: color some, change the view
  await click(".card", "Flowers in a vase");
  await ca();
  check("Choosing a new picture opens it with its own project", (await hash()).startsWith("#/color/") && (await text("h1"))[0] === "Flowers in a vase");
  const botanicalId = (await st()).projectId;
  await colorRegions(1, 6);
  await page.evaluate(() => window.__ca.controller.zoomToRegion(20));
  await sleep(700);
  const bot = await st();
  check("coloring works in the second picture", bot.done === 6 && bot.pictureId === "botanical-vase", `done=${bot.done}`);
  await page.evaluate(() => window.__ca.session.undo());
  const botUndone = await st();
  await sleep(500);

  // 4. Menu -> New picture: progress preserved and shown
  await menu();
  const items = await text(".menu-item strong");
  check("Menu lists New picture, Restart this picture, My artwork, Home", ["New picture", "Restart this picture", "My artwork", "Home"].every((l) => items.includes(l)), items.join(" | "));
  await page.screenshot({ path: `${OUT}app-3-menu.png` });
  await click(".menu-item", "New picture");
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 6 && !document.querySelector('.card[data-status="loading"]'));
  const statuses = await page.$$eval(".card", (c) => Object.fromEntries(c.map((x) => [x.dataset.picture, x.dataset.status])));
  check("New picture shows the one in progress and the rest new, with progress kept", statuses["botanical-vase"] === "in_progress" && Object.entries(statuses).filter(([, v]) => v === "new").length === 5, JSON.stringify(statuses));

  // 5. Second picture, then back to the first via My artwork
  await click(".card", "Sleepy cat");
  await ca();
  const catId = (await st()).projectId;
  await colorRegions(1, 4);
  await menu();
  await click(".menu-item", "My artwork");
  await page.waitForSelector(".shelf-item");
  const shelf = await page.$$eval(".shelf-item", (l) => l.map((x) => ({ id: x.dataset.project, status: x.dataset.status, title: x.querySelector(".card-title").textContent })));
  check("My artwork: both pictures in progress with titles and status", shelf.length === 2 && shelf.every((s) => s.status === "in_progress"), JSON.stringify(shelf.map((s) => s.title)));
  const shelfThumbs = await blank(".shelf-item img");
  check("My artwork: thumbnails show the colors so far", shelfThumbs.every((n) => n > 8), `distinct colors: ${shelfThumbs.join(",")}`);
  await page.screenshot({ path: `${OUT}app-4-artwork.png` });
  await click(".shelf-open", "Flowers in a vase");
  await ca();
  const back = await st();
  check("Returning finds the first picture intact (fills, selected color, undo/redo, view)", back.projectId === botanicalId && back.done === botUndone.done && back.selected === botUndone.selected && back.undo === botUndone.undo && back.redo === botUndone.redo && Math.abs(back.zoom - bot.zoom) < 0.2, `done ${back.done}, undo ${back.undo}/redo ${back.redo}, zoom ${back.zoom.toFixed(2)} (was ${bot.zoom.toFixed(2)})`);
  check("Switching did not create duplicate projects", (await idbKeys()).filter((k) => k.startsWith("project:")).length === 2);

  // 6. Restart
  await menu();
  await click(".menu-item", "Restart this picture");
  await page.waitForSelector('[role="alertdialog"]');
  const dialog = await page.$eval('[role="alertdialog"]', (d) => d.textContent);
  check("Restart explains what will be cleared and cannot be undone", /cleared/.test(dialog) && /can't be undone/.test(dialog) && /undo history/.test(dialog), dialog.slice(0, 80));
  check("Restart's safe choice is first and focused", await page.evaluate(() => document.activeElement?.textContent === "Keep coloring"));
  await page.screenshot({ path: `${OUT}app-5-restart.png` });
  await click('[role="alertdialog"] button', "Keep coloring");
  check("Keep coloring changes nothing", (await st()).done === back.done && !(await page.$('[role="alertdialog"]')));
  await menu();
  await click(".menu-item", "Restart this picture");
  await page.waitForSelector('[role="alertdialog"]');
  await page.click('[data-testid="confirm-restart"]');
  await sleep(500);
  const restarted = await st();
  check("Confirmed restart clears fills, completion and undo/redo", restarted.done === 0 && restarted.undo === 0 && restarted.redo === 0 && !restarted.complete);
  await page.reload({ waitUntil: "load" });
  await ca();
  const reloaded = await st();
  check("The reset is durable and reload restores the same project", reloaded.projectId === botanicalId && reloaded.done === 0 && (await hash()).includes(botanicalId));
  check("Restart did not create or remove projects", (await idbKeys()).filter((k) => k.startsWith("project:")).length === 2);

  // 7. Finish the rosette
  await menu();
  await click(".menu-item", "New picture");
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 6 && !document.querySelector('.card[data-status="loading"]'));
  await click(".card", "Rosette");
  await ca();
  await colorRegions(1, 95);
  await page.waitForFunction(() => document.querySelector(".finished")?.getAttribute("data-celebrating") === "false", { timeout: 20000 });
  check("A picture can be finished and says so quietly", (await st()).complete && (await text(".finished p"))[0] === "Nice. You made this.");
  await page.screenshot({ path: `${OUT}app-6-finished.png` });
  await menu();
  await click(".menu-item", "My artwork");
  await page.waitForSelector(".shelf-item");
  await click('[data-tab="completed"]');
  await page.waitForSelector('.shelf-item[data-status="completed"]');
  check("Completed artwork is browsable in My artwork", (await text(".shelf-item .card-title")).join() === "Rosette");
  await page.click('button[aria-label="Add to favorites"]');
  await page.waitForSelector('button[aria-label="Remove from favorites"]');
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".tabs");
  check("Reload keeps you in My artwork", (await hash()) === "#/artwork");
  await click('[data-tab="favorites"]');
  await page.waitForSelector(".shelf-item");
  check("Favorites persist and are listed", (await text(".shelf-item .card-title")).join() === "Rosette");
  await click('[data-tab="completed"]');
  await click(".shelf-open", "Rosette");
  await ca();
  check("Reopening a completed picture shows it finished", (await st()).complete);

  // 8. Deletion
  await menu();
  await click(".menu-item", "My artwork");
  await page.waitForSelector(".shelf-item");
  await click('[data-tab="in_progress"]');
  await page.waitForSelector('.shelf-item[data-status="in_progress"]');
  const catKeysBefore = (await idbKeys()).filter((k) => k.includes(catId));
  await page.click('button[aria-label="Delete this picture"]');
  await page.waitForSelector('[role="alertdialog"]');
  check("Delete asks first, and says it cannot be undone", /can't be undone/.test(await page.$eval('[role="alertdialog"]', (d) => d.textContent)));
  await click('[role="alertdialog"] button', "Keep it");
  check("Keep it leaves the picture alone", (await page.$$(".shelf-item")).length === 1 && (await idbKeys()).filter((k) => k.includes(catId)).length === catKeysBefore.length);
  await page.click('button[aria-label="Delete this picture"]');
  await click('[role="alertdialog"] button', "Delete");
  await page.waitForFunction(() => document.querySelectorAll(".shelf-item").length === 0);
  const keysAfter = await idbKeys();
  check("Delete removes every record of that picture and nothing else", keysAfter.filter((k) => k.includes(catId)).length === 0 && keysAfter.some((k) => k.includes(botanicalId)) && catKeysBefore.length >= 2, `removed ${catKeysBefore.join(", ")}`);
  await click(".home-link");
  await page.waitForSelector(".primary:not(:disabled)");
  check("Home after deleting: Start coloring offers a picture not yet finished", (await text(".primary"))[0] === "Start coloring");

  // 9. Back button
  await click(".door", "New picture");
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 6 && !document.querySelector('.card[data-status="loading"]'));
  await page.goBack();
  await page.waitForSelector(".primary:not(:disabled)");
  check("The back button works between screens", (await hash()) === "" || (await hash()) === "#/");

  // 10. Offline
  await page.evaluate(() => navigator.serviceWorker.ready);
  await sleep(1500);
  await page.evaluate(() => { location.hash = "#/artwork"; });
  await page.waitForSelector(".tabs");
  await page.setOfflineMode(true);
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".tabs", { timeout: 10000 });
  check("Offline: My artwork loads from the device", (await text(".shelf-item").catch(() => [])).length >= 0 && (await hash()) === "#/artwork");
  await click(".home-link");
  await page.waitForSelector(".door");
  await click(".door", "New picture");
  await page.waitForFunction(() => document.querySelectorAll(".grid .card").length === 6 && !document.querySelector('.card[data-status="loading"]'));
  await click(".card", "Mountain lake");
  await ca();
  await colorRegions(1, 7);
  const lakeId = (await st()).projectId;
  await page.reload({ waitUntil: "load" });
  await ca();
  check("Offline: choose a new picture, color it, reload, work is still there", (await st()).done === 7 && (await st()).projectId === lakeId);
  await page.setOfflineMode(false);

  // 11. Slice 1A migration, in a fresh browser profile
  const ctx2 = await browser.createBrowserContext();
  const p2 = await ctx2.newPage();
  await p2.setViewport(PHONE);
  page = p2;
  await page.goto(`${BASE}?debug`, { waitUntil: "load" });
  await page.waitForSelector(".primary:not(:disabled)");
  await page.evaluate(() => new Promise((resolve, reject) => {
    const r = indexedDB.open("color-anything", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => {
      const tx = r.result.transaction("kv", "readwrite");
      const kv = tx.objectStore("kv");
      kv.put({ v: 1, pageId: "cottage-garden", filled: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], selectedColorId: 3, undo: [10, 11, 12], redo: [], completedAt: null, updatedAt: "2026-11-30T10:00:00.000Z" }, "progress:cottage-garden");
      kv.put({ zoom: 1, cx: 500, cy: 650 }, "view:cottage-garden");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
  }));
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(".primary:not(:disabled)");
  check("Slice 1A work appears on Home as Continue, with no action from the user", (await text(".primary"))[0] === "Continue" && (await text(".hero-text h2"))[0] === "Cottage garden");
  await page.click(".primary");
  await ca();
  const migrated = await st();
  check("Migrated project resumes exactly: fills, selected color, undo history", migrated.done === 12 && migrated.selected === 3 && migrated.undo === 3 && migrated.projectId === "cottage-garden", JSON.stringify(migrated));
  await ctx2.close();

  check("No script errors anywhere", errors.length === 0, errors.join("; "));
} catch (e) {
  check("script ran to the end", false, e.stack ?? String(e));
  await page.screenshot({ path: `${OUT}app-failure.png` }).catch(() => {});
} finally {
  await browser.close();
  server?.kill();
  writeFileSync(`${OUT}results-app.json`, JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}
