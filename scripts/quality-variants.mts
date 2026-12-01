// Engine variants under comparison. "current" is today's engine, unmodified. Candidate techniques are added here only
// after the failure modes are established on real photos, and are always compared against "current".
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { convert } from "../src/conversion/engine.ts";
import type { SegmentInput } from "../src/conversion/types.ts";
import { decodePng, encodePng } from "./lib/png.mts";
import { TUNING } from "../src/conversion/profiles.ts";
import type { ConversionRequest, ConversionResult, ConvertOptions } from "../src/conversion/types.ts";

export interface Variant {
  describe: string;
  run(request: ConversionRequest, options: ConvertOptions): Promise<ConversionResult>;
}

/** Runs the engine with some tuning constants changed, then puts them back (variants never leak into each other). */
const withTuning = (overrides: Partial<typeof TUNING>): Variant["run"] => async (request, options) => {
  const saved = { ...TUNING };
  Object.assign(TUNING, overrides);
  try { return await convert(request, options); } finally { Object.assign(TUNING, saved); }
};

/** An external package (run in an isolated Python venv outside the repo) supplies the region map; everything after is the engine's. */
const PY = process.env.PROBE_PY ?? join(homedir(), "color-anything-probe-private/pkgs/venv/bin/python");
const external = (method: string, params: object | ((input: SegmentInput) => object)): Variant["run"] => (request, options) => {
  const segment = async (input: SegmentInput) => {
    const dir = mkdtempSync(join(tmpdir(), "seg-"));
    try {
      const rgba = new Uint8Array(input.width * input.height * 4);
      for (let i = 0; i < input.width * input.height; i++) rgba.set([input.rgb[i * 3]!, input.rgb[i * 3 + 1]!, input.rgb[i * 3 + 2]!, 255], i * 4);
      writeFileSync(join(dir, "in.png"), encodePng(input.width, input.height, rgba));
      const p = typeof params === "function" ? params(input) : params;
      execFileSync(PY, [new URL("./lib/segment_labels.py", import.meta.url).pathname, method, join(dir, "in.png"), join(dir, "out.png"), JSON.stringify(p)], { stdio: ["ignore", "ignore", "inherit"] });
      const png = decodePng(readFileSync(join(dir, "out.png")));
      return { labels: Int32Array.from({ length: input.width * input.height }, (_, i) => png.data[i * 4]! | (png.data[i * 4 + 1]! << 8)) };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  return convert(request, { ...options, segment });
};

export const VARIANTS: Record<string, Variant> = {
  current: { describe: "the shipped default engine (watershed-vtracer 2.0.0)", run: (request, options) => convert(request, options) },
  bal5: { describe: "palette balance 0.5", run: withTuning({ paletteBalance: 0.5 }) },
  bal8: { describe: "palette balance 0.8", run: withTuning({ paletteBalance: 0.8 }) },
  bal8_24: { describe: "balance 0.8, 24 colors", run: (request, options) => withTuning({ paletteBalance: 0.8 })({ ...request, options: { ...request.options, paletteSize: 24 } }, options) },
  slic: { describe: "the original engine (slic-ward 1.0.0)", run: (request, options) => convert({ ...request, options: { ...request.options, regionFormer: "slic" } }, options) },
  // Controls: the shipped cleanup at the same lower merge targets, to separate "protection" from "fewer regions".
  current_m2: { describe: "shipped cleanup, merge target 2.0x (control)", run: withTuning({ mergeTargetFactor: 2 }) },
  current_m15: { describe: "shipped cleanup, merge target 1.5x (control)", run: withTuning({ mergeTargetFactor: 1.5 }) },
  // H1: cleanup protects small regions on strong picture edges (same merge target: more regions survive).
  protect: { describe: "edge-protected cleanup", run: withTuning({ cleanupProtect: 1, cleanupMinProtect: 0.55 }) },
  // H1 at a matched budget: merge to a lower target so the final count stays near today's.
  protect_m2: { describe: "edge-protected cleanup, merge target 2.0x (count-matched)", run: withTuning({ cleanupProtect: 1, cleanupMinProtect: 0.55, mergeTargetFactor: 2 }) },
  protect_m15: { describe: "edge-protected cleanup, merge target 1.5x (count-matched)", run: withTuning({ cleanupProtect: 1, cleanupMinProtect: 0.55, mergeTargetFactor: 1.5 }) },
  // --- external packages as the region former ---
  vt_ws_192: { describe: "VTracer 1.0 watershed, cutout, detail 192", run: external("vtracer", { clustering: "watershed", watershed_detail: 192, hierarchical: "cutout", mode: "polygon", filter_speckle: 4 }) },
  vt_ws_256: { describe: "VTracer 1.0 watershed, cutout, detail 256", run: external("vtracer", { clustering: "watershed", watershed_detail: 256, hierarchical: "cutout", mode: "polygon", filter_speckle: 4 }) },
  vt_ws_320: { describe: "VTracer 1.0 watershed, cutout, detail 320", run: external("vtracer", { clustering: "watershed", watershed_detail: 320, hierarchical: "cutout", mode: "polygon", filter_speckle: 4 }) },
  vt_cc: { describe: "VTracer 1.0 color-cluster, cutout (speckle 4, layer 8)", run: external("vtracer", { clustering: "color-cluster", hierarchical: "cutout", mode: "polygon", filter_speckle: 4, color_precision: 5, layer_difference: 8 }) },
  felz: { describe: "scikit-image Felzenszwalb", run: external("felzenszwalb", { scale: 300, sigma: 1.2, min_size: 30 }) },
};
