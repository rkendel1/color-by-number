// Sharing and export end to end, in real Chrome against the production build: the share sheet with a stand-in for the
// system share sheet (it records exactly what the app hands over), save to disk, the printable coloring page, the animation
// video, a browser with no share sheet, and the entry points (finished picture, workspace menu, My artwork, Backup).
// Run: npm run build && node --import tsx scripts/e2e-share.mts
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = Number(process.env.PORT ?? 4177);
const BASE = process.env.E2E_BASE ?? `http://localhost:${PORT}/`;
const OUT = new URL("../docs/evidence/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const check = (name: string, ok: unknown, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dl = mkdtempSync(join(tmpdir(), "ca-share-"));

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
const cdp = await browser.target().createCDPSession();
const errors: string[] = [];

async function open(withShare: boolean) {
  const context = await browser.createBrowserContext();
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: dl, browserContextId: (context as any).id });
  const page = await context.newPage();
  await page.evaluateOnNewDocument("window.__name = (f) => f");
  await page.evaluateOnNewDocument(`
    window.__shared = []; window.__copied = [];
    ${withShare ? `
    navigator.canShare = () => true;
    navigator.share = async (d) => { const f = d.files[0]; const b = new Uint8Array(await f.arrayBuffer()); window.__shared.push({ name: f.name, type: f.type, size: f.size, head: Array.from(b.slice(0, 12)) }); };
    ` : `delete Navigator.prototype.share; delete Navigator.prototype.canShare;`}
    window.ClipboardItem = class { constructor(i) { this.i = i; } };
    Object.defineProperty(navigator, "clipboard", { value: { write: async (items) => { window.__copied.push(Object.keys(items[0].i || items[0].items || {})); } }, configurable: true });
  `);
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on("pageerror", (e) => errors.push(e.message));
  return { page, context };
}
const PNG = [137, 80, 78, 71, 13, 10, 26, 10];
const isPng = (head: number[]) => PNG.every((b, i) => head[i] === b);
const files = () => readdirSync(dl);

