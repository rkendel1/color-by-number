// `node --import tsx scripts/brand.mts`: every icon, from the one mark (assets/brand/mark.svg). The PNGs are committed;
// run this again after changing the mark.
import { readFileSync, writeFileSync } from "node:fs";
import puppeteer from "puppeteer-core";

const root = new URL("../", import.meta.url).pathname;
const mark = readFileSync(`${root}assets/brand/mark.svg`, "utf8");
const inner = mark.replace(/^<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
const PAPER = "#f6efe3";
/** The mark centred on a square; `scale` is how much of the square it takes. */
const square = (scale: number, background: string | null) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${background ? `<rect width="1024" height="1024" fill="${background}"/>` : ""}<g transform="translate(512 536) scale(${scale}) translate(-512 -512)">${inner}</g></svg>\n`;

const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const page = await browser.newPage();
async function png(svg: string, size: number, file: string, transparent = false) {
  await page.setViewport({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  writeFileSync(root + file, await page.screenshot({ omitBackground: transparent }));
  console.log(`✓ ${file}`);
}

await png(square(1.05, PAPER), 1024, "assets/brand/icon.png"); // the App Store icon: square, opaque
await png(square(1.05, null), 1024, "assets/brand/splash.png", true);
await png(square(1.05, PAPER), 512, "public/icon-512.png");
await png(square(1.05, PAPER), 192, "public/icon-192.png");
await png(square(1.05, PAPER), 180, "public/apple-touch-icon.png");
await png(square(1.2, null), 64, "public/favicon.png", true);
writeFileSync(`${root}public/icon.svg`, square(1.05, PAPER));
await browser.close();
