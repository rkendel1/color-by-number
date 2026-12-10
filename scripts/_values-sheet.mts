import { writeFileSync } from "node:fs";
import puppeteer from "puppeteer-core";
import { convert } from "../src/conversion/engine.ts";
import { toColoringPage } from "../src/conversion/adapter.ts";
import { fixture } from "../src/conversion/fixtures/synthetic.ts";
import { monoPalette } from "../src/ui/mono.ts";

const out = process.argv[2]!;
const names = process.argv.slice(3);
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const page = await browser.newPage();
await page.evaluateOnNewDocument("window.__name = (f) => f");
await page.goto("about:blank");

async function lineArt() {
  const b64 = await page.evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 1200, height: 1500 });
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff"; g.fillRect(0, 0, 1200, 1500);
    g.strokeStyle = "#111"; g.lineCap = "round";
    const line = (w: number, d: string) => { g.lineWidth = w; g.stroke(new Path2D(d)); };
    // a flash-style rose: outer petals, inner swirl, stem, two leaves with veins, thin shading strokes
    line(12, "M600 220 C860 200 1000 420 940 640 C900 820 760 900 600 900 C420 900 280 800 260 620 C230 400 360 230 600 220 Z");
    line(10, "M330 470 C420 700 760 740 880 480 M420 340 C440 620 800 620 800 380 C760 280 460 260 420 340 Z");
    line(9, "M500 380 C520 520 700 520 710 400 C690 340 560 340 560 400 C570 450 650 450 650 410");
    line(14, "M600 900 C590 1050 640 1200 600 1420");
    line(10, "M600 1080 C420 960 260 1000 180 1140 C300 1260 500 1220 600 1080 Z");
    line(5, "M590 1085 C470 1120 340 1130 190 1140 M470 1105 L420 1050 M380 1125 L330 1180");
    line(10, "M615 1180 C760 1060 940 1080 1030 1210 C900 1340 700 1320 615 1180 Z");
    line(5, "M625 1185 C760 1210 880 1215 1020 1210");
    for (let i = 0; i < 9; i++) line(3, `M${300 + i * 16} ${640 + i * 9} q 18 40 52 66`);
    const d = g.getImageData(0, 0, 1200, 1500).data;
    let s = ""; for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode(...d.subarray(i, i + 0x8000));
    return btoa(s);
  });
  return { width: 1200, height: 1500, data: new Uint8Array(Buffer.from(b64, "base64")) };
}

const rows: string[] = [];
for (const name of names) {
  const image = name === "lineart" ? await lineArt() : fixture(name).image;
  const cells: string[] = [];
  for (const values of [undefined, 3, 5, 7] as const) {
    const label = `${name} ${values ?? "full color"}`;
    try {
      const t = Date.now();
      const r = await convert({ image, complexity: "standard", options: values ? { values } : {} });
      const p = toColoringPage(r.document, r.assets.geometry, { id: "x", title: "x" });
      const hex = new Map(monoPalette(p.palette).map((c) => [c.id, c.hex]));
      const svg = (filled: boolean) => `<svg width="230" viewBox="0 0 ${p.width} ${p.height}">${p.regions.map((q) => `<path d="M${q.polygon.map((v) => `${v.x} ${v.y}`).join("L")}Z" fill="${filled ? hex.get(q.paletteId) : "#fff"}" stroke="${filled ? hex.get(q.paletteId) : "#222"}" stroke-width="${filled ? 1 : 1.5}"/>`).join("")}</svg>`;
      cells.push(`<div><b>${label}: ${p.regions.length} shapes, ${p.palette.length} greys, ${Date.now() - t}ms</b><br>${svg(true)}${svg(false)}</div>`);
    } catch (e) {
      cells.push(`<div><b>${label}</b><br>${(e as Error).message}</div>`);
    }
    console.log(cells.at(-1)!.match(/<b>(.*?)<\/b>/)![1], cells.at(-1)!.includes("<svg") ? "" : cells.at(-1)!.split("<br>")[1]);
  }
  rows.push(`<section>${cells.join("")}</section>`);
}
await page.setViewport({ width: 1920, height: 400 });
await page.setContent(`<style>body{margin:0;font:12px sans-serif;background:#bbb}section{display:flex;gap:12px;padding:6px}svg{background:#fff;margin-right:2px;vertical-align:top}div{width:466px}</style>${rows.join("")}`);
writeFileSync(out, await page.screenshot({ fullPage: true }));
await browser.close();
