/**
 * Value studies: the picture in a chosen, small number of greys (3, 5 or 7), the way an artist blocks in light and shade.
 * Each unbroken area of one grey is one region, numbered from 1 (darkest). With so few steps, smooth shading becomes a
 * few broad shapes instead of the ring after ring a many-color palette makes of it.
 *
 * Deterministic, like the rest of the engine: no randomness, fixed iteration order.
 */
import { labToRgb, toHex } from "./color.js";
import type { Context } from "./context.js";
import { cleanup, consolidate } from "./merge.js";
import { regionMeans } from "./raster.js";
import { connectedComponents } from "./slic.js";
import type { Complexity, DocumentPaletteEntry, ImageSource, ShadeChoice } from "./types.js";

export interface ValueProfile {
  /** Longest side of the working copy: more than the color pages use, so edges stay smooth and thin shapes survive. */
  longSide: number;
  /** How much texture is smoothed away before choosing greys (Gaussian sigma, working pixels). */
  blur: number;
  minAreaFraction: number;
}

export const VALUE_PROFILES: Record<Complexity, ValueProfile> = {
  simple: { longSide: 360, blur: 2.4, minAreaFraction: 0.0012 },
  standard: { longSide: 520, blur: 1.6, minAreaFraction: 0.0004 },
  detailed: { longSide: 720, blur: 1, minAreaFraction: 0.00016 },
};

/** Drawings are worked far larger, so a pen line stays a line. No smoothing: every stroke is meant. */
export const LINE_PROFILES: Record<Complexity, ValueProfile> = {
  simple: { longSide: 700, blur: 0, minAreaFraction: 0.00012 },
  standard: { longSide: 1000, blur: 0, minAreaFraction: 0.00005 },
  detailed: { longSide: 1300, blur: 0, minAreaFraction: 0.00003 },
};

/**
 * Whether a picture looks like a drawing rather than a photo or painting: mostly bare paper, some dark ink, and almost
 * nothing in between. Used to suggest "lines"; the person can always choose otherwise.
 */
export function looksLikeLineArt(image: ImageSource): boolean {
  const { data, width, height } = image;
  const step = Math.max(1, Math.floor((width * height) / 40000));
  let paper = 0;
  let ink = 0;
  let between = 0;
  let n = 0;
  for (let p = 0; p < width * height; p += step) {
    const a = data[p * 4 + 3]! / 255;
    const v = ((0.299 * data[p * 4]! + 0.587 * data[p * 4 + 1]! + 0.114 * data[p * 4 + 2]!) * a) / 255 + (1 - a);
    n++;
    if (v > 0.82) paper++;
    else if (v < 0.35) ink++;
    else between++;
  }
  return paper / n > 0.7 && ink / n > 0.004 && between / n < 0.08;
}

/** Greys closer than this (CIELAB lightness) can't be told apart, so a picture without the range gets fewer. */
const MIN_STEP = 7;

function blurred(lab: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 2.5));
  const kernel = Array.from({ length: radius * 2 + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)));
  const total = kernel.reduce((s, v) => s + v, 0);
  const pass = (src: Float32Array, dx: number, dy: number) => {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) {
          const xx = Math.min(w - 1, Math.max(0, x + k * dx));
          const yy = Math.min(h - 1, Math.max(0, y + k * dy));
          sum += src[yy * w + xx]! * kernel[k + radius]!;
        }
        out[y * w + x] = sum / total;
      }
    }
    return out;
  };
  const L = new Float32Array(w * h);
  for (let i = 0; i < L.length; i++) L[i] = lab[i * 3]!;
  return pass(pass(L, 1, 0), 0, 1);
}

/** The greys, darkest first: 1-D k-means over lightness, started evenly across the picture's own range. */
export function chooseTones(L: Float32Array, count: number): number[] {
  const bins = new Float64Array(201);
  for (let i = 0; i < L.length; i++) bins[Math.max(0, Math.min(200, Math.round(L[i]! * 2)))]!++;
  const at = (fraction: number) => {
    let seen = 0;
    for (let b = 0; b <= 200; b++) if ((seen += bins[b]!) >= fraction * L.length) return b / 2;
    return 100;
  };
  const lo = at(0.01);
  const hi = at(0.99);
  let tones = Array.from({ length: count }, (_, i) => lo + ((hi - lo) * i) / (count - 1));
  for (let iteration = 0; iteration < 40; iteration++) {
    const sum = new Float64Array(count);
    const n = new Float64Array(count);
    for (let b = 0; b <= 200; b++) {
      if (!bins[b]) continue;
      const t = nearest(tones, b / 2);
      sum[t]! += (b / 2) * bins[b]!;
      n[t]! += bins[b]!;
    }
    tones = tones.map((v, i) => (n[i] ? sum[i]! / n[i]! : v));
  }
  const apart: number[] = [];
  for (const t of [...tones].sort((a, b) => a - b)) if (!apart.length || t - apart[apart.length - 1]! >= MIN_STEP) apart.push(t);
  // A very light top value is the paper: leave it white.
  if (apart[apart.length - 1]! >= 92) apart[apart.length - 1] = 100;
  return apart;
}

