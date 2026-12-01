// Conversion quality probe on PRIVATE photos. Nothing leaves the machine and nothing is written into the repository.
//   node --import tsx scripts/quality-probe.mts <photos-dir> [output-dir] [--variants current] [--only p03]
// Photos are known only by private ids (p01, p02, ...); the id→filename map is written to the private output folder only.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve, sep, extname } from "node:path";
import puppeteer from "puppeteer-core";
import { createServer } from "vite";
import { blobSurvives, boundaryJustification, findBlobs, percentiles, regionBudget, regionShapes, subjectProxy, type Mask } from "../src/conversion/analysis.ts";
import { toColoringPage } from "../src/conversion/adapter.ts";
import { decodeRegionMap } from "../src/conversion/assets.ts";
import { convert } from "../src/conversion/engine.ts";
import { regionMeans } from "../src/conversion/raster.ts";
import type { Complexity, ConversionResult, TraceData } from "../src/conversion/types.ts";
import type { ColoringPage } from "../src/engine/types.ts";
import { decodePng, encodePng } from "./lib/png.mts";
import { VARIANTS } from "./quality-variants.mts";

const REPO = realpathSync(new URL("..", import.meta.url).pathname);
const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const positional = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1]!.startsWith("--")));
const inDir = positional[0];
if (!inDir) throw new Error("usage: quality-probe.mts <photos-dir> [output-dir]");
const outDir = resolve(positional[1] ?? join(homedir(), "color-anything-probe-private"));
const insideRepo = (p: string) => { const r = existsSync(p) ? realpathSync(p) : resolve(p); return r === REPO || r.startsWith(REPO + sep); };
if (insideRepo(resolve(inDir)) || insideRepo(outDir)) throw new Error("Refusing: photos and probe output must live outside the repository (privacy).");
mkdirSync(outDir, { recursive: true });
const variantNames = (flag("variants") ?? "current").split(",");
const levels = (flag("levels") ?? "simple,standard,detailed").split(",") as Complexity[];

const files = readdirSync(inDir).filter((f) => /\.(jpe?g|png|heic|webp|tiff?)$/i.test(f)).sort();
const only = flag("only");
const photos = files.map((f, i) => ({ id: `p${String(i + 1).padStart(2, "0")}`, file: f })).filter((p) => !only || p.id === only);
writeFileSync(join(outDir, "index.json"), JSON.stringify(Object.fromEntries(photos.map((p) => [p.id, p.file])), null, 2));
console.log(`${photos.length} photos → private ids ${photos.map((p) => p.id).join(", ")}  (outputs: ${outDir})`);

const tmp = mkdtempSync(join(tmpdir(), "probe-"));
const server = await createServer({ server: { port: 0 }, logLevel: "silent" });
await server.listen();
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const page = await browser.newPage();
await page.goto(`${server.resolvedUrls!.local[0]}scripts/gallery/probe.html`, { waitUntil: "load" });
await page.waitForFunction(() => typeof (window as never as { renderProbe?: unknown }).renderProbe === "function", { timeout: 30000 });

const HEAT = ["#2b3a8f", "#2f6fb0", "#3fa6b5", "#7cc48a", "#d6d86b", "#f0b34a", "#e8743c", "#c42f2f"].map((hex, i) => ({ id: i + 1, hex, name: `bucket ${i + 1}`, totalRegions: 0 }));
/** The same page with every region coloured by its size, small = hot, so the region budget can be *seen*. */
function heatPage(p: ColoringPage, scale: number): ColoringPage {
  const px = p.regions.map((r) => r.area / (scale * scale));
  const lo = Math.log(Math.max(8, Math.min(...px)));
  const hi = Math.log(Math.max(...px));
  return { ...p, palette: HEAT, regions: p.regions.map((r, i) => ({ ...r, paletteId: 8 - Math.min(7, Math.floor(((Math.log(Math.max(8, px[i]!)) - lo) / (hi - lo || 1)) * 8)) })) };
}
const downscaleRgba = (d: Uint8Array, w: number, h: number, max: number) => { const k = Math.min(1, max / Math.max(w, h)); const nw = Math.round(w * k), nh = Math.round(h * k); const o = new Uint8Array(nw * nh * 4); for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) for (let c = 0; c < 4; c++) o[(y * nw + x) * 4 + c] = d[(Math.floor(y / k) * w + Math.floor(x / k)) * 4 + c]!; return { w: nw, h: nh, d: o }; };
const dataUrl = (w: number, h: number, d: Uint8Array) => `data:image/png;base64,${encodePng(w, h, d).toString("base64")}`;

