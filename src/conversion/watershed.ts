/**
 * Region forming with VTracer's watershed clustering (MIT OR Apache-2.0, vendored WebAssembly build in src/vendor/vtracer).
 *
 * VTracer is asked to "vectorize" the working copy as flat polygons that do not overlap (cutout mode). Each polygon
 * becomes one region; the rest of the engine (palette, boundaries, labels, validation) is unchanged. The SVG is only a
 * transport format here: the polygons are rasterized straight back onto the pixel grid and thrown away.
 *
 * Deterministic: the same pixels and options give byte-identical SVG (checked against the native build), and the
 * rasterizer below has no floating-point ordering effects.
 */
import init, { initSync, vectorize_rgba } from "../vendor/vtracer/vtracer_wasm.js";
import type { SegmentInput } from "./types.js";

export interface WatershedOptions {
  /** How many regions to ask for. VTracer's own "detail" is searched until the picture yields about this many. */
  regions: number;
  /** Regions smaller than this many pixels are dropped by VTracer itself. */
  speckle: number;
}

/** VTracer's watershed detail range worth searching (below ~64 almost nothing is left; above ~512 nothing changes). */
const DETAIL_MIN = 64;
const DETAIL_MAX = 512;

let ready: Promise<void> | undefined;

/** Loads the WebAssembly module once (fetch in a browser/worker, the file itself under Node). */
export function loadWatershed(): Promise<void> {
  ready ??= (async () => {
    const url = new URL("../vendor/vtracer/vtracer_wasm_bg.wasm", import.meta.url);
    if (url.protocol === "file:") {
      const { readFile } = await import(/* @vite-ignore */ "node:fs/promises");
      initSync({ module: await readFile(url) });
    } else {
      await init({ module_or_path: url });
    }
  })().catch((error) => {
    ready = undefined; // a failed load (offline, blocked) may be retried
    throw error;
  });
  return ready;
}

/** Segments the working copy. Returns one label per pixel; labels are 1..n and every pixel has one. */
export async function watershedSegment(input: SegmentInput, options: WatershedOptions): Promise<{ labels: Int32Array }> {
  await loadWatershed();
  const { width, height, rgb } = input;
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, n = width * height; i < n; i++) {
    rgba[i * 4] = rgb[i * 3]!;
    rgba[i * 4 + 1] = rgb[i * 3 + 1]!;
    rgba[i * 4 + 2] = rgb[i * 3 + 2]!;
    rgba[i * 4 + 3] = 255;
  }
  const run = (detail: number) =>
    vectorize_rgba(rgba, width, height, { clustering: "watershed", hierarchical: "cutout", mode: "polygon", watershedDetail: detail, filterSpeckle: options.speckle });
  const count = (svg: string) => svg.split("<path").length - 1;
  // Detail → region count is steep and picture-dependent (a dark photo needs far more detail than a bright one to get
  // the same number of regions), so search for the smallest detail that reaches the requested count.
  let lo = DETAIL_MIN;
  let hi = DETAIL_MAX;
  let best = run(hi);
  if (count(best) > options.regions) {
    while (hi - lo > 4) {
      const mid = (lo + hi) >> 1;
      const svg = run(mid);
      if (count(svg) >= options.regions) (hi = mid, best = svg);
      else lo = mid;
    }
  }
  const svg = best;
  return { labels: svgToLabels(svg, width, height) };
}

/** Tokens of an SVG path made only of straight segments (what VTracer's polygon mode writes). */
function* tokens(d: string): Generator<string | number> {
  const re = /([MmLlHhVvZz])|(-?\d*\.?\d+(?:e-?\d+)?)/g;
  for (let m = re.exec(d); m; m = re.exec(d)) yield m[1] ?? Number(m[2]);
}