function nearest(tones: readonly number[], v: number): number {
  let best = 0;
  for (let t = 1; t < tones.length; t++) if (Math.abs(v - tones[t]!) < Math.abs(v - tones[best]!)) best = t;
  return best;
}

/** Ink and paper: ink is anything clearly darker than the paper, thickened by a pixel so its outlines can't collapse. */
function inkAndPaper(L: Float32Array, w: number, h: number): Int32Array {
  const sorted = Float32Array.from(L).sort();
  const dark = sorted[Math.floor(sorted.length * 0.005)]!;
  const light = sorted[Math.floor(sorted.length * 0.95)]!;
  const limit = dark + (light - dark) * 0.65;
  const out = new Int32Array(w * h).fill(1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (L[y * w + x]! >= limit) continue;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) out[yy * w + xx] = 0;
    }
  }
  return out;
}

/** Each pixel takes the grey most of its neighbours have, which removes hairline bands and ragged edges. */
function majority(labels: Int32Array, w: number, h: number, tones: number): Int32Array {
  const out = new Int32Array(w * h);
  const count = new Int32Array(tones);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      count.fill(0);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < w && yy < h) count[labels[yy * w + xx]!]!++;
        }
      }
      let best = labels[y * w + x]!;
      for (let t = 0; t < tones; t++) if (count[t]! > count[best]!) best = t;
      out[y * w + x] = best;
    }
  }
  return out;
}

export interface ValueRegions {
  labels: Int32Array;
  n: number;
  regionPalette: Int32Array;
  area: Float64Array;
  palette: DocumentPaletteEntry[];
  meanDeltaE: number;
  absorbed: number;
  joined: number;
  superpixels: number;
}

export async function valueRegions(
  labRaw: Float32Array,
  grad: Float32Array,
  w: number,
  h: number,
  options: { values: ShadeChoice; blur: number; minArea: number; minRadius: number },
  ctx: Context,
): Promise<ValueRegions> {
  const { L, tones } = await ctx.run(
    "quantize",
    () => {
      if (options.values === "lines") return { L: Float32Array.from({ length: w * h }, (_, i) => labRaw[i * 3]!), tones: [0, 100] };
      const L = blurred(labRaw, w, h, options.blur);
      return { L, tones: chooseTones(L, options.values) };
    },
    (r) => ({ colors: r.tones.length }),
  );

  // The picture as the greys alone: what "nearest neighbour" means from here on.
  const flat = new Float32Array(w * h * 3);
  const sp = await ctx.run(
    "segment",
    () => {
      let map: Int32Array;
      if (options.values === "lines") map = inkAndPaper(L, w, h);
      else {
        map = Int32Array.from(L, (v) => nearest(tones, v));
        map = majority(majority(map, w, h, tones.length), w, h, tones.length);
      }
      for (let i = 0; i < map.length; i++) flat[i * 3] = tones[map[i]!]!;
      return connectedComponents(map, w, h);
    },
    (s) => ({ superpixels: s.count }),
  );

  const cleaned = await ctx.run("cleanup", () => cleanup(sp.labels, w, h, flat, grad, sp.count, { minArea: options.minArea, minRadius: options.minRadius }, ctx), (c) => ({ regions: c.count, absorbed: c.absorbed }));

  return ctx.run(
    "assign",
    async () => {
      // A region's grey is that of most of it (it may have absorbed specks of others); then equal neighbours are one.
      const own = await regionMeans(cleaned.labels, flat, cleaned.count, ctx);
      const tone = Int32Array.from({ length: cleaned.count }, (_, r) => nearest(tones, own.mean[r * 3]!) + 1);
      const joined = await consolidate(cleaned.labels, w, h, flat, grad, cleaned.count, tone, Infinity, 0, ctx);
      const stats = await regionMeans(joined.labels, labRaw, joined.count, ctx);

      const used = [...new Set(joined.regionPalette)].sort((a, b) => a - b);
      const id = new Map(used.map((t, i) => [t, i + 1]));
      const regionPalette = Int32Array.from(joined.regionPalette, (t) => id.get(t)!);
      const palette = used.map((t, i) => {
        const rgb = labToRgb(tones[t - 1]!, 0, 0);
        return { id: i + 1, hex: toHex(rgb), name: `${Math.round((1 - rgb[0] / 255) * 100)}% black`, totalRegions: regionPalette.filter((p) => p === i + 1).length };
      });
      let error = 0;
      let total = 0;
      for (let r = 0; r < joined.count; r++) {
        error += Math.abs(stats.mean[r * 3]! - tones[used[regionPalette[r]! - 1]! - 1]!) * stats.area[r]!;
        total += stats.area[r]!;
      }
      return { labels: joined.labels, n: joined.count, regionPalette, area: stats.area, palette, meanDeltaE: error / Math.max(1, total), absorbed: cleaned.absorbed, joined: joined.joined, superpixels: sp.count };
    },
    (c) => ({ colors: c.palette.length, regions: c.n, joined: c.joined }),
  );
}
