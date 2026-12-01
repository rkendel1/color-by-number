// Renders public/icon.svg to the PNG icons the manifest and iOS need. Run: node scripts/make-icons.mjs
import { readFileSync } from "node:fs";
import puppeteer from "puppeteer-core";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const svg = readFileSync(new URL("../public/icon.svg", import.meta.url), "utf8");
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
for (const [name, size] of [["icon-192", 192], ["icon-512", 512], ["apple-touch-icon", 180]]) {
  const page = await browser.newPage();
  await page.setViewport({ width: size, height: size });
  await page.setContent(`<body style="margin:0">${svg.replace("<svg ", `<svg width="${size}" height="${size}" `)}</body>`);
  await page.screenshot({ path: new URL(`../public/${name}.png`, import.meta.url).pathname });
  await page.close();
}
await browser.close();
