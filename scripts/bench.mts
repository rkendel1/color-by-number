// Conversion time and memory across source sizes and complexity profiles.
// Usage: node --expose-gc --import tsx scripts/bench.mts        Writes docs/conversion/benchmarks.json
import { writeFileSync } from "node:fs";
import { convert } from "../src/conversion/engine.ts";
import { fixture } from "../src/conversion/fixtures/synthetic.ts";
import type { Complexity, ConversionResult, ImageSource, Stage } from "../src/conversion/types.ts";

const gc = (globalThis as { gc?: () => void }).gc;
if (!gc) throw new Error("run with --expose-gc");

/** Nearest-neighbour upscale of a fixture to a camera-like size (the work after "resize" is independent of source size). */
function scaled(src: ImageSource, w: number, h: number): ImageSource {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(src.height - 1, Math.floor((y * src.height) / h));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(src.width - 1, Math.floor((x * src.width) / w));
      data.set(src.data.subarray((sy * src.width + sx) * 4, (sy * src.width + sx) * 4 + 4), (y * w + x) * 4);
    }
  }
  return { width: w, height: h, data };
}

const mb = (n: number) => Math.round((n / 1e6) * 10) / 10;
const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]!;
const sizes: Array<[string, number, number]> = [["0.3 MP", 640, 480], ["2 MP", 1600, 1200], ["12 MP", 4032, 3024]];
const levels: Complexity[] = ["simple", "standard", "detailed"];
const subjects = ["landscape", "flowers", "building"];
const REPS = 3;
const rows: any[] = [];
const stageTotals: Partial<Record<Stage, number[]>> = {};

for (const subject of subjects) {
  const base = fixture(subject).image;
  for (const [label, w, h] of sizes) {
    const image = scaled(base, w, h);
    for (const complexity of levels) {
      const times: number[] = [];
      const peaks: number[] = [];
      let last: ConversionResult | undefined;
      for (let rep = 0; rep < REPS; rep++) {
        gc();
        await new Promise((r) => setTimeout(r, 20));
        const baseline = process.memoryUsage();
        let peakRss = baseline.rss;
        let peakHeap = baseline.heapUsed + baseline.arrayBuffers;
        const sample = () => {
          const m = process.memoryUsage();
          peakRss = Math.max(peakRss, m.rss);
          peakHeap = Math.max(peakHeap, m.heapUsed + m.arrayBuffers);
        };
        const timer = setInterval(sample, 4);
        const t0 = performance.now();
        last = await convert({ image, complexity }, { onStage: sample });
        times.push(performance.now() - t0);
        clearInterval(timer);
        sample();
        peaks.push(peakHeap - (baseline.heapUsed + baseline.arrayBuffers));
        if (rep === 0 && subject === "flowers" && label === "2 MP") for (const [stage, ms] of Object.entries(last.timings)) (stageTotals[stage as Stage] ??= []).push(ms!);
      }
      rows.push({
        subject, source: `${label} (${w}x${h})`, complexity, medianMs: Math.round(median(times)), minMs: Math.round(Math.min(...times)), maxMs: Math.round(Math.max(...times)),
        regions: last!.document.regions.length, colors: last!.document.palette.length, sourceMB: mb(image.data.length), peakExtraMB: mb(Math.max(...peaks)),
        documentKB: Math.round(JSON.stringify(last!.document).length / 1000), assetKB: Math.round((last!.assets.geometry.length + last!.assets.regionMap.length) / 1000),
      });
      const r = rows.at(-1);
      console.log(`${subject.padEnd(10)} ${r.source.padEnd(18)} ${complexity.padEnd(9)} ${String(r.medianMs).padStart(5)} ms  regions ${String(r.regions).padStart(5)}  peak +${r.peakExtraMB} MB (source ${r.sourceMB} MB)  doc ${r.documentKB} KB  assets ${r.assetKB} KB`);
    }
  }
}
const stageBreakdown: Record<string, Record<string, number>> = {};
for (const complexity of levels) {
  gc();
  const r = await convert({ image: scaled(fixture("flowers").image, 1600, 1200), complexity });
  stageBreakdown[complexity] = Object.fromEntries(Object.entries(r.timings).map(([k, v]) => [k, Math.round(v!)]));
  console.log(`stage ms (flowers 2 MP, ${complexity}):`, JSON.stringify(stageBreakdown[complexity]));
}
writeFileSync(new URL("../docs/conversion/benchmarks.json", import.meta.url), JSON.stringify({ node: process.version, platform: `${process.platform}/${process.arch}`, reps: REPS, rows, stageBreakdown }, null, 2));
