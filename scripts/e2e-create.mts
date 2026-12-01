// "Color your photo" end to end, in real Chrome against the production build: choose a photo, frame it, pick the detail,
// cancel, save, color it, make another version, delete it. Uses a synthetic fixture photo (never a real one).
// Run: npm run build && node --import tsx scripts/e2e-create.mts
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { fixture } from "../src/conversion/fixtures/synthetic.ts";
import { encodePng } from "./lib/png.mts";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = Number(process.env.PORT ?? 4176);
// E2E_BASE reuses a server that is already running (feltkit allows only one per environment).
const BASE = process.env.E2E_BASE ?? `http://localhost:${PORT}/`;
const OUT = new URL("../docs/evidence/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const check = (name: string, ok: unknown, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const photoPath = join(mkdtempSync(join(tmpdir(), "ca-photo-")), "fixture-photo.png");
const fx = fixture("animal").image;
const png = encodePng(fx.width, fx.height, fx.data);
writeFileSync(photoPath, png);
const photoSha = createHash("sha256").update(png).digest("hex");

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
const errors: string[] = [];
const page = await browser.newPage();
await page.evaluateOnNewDocument("window.__name = (f) => f");
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

const waitFor = (sel: string, timeout = 30000) => page.waitForSelector(sel, { timeout });
const text = (sel: string) => page.$eval(sel, (e) => e.textContent ?? "");

try {
  await page.goto(`${BASE}?debug#/`, { waitUntil: "load" });
  await waitFor("[data-testid=home-make-from-photo]");
  check("Home offers 'Color your own photo'", true);
  await page.click("[data-testid=home-make-from-photo]");
  await waitFor("[data-testid=photo-input]");
  check("The create screen offers choosing and taking a photo, and says nothing leaves the device", (await page.$("[data-testid=camera-input]")) && /never leaves this device/.test(await page.$eval("main", (m) => m.textContent ?? "")));

  // Choose
  const input = await page.$("[data-testid=photo-input]");
  await input!.uploadFile(photoPath);
  await waitFor("[data-testid=crop-canvas]");
  check("Choosing a photo opens the framing step", true);
  const box0 = await page.$eval("[data-testid=crop-canvas]", (c) => { const r = c.getBoundingClientRect(); return { w: r.width, h: r.height }; });
  await page.screenshot({ path: join(OUT, "create-1-frame.png") });

  // Frame: a preset changes the shape, drag and zoom work
  await page.click("[data-preset=square]");
  await sleep(200);
  const box1 = await page.$eval("[data-testid=crop-canvas]", (c) => { const r = c.getBoundingClientRect(); return { w: r.width, h: r.height }; });
  check("The Square preset makes the frame square", Math.abs(box1.w - box1.h) <= 1, `${box0.w}x${box0.h} -> ${box1.w}x${box1.h}`);
  const pixels = () => page.$eval("[data-testid=crop-canvas]", (c) => { const cv = c as HTMLCanvasElement; const d = cv.getContext("2d")!.getImageData(0, 0, cv.width, cv.height).data; let h = 7; for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]!) >>> 0; return h; });
  const before = await pixels();
  await page.$eval("[data-testid=zoom]", (el) => { const i = el as HTMLInputElement; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!; set.call(i, "2.5"); i.dispatchEvent(new Event("input", { bubbles: true })); });
  await sleep(200);
  const zoomed = await pixels();
  check("Zooming changes what is framed", zoomed !== before);
  const c = (await page.$("[data-testid=crop-canvas]"))!;
  const bb = (await c.boundingBox())!;
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await page.mouse.down();
  await page.mouse.move(bb.x + bb.width / 2 - 60, bb.y + bb.height / 2 - 30, { steps: 6 });
  await page.mouse.up();
  await sleep(200);
  check("Dragging moves the photo", (await pixels()) !== zoomed);
  await page.screenshot({ path: join(OUT, "create-2-framed.png") });

  // Detail + preview
  await page.click("[data-testid=frame-next]");
  // Cancel the first conversion while it runs: it stops, nothing is saved, and the person can carry on.
  const cancelButton = await waitFor("[data-testid=cancel-convert]", 8000);
  await cancelButton!.click();
  await sleep(400);
  check("Cancel stops a conversion in progress, leaving nothing half-made", !(await page.$("[data-testid=converting]")) && !(await page.$("[data-testid=facts]")) && !!(await page.$("[data-testid=save-picture]:disabled")));
  await page.click("[data-level=simple]");
  await page.waitForFunction(() => !document.querySelector("[data-testid=converting]") && document.querySelector("[data-testid=facts]"), { timeout: 30000 });
  await page.click("[data-level=standard]");
  await page.waitForFunction(() => !document.querySelector("[data-testid=converting]") && document.querySelector("[data-testid=facts]"), { timeout: 30000 });
  const counts: Record<string, number> = {};
  const nShapes = async () => Number(/(\d+) shapes/.exec(await text("[data-testid=facts]"))![1]);
  counts.standard = await nShapes();
  check("A live preview and the shape count appear for Standard", counts.standard > 100 && (await page.$("[data-testid=preview] img")), `${counts.standard} shapes`);
  await page.screenshot({ path: join(OUT, "create-3-detail-standard.png") });
  for (const level of ["simple", "detailed"]) {
    await page.click(`[data-level=${level}]`);
    await page.waitForFunction(() => !document.querySelector("[data-testid=converting]") && document.querySelector("[data-testid=facts]"), { timeout: 30000 });
    counts[level] = await nShapes();
  }
  check("Each level gives a different page: Simple < Standard < Detailed", counts.simple < counts.standard && counts.standard < counts.detailed, JSON.stringify(counts));
  await page.click("[data-level=simple]");
  await page.waitForFunction(() => !document.querySelector("[data-testid=converting]"), { timeout: 30000 });
  await page.screenshot({ path: join(OUT, "create-4-detail-simple.png") });

  // Save as Standard
  await page.click("[data-level=standard]");
  await page.waitForFunction(() => !document.querySelector("[data-testid=converting]") && !document.querySelector("[data-testid=save-picture]:disabled"), { timeout: 30000 });
  await page.$eval("input[aria-label=Name]", (i) => ((i as HTMLInputElement).value = ""));
  await page.type("input[aria-label=Name]", "Fixture dog");
  await page.click("[data-testid=save-picture]");
  await waitFor("canvas[role=img]");
  await page.waitForFunction(() => location.hash.startsWith("#/color/"));
  check("Saving opens the new picture ready to color, with the chosen name", /Fixture dog/.test(await page.$eval("header.topbar", (h) => h.textContent ?? "")), await text("header.topbar h1"));
  const stored = await page.evaluate(async () => {
    const app = (window as any).__app;
    const keys: string[] = await app.store.keys("upicture:");
    const rec = await app.store.get(keys[0]);
    const bin = atob(rec.source.data); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return { id: keys[0].slice(9), sha: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join(""), crop: rec.crop, algorithm: rec.document.algorithm, type: rec.source.type, regions: rec.document.regions.length };
  });
  check("The original photo is stored byte-for-byte unchanged", stored.sha === photoSha, `${stored.type}`);
  check("The framing and the algorithm are recorded", stored.crop?.preset === "square" && stored.crop.zoom > 2 && stored.algorithm.name === "watershed-vtracer", JSON.stringify(stored.crop));

  // Color it: it behaves like any picture, and finishing celebrates
  await page.evaluate(() => { const s = (window as any).__ca.session; for (const r of s.page.regions.slice(0, 40)) { s.selectColor(r.paletteId); s.tapRegion(r.id); } });
  await sleep(500);
  check("Coloring works on a photo picture", /40 of/.test(await text("header.topbar .count")));
  await page.screenshot({ path: join(OUT, "create-5-coloring.png") });
  // Beat the clock: choose a pace, the clock waits for the first real tap, then counts down; finishing earns stars.
  await page.click("button[aria-label='Picture options']");
  await page.evaluate(() => ([...document.querySelectorAll(".menu-item")].find((x) => x.textContent?.includes("Beat the clock")) as HTMLElement).click());
  await waitFor("[data-testid=pace-dialog]");
  await page.screenshot({ path: join(OUT, "clock-1-pace.png") });
  await page.click("[data-pace=quick]");
  await waitFor("[data-testid=clock]");
  const idle = await page.$eval("[data-testid=clock]", (e) => ({ state: e.getAttribute("data-state"), text: e.textContent }));
  await sleep(1500);
  check("The clock shows the time allowed and waits for the first colored region", idle.state === "idle" && (await text("[data-testid=clock]")) === idle.text, `${idle.text}`);
  const target = await page.evaluate(() => { const ca = (window as any).__ca; const r = ca.session.page.regions.find((x: any) => !ca.session.isFilled(x.id)); ca.session.selectColor(r.paletteId); const p = ca.controller.regionScreenPoint(r.id); const b = document.querySelector("canvas")!.getBoundingClientRect(); return { x: p.x + b.left, y: p.y + b.top }; });
  await page.mouse.click(target.x, target.y);
  await sleep(2600);
  const running = await page.$eval("[data-testid=clock]", (e) => ({ state: e.getAttribute("data-state"), text: e.textContent }));
  check("A real tap starts the clock and it counts down", running.state === "run" && running.text !== idle.text, `${idle.text} -> ${running.text}`);
  await page.screenshot({ path: join(OUT, "clock-2-running.png") });
  await page.reload({ waitUntil: "load" });
  await waitFor("[data-testid=clock]");
  const afterReload = await page.$eval("[data-testid=clock]", (e) => ({ state: e.getAttribute("data-state"), text: e.textContent }));
  check("The clock survives leaving and coming back", afterReload.state === "run" && afterReload.text !== idle.text, afterReload.text ?? "");
  await page.waitForFunction(() => (window as any).__ca);
  await page.evaluate(() => { const s = (window as any).__ca.session; for (const r of s.page.regions) { if (!s.isFilled(r.id)) { s.selectColor(r.paletteId); s.tapRegion(r.id); } } });
  await waitFor("[data-testid=finished][data-celebrating=true]");
  check("Finishing starts the celebration", true);
  await page.screenshot({ path: join(OUT, "create-6-celebrating.png") });
  await page.waitForFunction(() => document.querySelector("[data-testid=finished]")?.getAttribute("data-celebrating") === "false", { timeout: 20000 });
  check("The celebration ends on its own and offers to watch it again", !!(await page.$("[data-testid=replay]")));
  check("Finishing against the clock shows stars and the time", !!(await page.$("[data-testid=result] .stars .on")) && /Finished in/.test(await text("[data-testid=result]")), await text("[data-testid=result]"));
  await page.screenshot({ path: join(OUT, "create-7-finished.png") });

  // Another version from the same original
  await page.click("button[aria-label='Picture options']");
  const another = await page.evaluate(() => { const b = [...document.querySelectorAll(".menu-item")].find((x) => x.textContent?.includes("Make another version")) as HTMLElement | undefined; b?.click(); return !!b; });
  check("A photo picture offers 'Make another version'", another);
  await waitFor("[data-testid=crop-canvas]");
  check("It starts from the stored original with the same framing", await page.$eval("[data-preset=square]", (b) => b.getAttribute("aria-checked") === "true"));
  await page.click("[data-testid=frame-next]");
  await waitFor("[data-testid=facts]");
  await page.click("[data-level=detailed]");
  await page.waitForFunction(() => !document.querySelector("[data-testid=converting]") && !document.querySelector("[data-testid=save-picture]:disabled"), { timeout: 30000 });
  await page.click("[data-testid=save-picture]");
  await page.waitForFunction(() => location.hash.startsWith("#/color/"), { timeout: 20000 });
  const keys = await page.evaluate(() => (window as any).__app.store.keys("upicture:"));
  check("The new version is a separate picture; the first is untouched", keys.length === 2, `${keys.length} pictures`);

  // The pictures screen lists both, and deleting one removes it, its colors and its stored original
  await page.goto(`${BASE}?debug#/pictures`, { waitUntil: "load" });
  await waitFor("[data-testid=my-photos] [data-picture]");
  check("Your photos are listed with the starter pictures", (await page.$$("[data-testid=my-photos] [data-picture]")).length === 2);
  await page.screenshot({ path: join(OUT, "create-8-library.png") });
  await page.click("[data-testid=my-photos] .photo-card button.trash");
  await page.click("[data-testid=confirm-delete-photo]");
  await page.waitForFunction(() => document.querySelectorAll("[data-testid=my-photos] [data-picture]").length === 1, { timeout: 10000 });
  const left = await page.evaluate(async () => { const a = (window as any).__app; return { pics: (await a.store.keys("upicture:")).length, projects: (await a.repo.list()).length }; });
  check("Deleting a photo picture removes it with its colors and original", left.pics === 1 && left.projects === 1, JSON.stringify(left));

  check("No script errors anywhere", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (e) {
  check("Script completed", false, e instanceof Error ? e.message : String(e));
  await page.screenshot({ path: join(OUT, "create-failure.png") }).catch(() => {});
}
writeFileSync(join(OUT, "create-results.json"), JSON.stringify(results, null, 2));
await browser.close();
server?.kill();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
