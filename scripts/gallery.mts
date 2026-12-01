// Converts the fixtures (and optionally a real photo) and renders contact sheets: [source | numbered page | colored page],
// using the app's real renderer in headless Chrome. Usage:
//   node --import tsx scripts/gallery.mts [--out docs/conversion] [--real path.png] [--only portrait] [--complexity standard]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import puppeteer from "puppeteer-core";
import { createServer } from "vite";
import { toColoringPage } from "../src/conversion/adapter.ts";
import { convert } from "../src/conversion/engine.ts";
import { fixtures } from "../src/conversion/fixtures/synthetic.ts";
import type { Complexity, ImageSource } from "../src/conversion/types.ts";
import { decodePng, encodePng } from "./lib/png.mts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : undefined);
const OUT = arg("out") ?? "docs/conversion";
mkdirSync(OUT, { recursive: true });

const downscale = (img: ImageSource, maxSide: number): ImageSource => {
  const k = Math.min(1, maxSide / Math.max(img.width, img.height));
  const w = Math.round(img.width * k);
  const h = Math.round(img.height * k);
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) data[(y * w + x) * 4 + c] = img.data[(Math.floor(y / k) * img.width + Math.floor(x / k)) * 4 + c]!;
  return { width: w, height: h, data };
};

interface Job { name: string; image: ImageSource; complexity: Complexity }
const jobs: Job[] = [];
const only = arg("only");
const wanted = arg("complexity");
for (const f of fixtures()) {
  if (only && f.name !== only) continue;
  const set: Complexity[] = wanted ? [wanted as Complexity] : ["portrait", "landscape", "flowers"].includes(f.name) ? ["simple", "standard", "detailed"] : ["standard"];
  for (const complexity of set) jobs.push({ name: f.name, image: f.image, complexity });
}
const real = arg("real");
if (real) {
  const png = decodePng(readFileSync(real));
  for (const complexity of (wanted ? [wanted] : ["simple", "standard", "detailed"]) as Complexity[]) jobs.push({ name: basename(real, ".png"), image: { width: png.width, height: png.height, data: png.data }, complexity });
}

const server = await createServer({ server: { port: 0 }, logLevel: "silent" });
await server.listen();
const base = server.resolvedUrls!.local[0]!;
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const page = await browser.newPage();
page.on("pageerror", (e) => console.error("page error:", e.message));
await page.setViewport({ width: 2000, height: 1000 });
await page.goto(`${base}scripts/gallery/index.html`, { waitUntil: "load" });
await page.waitForFunction(() => typeof (window as never as { renderSheet?: unknown }).renderSheet === "function", { timeout: 30000 });

const summary: Array<Record<string, unknown>> = [];
for (const job of jobs) {
  const t0 = performance.now();
  const result = await convert({ image: job.image, complexity: job.complexity });
  const ms = Math.round(performance.now() - t0);
  const doc = result.document;
  const coloring = toColoringPage(doc, result.assets.geometry, { id: `${job.name}-${job.complexity}`, title: job.name });
  const shown = downscale(job.image, 700);
  const sourcePng = `data:image/png;base64,${encodePng(shown.width, shown.height, shown.data).toString("base64")}`;
  const sheet = await page.evaluate((j) => (window as never as { renderSheet: (j: unknown) => Promise<{ width: number; height: number; drawMs: number }> }).renderSheet(j), { title: job.name, page: coloring, sourcePng, panelWidth: 640 });
  await page.setViewport({ width: sheet.width, height: sheet.height });
  const el = await page.$("#sheet");
  const file = `${OUT}/${job.name}-${job.complexity}.jpg`;
  await el!.screenshot({ path: file, type: "jpeg", quality: 82 });
  const row = { name: job.name, complexity: job.complexity, source: `${job.image.width}x${job.image.height}`, ms, regions: doc.regions.length, colors: doc.palette.length, hitAgreement: doc.validation.metrics.hitAgreement, meanColorErrorDeltaE: doc.stats.meanColorErrorDeltaE, sameColorNeighbourFraction: doc.stats.sameColorNeighbourFraction, medianRegionPx: doc.validation.metrics.medianRegionPx, vertices: doc.stats.boundaryVertices, drawMs: Math.round(sheet.drawMs * 10) / 10, warnings: doc.validation.issues.map((i) => i.code).join(",") };
  summary.push(row);
  console.log(JSON.stringify(row));
}
writeFileSync(`${OUT}/gallery.json`, JSON.stringify(summary, null, 2));
await browser.close();
await server.close();
