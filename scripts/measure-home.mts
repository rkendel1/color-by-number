// How long is Home blank? Measures first visible content on a cold load, under CPU throttling (a phone is several times slower).
// Usage: node --import tsx scripts/measure-home.mts [rate...]
import puppeteer from "puppeteer-core";
import { startLab } from "./device-lab.mts";

const lab = await startLab(0);
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const rates = process.argv.slice(2).map(Number).filter(Boolean);
for (const rate of rates.length ? rates : [1, 4, 6]) {
  const rows: Array<Record<string, number>> = [];
  for (let run = 0; run < 3; run++) {
    const ctx = await browser.createBrowserContext(); // cold: empty storage and cache every run
    const page = await ctx.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    await (await page.createCDPSession()).send("Emulation.setCPUThrottlingRate", { rate });
    await page.evaluateOnNewDocument(`
      window.__t = {}; const t0 = performance.now();
      const seen = (k, test) => { if (window.__t[k] == null && test()) window.__t[k] = performance.now() - t0; };
      (function poll() { seen("title", () => document.querySelector("h1")?.textContent === "Color Anything"); seen("button", () => !!document.querySelector(".primary") && !document.querySelector(".primary:disabled")); seen("firstThumb", () => document.querySelectorAll(".card img").length > 0); seen("allThumbs", () => document.querySelectorAll(".card img").length >= 4); requestAnimationFrame(poll); })();
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === "first-contentful-paint") window.__t.fcp = e.startTime; }).observe({ type: "paint", buffered: true });
      window.__long = 0; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long = Math.max(window.__long, e.duration); }).observe({ type: "longtask", buffered: true }); } catch {}
    `);
    await page.goto(`http://localhost:${lab.port}/`, { waitUntil: "load" });
    await page.waitForFunction(() => (window as any).__t.allThumbs != null && (window as any).__t.button != null, { timeout: 60000 });
    const t = await page.evaluate(() => ({ ...(window as any).__t, longestTask: (window as any).__long }));
    rows.push(Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.round(v as number)])));
    await ctx.close();
  }
  const med = (k: string) => rows.map((r) => r[k] ?? 0).sort((a, b) => a - b)[1];
  console.log(`cpu ${rate}x  first paint ${med("fcp")} ms | title ${med("title")} | button ready ${med("button")} | first thumbnail ${med("firstThumb")} | all thumbnails ${med("allThumbs")} | longest main-thread task ${med("longestTask")} ms`);
}
await browser.close();
lab.close();
process.exit(0);