/** The closed sub-paths of a path, as flat [x0, y0, x1, y1, ...] arrays. */
export function rings(d: string): number[][] {
  const out: number[][] = [];
  let cur: number[] = [];
  let x = 0;
  let y = 0;
  let cmd = "";
  let nums: number[] = [];
  const flush = () => {
    if (cur.length >= 6) out.push(cur);
    cur = [];
  };
  const need: Record<string, number> = { M: 2, m: 2, L: 2, l: 2, H: 1, h: 1, V: 1, v: 1 };
  for (const t of tokens(d)) {
    if (typeof t === "string") {
      if (t === "Z" || t === "z") {
        flush();
        cmd = "";
      } else {
        if (t === "M" || t === "m") flush();
        cmd = t;
        nums = [];
      }
      continue;
    }
    nums.push(t);
    if (cmd && nums.length === need[cmd]) {
      const n = nums;
      if (cmd === "M" || cmd === "L") (x = n[0]!, y = n[1]!);
      else if (cmd === "m" || cmd === "l") (x += n[0]!, y += n[1]!);
      else if (cmd === "H") x = n[0]!;
      else if (cmd === "h") x += n[0]!;
      else if (cmd === "V") y = n[0]!;
      else y += n[0]!;
      cur.push(x, y);
      nums = [];
      if (cmd === "M") cmd = "L";
      else if (cmd === "m") cmd = "l";
    }
  }
  flush();
  return out;
}

/**
 * Paints each <path> of the SVG onto a label image (even-odd fill, sampled at pixel centers). Pixels no polygon covers
 * (rounding gaps between neighbours) take the label of the nearest covered pixel, so the result has no unlabeled holes.
 */
export function svgToLabels(svg: string, width: number, height: number): Int32Array {
  const labels = new Int32Array(width * height); // 0 = not covered yet
  let count = 0;
  for (const m of svg.matchAll(/<path\b([^>]*)>/g)) {
    const attrs = m[1]!;
    const d = /\bd="([^"]*)"/.exec(attrs)?.[1];
    if (!d) continue;
    const t = /translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*\)/.exec(attrs);
    const dx = t ? Number(t[1]) : 0;
    const dy = t ? Number(t[2]) : 0;
    count++;
    const crossings = new Map<number, number[]>();
    for (const ring of rings(d)) {
      const n = ring.length / 2;
      for (let i = 0; i < n; i++) {
        const x0 = ring[i * 2]! + dx;
        const y0 = ring[i * 2 + 1]! + dy;
        const j = (i + 1) % n;
        const x1 = ring[j * 2]! + dx;
        const y1 = ring[j * 2 + 1]! + dy;
        if (y0 === y1) continue;
        // Rows whose center (row + 0.5) lies in [min, max).
        const top = Math.max(0, Math.ceil(Math.min(y0, y1) - 0.5));
        const bottom = Math.min(height - 1, Math.ceil(Math.max(y0, y1) - 0.5) - 1);
        for (let row = top; row <= bottom; row++) {
          const x = x0 + ((row + 0.5 - y0) * (x1 - x0)) / (y1 - y0);
          const list = crossings.get(row);
          if (list) list.push(x);
          else crossings.set(row, [x]);
        }
      }
    }
    for (const [row, xs] of crossings) {
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const from = Math.max(0, Math.ceil(xs[k]! - 0.5));
        const to = Math.min(width, Math.ceil(xs[k + 1]! - 0.5));
        labels.fill(count, row * width + from, row * width + Math.max(from, to));
      }
    }
  }
  if (count === 0) labels.fill(1);
  else fillGaps(labels, width, height);
  return labels;
}

/** Gives every unlabeled pixel the label of the nearest labeled one (breadth-first, row-major tie-breaks: deterministic). */
function fillGaps(labels: Int32Array, width: number, height: number): void {
  let frontier: number[] = [];
  for (let p = 0; p < labels.length; p++) if (labels[p] === 0) frontier.push(p);
  if (frontier.length === 0) return;
  // Start from the unlabeled pixels that touch a labeled one.
  while (frontier.length) {
    const next: number[] = [];
    const assigned: [number, number][] = [];
    for (const p of frontier) {
      const x = p % width;
      const y = (p - x) / width;
      const l = (x > 0 ? labels[p - 1]! : 0) || (x < width - 1 ? labels[p + 1]! : 0) || (y > 0 ? labels[p - width]! : 0) || (y < height - 1 ? labels[p + width]! : 0);
      if (l) assigned.push([p, l]);
      else next.push(p);
    }
    if (assigned.length === 0) break; // nothing is labeled anywhere near (cannot happen once count > 0)
    for (const [p, l] of assigned) labels[p] = l;
    frontier = next;
  }
}
