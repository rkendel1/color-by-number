// Drives the production build in a real (headless) Chrome with a phone-sized touch screen: real touch events through
// the DevTools protocol, a real service worker, real IndexedDB, and the network switched off.
// Run: npm run build && node scripts/e2e.mjs        Evidence (screenshots, results.json) goes to docs/evidence/.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import puppeteer from "puppeteer-core";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = Number(process.env.PORT ?? 4173);
const URL_ = `${process.env.E2E_BASE ?? `http://localhost:${PORT}/`}?debug`;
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
  try {
    if ((await fetch(process.env.E2E_BASE ?? `http://localhost:${PORT}/`)).ok) break;
  } catch {}
  await sleep(300);
  if (i === 99) throw new Error(`server did not start:\n${serverLog}`);
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
const context = await browser.createBrowserContext();
const PHONE = { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

/** Opens the app the way a person does: from Home, one tap on the big button (or straight to a route if given). */
async function open(hash) {
  const page = await context.newPage();
  await page.setViewport(PHONE);
  await page.goto(URL_ + (hash ?? ""), { waitUntil: "load" });
  if (!hash) {
    await page.waitForSelector(".primary:not(:disabled)");
    await page.click(".primary");
  }
  await page.waitForFunction(() => window.__ca, { timeout: 10000 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return page;
}

const state = (page) =>
  page.evaluate(() => {
    const { session, controller } = window.__ca;
    const s = session.snapshot();
    return { done: s.filled.length, selected: s.selectedColorId, undo: s.undo.length, redo: s.redo.length, complete: session.isComplete, scale: controller.viewport.scale, tx: controller.viewport.tx, ty: controller.viewport.ty };
  });
const canvasOrigin = (page) => page.evaluate(() => { const r = document.querySelector("canvas").getBoundingClientRect(); return { x: r.left, y: r.top }; });
const regionPoint = (page, id) => page.evaluate((id) => { const p = window.__ca.controller.regionScreenPoint(id); const r = document.querySelector("canvas").getBoundingClientRect(); return { x: p.x + r.left, y: p.y + r.top }; }, id);
const tapRegion = async (page, id) => { const p = await regionPoint(page, id); await page.touchscreen.tap(p.x, p.y); await sleep(60); };

// Two-finger and one-finger drags as raw touch events, to test the real gesture path.
async function touch(page, type, points) {
  const cdp = await page.createCDPSession();
  await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((p, i) => ({ x: p.x, y: p.y, id: i + 1 })) });
  await cdp.detach();
}
async function pinch(page, cx, cy, d0, d1, steps = 12) {
  const cdp = await page.createCDPSession();
  const at = (d) => [{ x: cx - d / 2, y: cy, id: 1 }, { x: cx + d / 2, y: cy, id: 2 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(d0) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(d0 + ((d1 - d0) * i) / steps) });
    await sleep(8);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
  await sleep(50);
}
async function drag(page, from, to, steps = 10) {
  const cdp = await page.createCDPSession();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...from, id: 1 }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps, id: 1 }] });
    await sleep(8);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
  await sleep(50);
}

