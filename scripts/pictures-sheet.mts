// Renders docs/pictures.jpg: all starter pictures, numbered and finished. Usage: node --import tsx scripts/pictures-sheet.mts [out.jpg]
import puppeteer from "puppeteer-core";
import { createServer } from "vite";

const out = process.argv[2] ?? "docs/pictures.jpg";
const server = await createServer({ server: { port: 0 }, logLevel: "silent" });
await server.listen();
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const page = await browser.newPage();
page.on("pageerror", (e) => console.error("page error:", e.message));
await page.goto(`${server.resolvedUrls!.local[0]}scripts/gallery/pictures.html`, { waitUntil: "load" });
await page.waitForFunction(() => typeof (window as never as { renderPictures?: unknown }).renderPictures === "function", { timeout: 30000 });
const r = await page.evaluate(() => (window as never as { renderPictures: (w: number) => { width: number; height: number; counts: string[] } }).renderPictures(480));
console.log(r.counts.join("\n"));
await page.setViewport({ width: r.width, height: r.height });
await (await page.$("#sheet"))!.screenshot({ path: out, type: "jpeg", quality: 85 });
await browser.close();
await server.close();