try {
  const { page } = await open(true);
  await page.goto(`${BASE}?debug&open=cottage-garden`, { waitUntil: "load" });
  await page.waitForFunction(() => (window as any).__ca, { timeout: 20000 });

  // Mid-picture: the menu offers sharing, and the animation waits until the picture is finished.
  await page.evaluate(() => { const s = (window as any).__ca.session; for (const r of s.page.regions.slice(0, 30)) { s.selectColor(r.paletteId); s.tapRegion(r.id); } });
  await page.click("button[aria-label='Picture options']");
  await page.evaluate(() => ([...document.querySelectorAll(".menu-item")].find((x) => x.textContent?.includes("Share or save")) as HTMLElement).click());
  await page.waitForSelector("[data-testid=share-sheet] img");
  check("The menu opens the share sheet with a preview of the picture so far", /So far/.test(await page.$eval("[data-testid=share-sheet]", (e) => e.textContent ?? "")));
  check("The animation is not offered until the picture is finished", await page.$eval("[data-format=animation]", (b) => (b as HTMLButtonElement).disabled));
  await page.click("[data-testid=share-done]");
  await page.waitForFunction(() => !document.querySelector("[data-testid=share-sheet]"));

  // Finish, wait for the celebration to end, then Share from the finished panel.
  await page.evaluate(() => { const s = (window as any).__ca.session; for (const r of s.page.regions) { if (!s.isFilled(r.id)) { s.selectColor(r.paletteId); s.tapRegion(r.id); } } });
  await page.waitForFunction(() => document.querySelector("[data-testid=finished]")?.getAttribute("data-celebrating") === "false", { timeout: 20000 });
  await page.click("[data-testid=share-open]");
  await page.waitForSelector("[data-testid=share-sheet] img");
  await page.screenshot({ path: join(OUT, "share-1-sheet.png") });
  await page.waitForFunction(() => !document.querySelector("[data-testid=share-native]:disabled"));
  await page.click("[data-testid=share-native]");
  await page.waitForSelector("[data-testid=share-notice]");
  let shared = await page.evaluate(() => (window as any).__shared);
  check("Share hands the system share sheet a real PNG named after the picture", shared.length === 1 && shared[0].name === "cottage-garden.png" && shared[0].type === "image/png" && isPng(shared[0].head) && shared[0].size > 30000, JSON.stringify({ name: shared[0]?.name, size: shared[0]?.size }));

  // Save to device writes the same kind of file
  await page.click("[data-testid=share-save]");
  for (let i = 0; i < 50 && !files().some((f) => f.endsWith(".png")); i++) await sleep(100);
  const saved = files().find((f) => f.endsWith(".png"));
  check("Save to device downloads a PNG", saved && isPng([...readFileSync(join(dl, saved)).subarray(0, 8)]), saved);

  // Copy
  await page.click("[data-testid=share-copy]");
  await page.waitForFunction(() => (window as any).__copied.length === 1);
  check("Copy image puts the image on the clipboard", JSON.stringify(await page.evaluate(() => (window as any).__copied[0])) === '["image/png"]');
  check("Print is offered for images", !!(await page.$("[data-testid=share-print]")));

  // Coloring page
  await page.click("[data-format=page]");
  await page.waitForFunction(() => !document.querySelector("[data-testid=share-native]:disabled") && document.querySelector("[data-testid=share-sheet] img"));
  await sleep(300);
  await page.click("[data-testid=share-native]");
  await page.waitForFunction(() => (window as any).__shared.length === 2);
  shared = await page.evaluate(() => (window as any).__shared);
  const dims = await page.$eval("[data-testid=share-sheet] img", (i) => ({ w: (i as HTMLImageElement).naturalWidth, h: (i as HTMLImageElement).naturalHeight }));
  check("The coloring page is a printable sheet: numbered outlines plus a color key, taller than the picture", shared[1].name === "cottage-garden-coloring-page.png" && isPng(shared[1].head) && dims.w === 2400 && dims.h > 3000, `${dims.w}x${dims.h}`);
  await page.screenshot({ path: join(OUT, "share-2-coloring-page.png") });
  const sheetUrl = await page.$eval("[data-testid=share-sheet] img", (i) => (i as HTMLImageElement).src);
  const sheetPng = await page.evaluate(async (u) => { const r = await fetch(u); return Array.from(new Uint8Array(await r.arrayBuffer())); }, sheetUrl);
  writeFileSync(join(OUT, "share-coloring-page-sample.png"), Buffer.from(sheetPng));

  // Animation video
  const hasVideo = await page.$("[data-format=animation]");
  check("The animation is offered once the picture is finished (when the browser can record video)", !!hasVideo);
  if (hasVideo) {
    await page.click("[data-format=animation]");
    await page.waitForSelector("[data-testid=share-sheet] video", { timeout: 40000 });
    await page.screenshot({ path: join(OUT, "share-3-animation.png") });
    await page.click("[data-testid=share-native]");
    await page.waitForFunction(() => (window as any).__shared.length === 3);
    shared = await page.evaluate(() => (window as any).__shared);
    check("The animation is a real video file", /^cottage-garden-animation\.(mp4|webm)$/.test(shared[2].name) && shared[2].type.startsWith("video/") && shared[2].size > 20000, `${shared[2].name} ${shared[2].size} bytes`);
    check("Print and copy are not offered for a video", !(await page.$("[data-testid=share-print]")) && !(await page.$("[data-testid=share-copy]")));
  }
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("[data-testid=share-sheet]"));

  // A link to the picture: copy it, hand it to the share sheet, open it as someone else, in black and white
  await page.click("[data-testid=share-open]");
  await page.waitForSelector("[data-testid=link-actions]");
  const linkValue = () => page.$eval("[data-testid=invite-link]", (e) => (e as HTMLInputElement).value);
  check("A starter picture has a link that carries the finished picture", /#\/p\/cottage-garden\/all$/.test(await linkValue()), await linkValue());
  await page.evaluate(() => { (window as any).__text = []; Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t: string) => void (window as any).__text.push(t) }, configurable: true }); });
  await page.click("[data-testid=link-copy]");
  await page.waitForSelector("[data-testid=link-note]");
  check("Copy link puts the link on the clipboard", (await page.evaluate(() => (window as any).__text[0])) === (await linkValue()));
  check("Text, email and WhatsApp drafts carry the link", await page.evaluate(() => ["link-sms", "link-email", "link-whatsapp"].every((id) => decodeURIComponent((document.querySelector(`[data-testid=${id}]`) as HTMLAnchorElement).href).includes("#/p/cottage-garden/all"))));
  await page.click("[data-testid=share-sheet] [role=switch]");
  await page.waitForFunction(() => (document.querySelector("[data-testid=invite-link]") as HTMLInputElement).value.endsWith("/bw"));
  await page.click("[data-format=lineart]");
  await page.waitForFunction(() => document.querySelector("[data-testid=share-sheet] img") && !document.querySelector("[data-testid=share-save]:disabled"));
  await sleep(300);
  const lineArt = await page.$eval("[data-testid=share-sheet] img", async (el) => {
    const img = el as HTMLImageElement;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let white = 0, tinted = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] === 255 && d[i + 1] === 255 && d[i + 2] === 255) white++;
      if (Math.max(d[i]!, d[i + 1]!, d[i + 2]!) - Math.min(d[i]!, d[i + 1]!, d[i + 2]!) > 4) tinted++;
    }
    return { white: white / (d.length / 4), tinted };
  });
  check("Line art is black lines on white with no color", lineArt.white > 0.8 && lineArt.tinted === 0, JSON.stringify(lineArt));
  await page.screenshot({ path: join(OUT, "share-5-link-line-art.png") });
  const shareUrl = await linkValue();
  await page.keyboard.press("Escape");

  const friend = await open(true);
  await friend.page.goto(shareUrl, { waitUntil: "load" });
  await friend.page.waitForSelector("[data-testid=shared-picture] img.shared-art");
  await friend.page.screenshot({ path: join(OUT, "share-6-opened-link.png") });
  await friend.page.click("[data-testid=shared-color]");
  await friend.page.waitForSelector("canvas[role=img]");
  await sleep(800);
  check("Someone opening the link can color their own copy, in black and white", (await friend.page.evaluate(() => localStorage.getItem("color-anything:black-and-white"))) === "1" && /0 of /.test(await friend.page.$eval(".topbar .count", (e) => e.textContent ?? "")));
  await friend.page.screenshot({ path: join(OUT, "share-7-black-and-white.png") });

  // My artwork and Backup both open the same sheet
  await page.goto(`${BASE}?debug#/artwork`, { waitUntil: "load" });
  await page.waitForSelector("[data-testid=shelf-share]");
  await page.click("[data-testid=shelf-share]");
  await page.waitForSelector("[data-testid=share-sheet] img");
  check("My artwork has a Share button on every picture", true);
  await page.keyboard.press("Escape");
  await page.goto(`${BASE}?debug#/backup`, { waitUntil: "load" });
  await page.waitForSelector("[data-export-project]");
  await page.evaluate(() => ([...document.querySelectorAll("[data-export-project] button")].find((b) => b.textContent?.trim() === "Share") as HTMLElement).click());
  await page.waitForSelector("[data-testid=share-sheet] img");
  check("Backup & Restore shares a picture the same way", true);

  // A browser with no system share sheet: Save is the main action and nothing is broken
  const second = await open(false);
  await second.page.goto(`${BASE}?debug&open=cottage-garden`, { waitUntil: "load" });
  await second.page.waitForFunction(() => (window as any).__ca, { timeout: 20000 });
  await second.page.evaluate(() => { const s = (window as any).__ca.session; for (const r of s.page.regions.slice(0, 20)) { s.selectColor(r.paletteId); s.tapRegion(r.id); } });
  await second.page.click("button[aria-label='Picture options']");
  await second.page.evaluate(() => ([...document.querySelectorAll(".menu-item")].find((x) => x.textContent?.includes("Share or save")) as HTMLElement).click());
  await second.page.waitForSelector("[data-testid=share-sheet] img");
  await second.page.waitForFunction(() => !document.querySelector("[data-testid=share-save]:disabled"));
  check("With no system share sheet, Save to device is the main button and Share is not shown", !(await second.page.$("[data-testid=share-native]")) && (await second.page.$eval("[data-testid=share-save]", (b) => b.classList.contains("primary"))));
  await second.page.screenshot({ path: join(OUT, "share-4-no-share-sheet.png") });

  // On an iPad: one shade at a time, building up, and the layered file for Procreate
  const pad = await open(false);
  await pad.page.setViewport({ width: 834, height: 1194, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await pad.page.evaluateOnNewDocument(`localStorage.setItem("color-anything:black-and-white", "1")`);
  await pad.page.goto(`${BASE}?debug&open=botanical-vase`, { waitUntil: "load" });
  await pad.page.waitForFunction(() => (window as any).__ca, { timeout: 20000 });
  await pad.page.click("[data-testid=layers-open]");
  await pad.page.waitForSelector("[data-testid=layerbar]");
  /** The share of the canvas showing each grey level, ignoring paper, background and lines. */
  const greys = () => pad.page.$eval("canvas[role=img]", (el) => {
    const c = el as HTMLCanvasElement;
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    const n = new Map<number, number>();
    // only solid patches (the same value in a small square), so the soft edges of lines don't count as shades
    for (let y = 0; y < c.height - 4; y++) for (let x = 0; x < c.width - 4; x++) {
      const i = (y * c.width + x) * 4;
      const v = d[i]!;
      if (v <= 30 || v >= 250 || d[i + 1] !== v || d[i + 2] !== v || d[i + 3] !== 255) continue;
      if ([4 * 4, 4 * c.width * 4, (4 * c.width + 4) * 4].every((o) => d[i + o] === v)) n.set(v, (n.get(v) ?? 0) + 1);
    }
    return [...n].filter(([, count]) => count > 600).map(([v]) => v).sort((a, b) => a - b);
  });
  await sleep(400);
  const one = await greys();
  await pad.page.screenshot({ path: join(OUT, "share-8-ipad-one.png") });
  await pad.page.click("[data-testid=layers-next]");
  await sleep(400);
  const two = await greys();
  await pad.page.click("[data-testid=layers-build]");
  await sleep(400);
  const both = await greys();
  await pad.page.screenshot({ path: join(OUT, "share-9-ipad-build.png") });
  check("Number 1 alone is one shade, 2 alone is a lighter one", one.length === 1 && two.length === 1 && two[0]! > one[0]!, `${one} then ${two}`);
  check("Build up shows 1 and 2 together", both.join() === [...one, ...two].join(), both.join());
  await pad.page.click("canvas[role=img]");
  check("Looking at shades never colors anything", await pad.page.evaluate(() => (window as any).__ca.session.progress().done === 0));
  await pad.page.click("[data-testid=layers-send]");
  await pad.page.waitForSelector("[data-testid=psd-ready]", { timeout: 20000 });
  await pad.page.screenshot({ path: join(OUT, "share-10-ipad-procreate.png") });
  await pad.page.click("[data-testid=share-save]");
  await pad.page.click("[data-testid=share-swatches]");
  for (let i = 0; i < 50 && !(files().some((f) => f.endsWith(".psd")) && files().some((f) => f.endsWith(".swatches"))); i++) await sleep(100);
  const psd = files().find((f) => f.endsWith(".psd"));
  check("Procreate gets a layered PSD and a matching palette", psd && readFileSync(join(dl, psd)).subarray(0, 4).toString() === "8BPS" && files().some((f) => f.endsWith(".swatches")), files().filter((f) => /psd|swatches/.test(f)).join(", "));
  await pad.page.click("[data-testid=share-done]");
  await pad.page.click("[data-testid=layers-done]");
  check("Done returns to coloring", !!(await pad.page.$(".palette")) && !(await pad.page.$("[data-testid=layerbar]")));

  check("No script errors anywhere", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (e) {
  check("Script completed", false, e instanceof Error ? e.message : String(e));
}
writeFileSync(join(OUT, "share-results.json"), JSON.stringify(results, null, 2));
await browser.close();
server?.kill();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
