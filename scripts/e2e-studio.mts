// The converter page the phone app runs in a WebView (src/studio), in real Chrome with a stand-in for the app: it is
// built, loaded with no server behind it, given a photo, and what it saves is opened by the same catalog and Procreate
// exporter the app uses. Uses a synthetic fixture photo. Run: node --import tsx scripts/e2e-studio.mts
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { fixture } from "../src/conversion/fixtures/synthetic.ts";
import { MemoryStore } from "../src/engine/store.ts";
import { buildProcreatePsd } from "../src/export/procreate.ts";
import { PictureCatalog, userPictureKey, type UserPictureRecord } from "../src/pictures/catalog.ts";
import { encodePng } from "./lib/png.mts";

const root = new URL("../", import.meta.url).pathname;
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
let failed = 0;
let passed = 0;
const check = (name: string, ok: unknown, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

execFileSync(process.execPath, [join(root, "scripts/build-studio.mjs")], { stdio: "inherit" });
const source = readFileSync(join(root, "native/studio.generated.ts"), "utf8");
const html = JSON.parse(source.slice(source.indexOf("= ") + 2, source.lastIndexOf(";"))) as string;

const dir = mkdtempSync(join(tmpdir(), "ca-studio-"));
const fx = fixture("animal").image;
const photo = encodePng(fx.width, fx.height, fx.data);
writeFileSync(join(dir, "fixture.png"), photo);

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage();
const errors: string[] = [];
const requests: string[] = [];
page.on("pageerror", (e) => errors.push((e as Error).message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.setViewport({ width: 390, height: 780, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
// The page is served by nothing: only its own document is answered, and anything else it asks for is recorded.
await page.setRequestInterception(true);
page.on("request", (r) => {
  if (r.url() === "https://studio.invalid/") return void r.respond({ status: 200, contentType: "text/html", body: html });
  if (!/^(data|blob):/.test(r.url())) requests.push(r.url());
  void (/^(data|blob):/.test(r.url()) ? r.continue() : r.abort());
});
await page.evaluateOnNewDocument(`
  window.__name = (f) => f;
  window.__sent = [];
  window.__studio = { mono: true, titles: [] };
  window.ReactNativeWebView = { postMessage(m) {
    const msg = JSON.parse(m);
    window.__sent.push(msg);
    if (msg.type === "save") setTimeout(() => window.__studioReply(msg.seq, window.__sent.filter((s) => s.type === "save").length > 1), 10);
  } };
`);

const waitFor = (sel: string) => page.waitForSelector(sel, { timeout: 30000 });
try {
  await page.goto("https://studio.invalid/", { waitUntil: "load" });
  await waitFor("[data-testid=photo-input]");
  check("The page opens on the choose-a-photo step, with the Procreate tip", /From Procreate/.test(await page.$eval("main", (m) => m.textContent ?? "")));
  const input = await page.$("[data-testid=photo-input]");
  await input!.uploadFile(join(dir, "fixture.png"));
  await waitFor("[data-testid=frame-next]");
  check("A photo opens the framing step", true);
  await page.click("[data-testid=frame-next]");
  await waitFor("[data-testid=facts]");
  const facts = await page.$eval("[data-testid=facts]", (e) => e.textContent ?? "");
  check("The photo is converted inside the page (worker and WebAssembly)", /\d+ shapes/.test(facts), facts);
  await page.screenshot({ path: join(root, "docs/evidence/studio-1-detail.png") });
  check("A photo starts in full color", (await page.$eval('[data-shades="full"]', (e) => e.getAttribute("aria-checked"))) === "true");
  for (const shades of [3, 5, 7]) {
    await page.click(`[data-shades="${shades}"]`);
    await page.waitForFunction((n) => new RegExp(`\\d+ shapes, [2-${n}] shades`).test(document.querySelector("[data-testid=facts]")?.textContent ?? ""), { timeout: 30000 }, shades);
    check(`${shades} shades gives at most ${shades} greys`, true, await page.$eval("[data-testid=facts]", (e) => e.textContent ?? ""));
  }
  await page.click('[data-shades="3"]');
  await page.screenshot({ path: join(root, "docs/evidence/studio-2-three-shades.png") });
  await page.click('[data-shades="full"]');

  // The stand-in app refuses the first save and accepts the second.
  await page.click("[data-testid=save-picture]");
  await page.waitForSelector(".notice.bad", { timeout: 10000 });
  check("If the app can't store it, the person is told and can try again", true);
  await page.click("[data-testid=save-picture]");
  await page.waitForFunction(() => (window as unknown as { __sent: { type: string }[] }).__sent.some((m) => m.type === "open"), { timeout: 10000 });
  const sent = (await page.evaluate(() => (window as unknown as { __sent: unknown[] }).__sent)) as { type: string; record?: UserPictureRecord; pictureId?: string }[];
  const record = sent.filter((m) => m.type === "save").at(-1)!.record!;
  check("It asks the app to open the picture it saved", sent.at(-1)!.pictureId === record.id, record.id);
  check("The original photo goes to the app unchanged", Buffer.from(record.source!.data, "base64").equals(Buffer.from(photo)));

  const store = new MemoryStore();
  await store.set(userPictureKey(record.id), { ...record, source: null });
  const resolved = await new PictureCatalog(store).resolve(record.id);
  check("The app's catalog opens the saved picture", resolved && resolved.page.regions.length > 20, `${resolved?.page.regions.length} regions, ${resolved?.page.palette.length} colors`);
  const psd = buildProcreatePsd(resolved!.page, true);
  check("…and makes a layered Procreate file from it", new TextDecoder().decode(psd.slice(0, 4)) === "8BPS", `${(psd.length / 1e6).toFixed(1)} MB`);
  // A drawing: black strokes on white paper.
  const w = 900;
  const h = 1200;
  const drawing = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const r = Math.hypot(x - 450, y - 500);
      const ink = Math.abs(r - 300) < 5 || Math.abs(r - 180) < 3 || Math.abs(r - 80) < 3 || (Math.abs(x - 450) < 4 && y > 800 && y < 1100);
      if (ink) drawing.set([20, 20, 20, 255], (y * w + x) * 4);
    }
  }
  writeFileSync(join(dir, "drawing.png"), encodePng(w, h, drawing));
  await page.goto("https://studio.invalid/", { waitUntil: "load" });
  await (await waitFor("[data-testid=photo-input]") as import("puppeteer-core").ElementHandle<HTMLInputElement>).uploadFile(join(dir, "drawing.png"));
  await (await waitFor("[data-testid=frame-next]"))!.click();
  await waitFor("[data-testid=facts]");
  const lines = await page.$eval("[data-testid=facts]", (e) => e.textContent ?? "");
  check("A drawing is recognised and starts on Line work", (await page.$eval('[data-shades="lines"]', (e) => e.getAttribute("aria-checked"))) === "true" && /2 shades/.test(lines), lines);
  await page.screenshot({ path: join(root, "docs/evidence/studio-3-line-work.png") });
  check("The page asked the network for nothing", requests.length === 0, requests.join(" "));
  check("No errors in the page", errors.length === 0, errors.join(" | "));
} catch (e) {
  check("run", false, `${(e as Error).message} ${errors.join(" | ")}`);
} finally {
  await browser.close();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