const summary: any[] = [];
for (const photo of photos) {
  // Decode privately with macOS ImageIO (applies the photo's real orientation, HEIC included) into a temp PNG, deleted at the end.
  const src = join(inDir, photo.file);
  const png = join(tmp, `${photo.id}.png`);
  execFileSync("swift", [new URL("./lib/decode-photo.swift", import.meta.url).pathname, src, png, "2400"], { stdio: ["ignore", "ignore", "inherit"] });
  const dec = decodePng(readFileSync(png));
  const orientation = 1; // already upright
  const convertedOrientation = 1;
  const image = { width: dec.width, height: dec.height, data: dec.data };
  const row: any = { id: photo.id, source: `${dec.width}x${dec.height}`, exifOrientation: orientation, pngOrientation: convertedOrientation, runs: {} };
  mkdirSync(join(outDir, photo.id), { recursive: true });

  for (const variantName of variantNames) {
    const variant = VARIANTS[variantName];
    if (!variant) throw new Error(`unknown variant ${variantName}`);
    for (const level of levels) {
      const traces: Partial<Record<string, TraceData>> = {};
      const t0 = performance.now();
      let result: ConversionResult;
      try {
        result = await variant.run({ image, complexity: level }, { trace: (name, data) => { traces[name] = data; } });
      } catch (e: any) { row.runs[`${variantName}/${level}`] = { error: `${e.code ?? "error"}: ${e.message}` }; continue; }
      const ms = performance.now() - t0;
      const doc = result.document;
      const rz = traces.resize!;
      const w = doc.processing.width, h = doc.processing.height;
      const mask: Mask = subjectProxy(rz.labSmooth!, rz.gradient!, w, h, 0.3);
      const final = decodeRegionMap(result.assets.regionMap);
      const labels = Int32Array.from(final.ids, (v) => v - 1);
      const n = doc.regions.length;
      const shapes = regionShapes(labels, w, h, n);
      const budget = regionBudget(shapes, mask, n);
      const stages = Object.fromEntries((["segment", "merge", "cleanup", "assign"] as const).map((s) => { const t = traces[s]!; const sh = regionShapes(t.labels!, w, h, t.count!); const b = regionBudget(sh, mask, t.count!); return [s, { regions: t.count, subjectShare: Math.round((b.subjectRegions / t.count!) * 100) / 100, densityRatio: Math.round(b.densityRatio * 100) / 100 }]; }));
      const bAll = boundaryJustification(labels, rz.gradient!, w, h);
      const bSub = boundaryJustification(labels, rz.gradient!, w, h, 1.5, 4, { data: mask.data, want: 1 });
      const bBg = boundaryJustification(labels, rz.gradient!, w, h, 1.5, 4, { data: mask.data, want: 0 });
      const means = (await regionMeans(labels, rz.labRaw!, n)).mean;
      const blobs = findBlobs(rz.labRaw!, w, h);
      const surv = blobs.map((b) => ({ b, ok: blobSurvives(b, labels, means, w, h), subject: mask.data[b.y * w + b.x] === 1 }));
      const frac = (xs: typeof surv) => (xs.length ? Math.round((xs.filter((s) => s.ok).length / xs.length) * 100) / 100 : null);
      const scale = doc.page.scale;
      const minPx = doc.settings.minimumRegionArea / (scale * scale);
      const areaPage = doc.regions.map((r) => r.area);
      const [a10, a50, a90] = percentiles(areaPage, [0.1, 0.5, 0.9]);
      const fitPx = 358 / 1000; // page units -> screen pixels on a 390 px phone at fit zoom
      const run = {
        ms: Math.round(ms), regions: n, colors: doc.palette.length, minRegionAreaPx: Math.round(minPx),
        stages, subjectFraction: Math.round(mask.fraction * 100) / 100,
        budget: { subjectRegions: budget.subjectRegions, backgroundRegions: budget.backgroundRegions, densityRatio: Math.round(budget.densityRatio * 100) / 100 },
        regionAreaPageUnits: { p10: Math.round(a10!), median: Math.round(a50!), p90: Math.round(a90!) },
        slivers: { elongatedOver4: shapes.elongation.filter((e) => e > 4).length, fraction: Math.round((shapes.elongation.filter((e) => e > 4).length / n) * 100) / 100 },
        tinyUnder1_5xMin: Math.round((Array.from(shapes.area).filter((a) => a < 1.5 * minPx).length / n) * 100) / 100,
        needZoomAtFit: Math.round((doc.regions.filter((r) => r.clearance * fitPx < 6).length / n) * 100) / 100,
        boundaries: { weakAll: Math.round(bAll.weakFraction * 100) / 100, weakSubject: Math.round(bSub.weakFraction * 100) / 100, weakBackground: Math.round(bBg.weakFraction * 100) / 100, strongAll: Math.round(bAll.strongFraction * 100) / 100 },
        features: { found: blobs.length, survivedAll: frac(surv), survivedSubject: frac(surv.filter((s) => s.subject)), survivedBackground: frac(surv.filter((s) => !s.subject)), strongestLost: surv.filter((s) => !s.ok).slice(0, 5).map((s) => ({ contrast: Math.round(s.b.contrast), subject: s.subject })) },
        sameColorNeighbourFraction: doc.stats.sameColorNeighbourFraction, meanColorErrorDeltaE: doc.stats.meanColorErrorDeltaE,
      };
      row.runs[`${variantName}/${level}`] = run;

      // The sheet (private)
      const colored = toColoringPage(doc, result.assets.geometry, { id: `${photo.id}-${level}`, title: photo.id });
      const sh = downscaleRgba(dec.data, dec.width, dec.height, 700);
      const srcPng = dataUrl(sh.w, sh.h, sh.d);
      const maskRgba = new Uint8Array(w * h * 4);
      for (let i = 0; i < w * h; i++) maskRgba.set(mask.data[i] ? [255, 220, 60, 255] : [0, 0, 0, 0], i * 4);
      const sheet = await page.evaluate((j: any) => (window as any).renderProbe(j), { page: colored, heat: heatPage(colored, scale), sourcePng: srcPng, maskPng: dataUrl(w, h, maskRgba), panelWidth: 420, caption: `${photo.id}  ${variantName}/${level}  ${n} regions  ${doc.palette.length} colors  subject-proxy density ratio ${run.budget.densityRatio}` });
      await page.setViewport({ width: sheet.width, height: sheet.height });
      await (await page.$("#sheet"))!.screenshot({ path: join(outDir, photo.id, `${variantName}-${level}.jpg`), type: "jpeg", quality: 85 });
    }
  }
  writeFileSync(join(outDir, photo.id, "analysis.json"), JSON.stringify(row, null, 2));
  summary.push(row);
  // stdout carries ids and numbers only.
  for (const [k, r] of Object.entries<any>(row.runs)) console.log(`${photo.id} ${k.padEnd(18)} ${r.error ?? `${String(r.regions).padStart(5)} regions | subject ${r.budget.subjectRegions}/${r.budget.backgroundRegions} bg (ratio ${r.budget.densityRatio}) | weak boundaries ${r.boundaries.weakAll} (subj ${r.boundaries.weakSubject}, bg ${r.boundaries.weakBackground}) | slivers ${r.slivers.fraction} | features kept ${r.features.survivedAll} of ${r.features.found} | needs zoom ${r.needZoomAtFit}`}`);
}
writeFileSync(join(outDir, "summary.json"), JSON.stringify(summary, null, 2));
await browser.close();
await server.close();
rmSync(tmp, { recursive: true, force: true });
process.exit(0);