try {
  // 1. Launch: straight into coloring, no sign-in, no onboarding, nothing requested from the network but the app itself
  const requests = [];
  const first = await context.newPage();
  await first.setViewport(PHONE);
  first.on("request", (r) => requests.push(new URL(r.url()).pathname));
  const t0 = Date.now();
  await first.goto(URL_, { waitUntil: "load" });
  await first.waitForSelector(".primary:not(:disabled)");
  const homeMs = Date.now() - t0;
  await first.click(".primary");
  await first.waitForFunction(() => window.__ca, { timeout: 10000 });
  const launchMs = Date.now() - t0;
  await sleep(300);
  check("Home has one clear way to start; one tap opens a coloring page", await first.$("canvas"), `Home in ${homeMs} ms, coloring in ${launchMs} ms`);
  check("no sign-in or onboarding UI", !(await first.evaluate(() => /sign in|log in|welcome|create account/i.test(document.body.innerText))));
  check("no FeltKit/AppPort/API calls to color", !requests.some((p) => /^\/(_feltkit|appport|mcp|api)/.test(p)), requests.join(" "));
  await first.screenshot({ path: `${OUT}01-start.png` });
  await first.close();

  let page = await open();
  let st = await state(page);
  check("starts with a color selected", st.selected === 1 && st.done === 0);

  // 2. Fill with the right color; wrong color gives a gentle note and changes nothing
  await tapRegion(page, 1); // the sky, color 1
  st = await state(page);
  check("tap with the right color fills the region", st.done === 1, `done=${st.done}`);
  check("auto-advance moves to the next color", st.selected === 2, `selected=${st.selected}`);
  await tapRegion(page, 10); // the sun, color 3, while color 2 is selected
  st = await state(page);
  check("wrong color fills nothing and keeps the selection", st.done === 1 && st.selected === 2);
  const toast = await page.$eval(".toast", (e) => e.textContent).catch(() => null);
  check("wrong color shows a quiet hint, no error styling", toast === "That one is a 3", String(toast));
  await sleep(2000);

  // 3. Pinch zoom + pan, with no accidental fills
  const before = await state(page);
  const o = await canvasOrigin(page);
  await pinch(page, o.x + 195, o.y + 330, 60, 240);
  let zoomed = await state(page);
  check("pinch zooms in", zoomed.scale > before.scale * 2.5, `scale ${before.scale.toFixed(3)} → ${zoomed.scale.toFixed(3)}`);
  check("pinch fills nothing", zoomed.done === before.done);
  await drag(page, { x: o.x + 250, y: o.y + 400 }, { x: o.x + 120, y: o.y + 300 });
  const panned = await state(page);
  check("one-finger drag pans", Math.abs(panned.tx - zoomed.tx) > 60 && panned.done === before.done, `Δtx=${(panned.tx - zoomed.tx).toFixed(0)}`);
  await page.screenshot({ path: `${OUT}02-zoomed.png` });
  await pinch(page, o.x + 195, o.y + 330, 40, 900);
  const maxed = await state(page);
  const fit = await page.evaluate(() => window.__ca.controller.getSavedView().zoom);
  check("zoom reaches at least 8x of fit (capped at 12x)", fit >= 8 && fit <= 12.001, `${fit.toFixed(2)}x`);

  // 4. Zoom into the tiniest region (door knob) and fill it accurately
  const knob = await page.evaluate(() => {
    const { session } = window.__ca;
    return session.page.regions.filter((r) => r.paletteId === 3).sort((a, b) => a.area - b.area)[0].id;
  });
  await page.evaluate((id) => window.__ca.session.selectColor(3), knob);
  await page.evaluate((id) => window.__ca.controller.zoomToRegion(id), knob);
  await sleep(700);
  const kp = await regionPoint(page, knob);
  const sizePx = await page.evaluate((id) => { const r = window.__ca.session.region(id); return r.clearance * window.__ca.controller.viewport.scale; }, knob);
  await page.touchscreen.tap(kp.x, kp.y);
  await sleep(80);
  check("tiny region (door knob) can be selected once zoomed", await page.evaluate((id) => window.__ca.session.isFilled(id), knob), `radius ≈ ${sizePx.toFixed(0)} px on screen`);
  await page.screenshot({ path: `${OUT}03-knob.png` });

  // 5. Undo / redo from the real buttons
  const d0 = (await state(page)).done;
  await page.tap('button[aria-label="Undo"]');
  await sleep(80);
  let u = await state(page);
  check("undo removes the last fill", u.done === d0 - 1 && u.redo === 1);
  await page.tap('button[aria-label="Redo"]');
  await sleep(80);
  u = await state(page);
  check("redo puts it back", u.done === d0 && u.redo === 0);

  // 6. Fit, then color a good part of the picture with real taps (different regions quickly: no accidental zoom)
  await page.tap('button[aria-label="Fit whole picture"]');
  await sleep(500);
  await page.evaluate(() => window.__ca.session.setSettings({ autoSelect: true }));
  const fitScale = (await state(page)).scale;
  for (let id = 2; id <= 60; id++) await tapRegion(page, id);
  st = await state(page);
  check("rapid taps on neighbouring regions all fill, without zooming", st.done >= 55 && Math.abs(st.scale - fitScale) < 1e-6, `done=${st.done}`);
  await page.screenshot({ path: `${OUT}04-midway.png` });

  // 7. Close without ceremony and reopen: progress, selection and undo history survive
  const beforeClose = await state(page);
  const routeHash = await page.evaluate(() => location.hash);
  await page.close();
  page = await open();
  const after = await state(page);
  check("progress survives closing and reopening", after.done === beforeClose.done && after.selected === beforeClose.selected && after.undo === beforeClose.undo, `${after.done} regions, undo ${after.undo}`);
  const viewBack = await page.evaluate(() => window.__ca.controller.getSavedView().zoom);
  check("the view is where it was left", Math.abs(viewBack - 1) < 0.05, `${viewBack.toFixed(2)}x`);

  // 8. Offline: the service worker has the app; switch the network off and reload
  await page.evaluate(() => navigator.serviceWorker.ready);
  await sleep(1500);
  const controlled = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state);
  check("service worker is active", controlled === "activated", String(controlled));
  await page.close();
  page = await context.newPage();
  await page.setViewport(PHONE);
  await page.goto(URL_ + routeHash, { waitUntil: "load" }); // now controlled by the worker
  await page.waitForFunction(() => window.__ca);
  const cacheHas = await page.evaluate(async () => (await caches.keys()).length > 0 && (await (await caches.open((await caches.keys())[0])).keys()).length >= 4);
  check("app shell is cached on the device", cacheHas);
  await page.setOfflineMode(true);
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => window.__ca, { timeout: 10000 });
  const offlineState = await state(page);
  check("reloads and shows saved progress with the network off", offlineState.done === after.done, `done=${offlineState.done}`);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await tapRegion(page, 61);
  check("coloring works offline", (await state(page)).done === after.done + 1);
  await page.screenshot({ path: `${OUT}05-offline.png` });

  // 9. Finish the page offline
  for (let id = 1; id <= 200; id++) {
    const ok = await page.evaluate((id) => !!window.__ca.session.region(id) && !window.__ca.session.isFilled(id), id);
    if (ok) await tapRegion(page, id);
  }
  st = await state(page);
  check("every region can be filled by a real tap, and the page completes", st.complete, `done=${st.done}`);
  // The finished picture first paints itself again with sparkles; the quiet message follows.
  await page.waitForFunction(() => document.querySelector(".finished")?.getAttribute("data-celebrating") === "false", { timeout: 20000 });
  const msg = await page.$eval(".finished p", (e) => e.textContent).catch(() => null);
  check("completion is quiet and kind", msg === "Nice. You made this.", String(msg));
  await page.screenshot({ path: `${OUT}06-complete.png` });
  await page.close();
  page = await open(routeHash).catch(async () => { await page.setOfflineMode(false); return open(routeHash); });
  check("a finished page reopens as finished", (await state(page)).complete);
  await page.tap('button[aria-label="Undo"]');
  await sleep(100);
  check("undo after completion reopens the last region", !(await state(page)).complete);
  await page.close();
} catch (e) {
  check("script ran to the end", false, e.stack ?? String(e));
} finally {
  await browser.close();
  server?.kill();
  writeFileSync(`${OUT}results.json`, JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}
