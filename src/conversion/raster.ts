import type { Context } from "./context.js";

const INF = 1e20;

/** Exact squared Euclidean distance transform of a grid (Felzenszwalb & Huttenlocher), in place. */
function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    while (s <= z[k]!) {
      k--;
      s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++;
    d[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!;
  }
}

/**
 * For every pixel, the distance (in pixels) to the nearest pixel that touches a different region or the image edge.
 * Boundary pixels are 0. The radius of the largest circle that fits around a pixel inside its region is this + 0.5.
 */
export function boundaryDistance(labels: Int32Array, w: number, h: number): Float32Array {
  const g = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const l = labels[p]!;
      const edge = x === 0 || y === 0 || x === w - 1 || y === h - 1 || labels[p - 1] !== l || labels[p + 1] !== l || labels[p - w] !== l || labels[p + w] !== l;
      g[p] = edge ? 0 : INF;
    }
  }
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = g[y * w + x]!;
    edt1d(f, h, d, v, z);
    for (let y = 0; y < h; y++) g[y * w + x] = d[y]!;
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = g[y * w + x]!;
    edt1d(f, w, d, v, z);
    for (let x = 0; x < w; x++) g[y * w + x] = d[x]!;
  }
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = Math.sqrt(g[i]!);
  return out;
}

export interface LabelPoint {
  /** Pixel coordinates of the chosen pixel's centre. */
  x: number;
  y: number;
  /** Radius in pixels of the largest circle around the point that stays inside the region. */
  radius: number;
}

/**
 * The pole of inaccessibility of every region: the pixel farthest from any boundary. Ties go to the one closest to the
 * middle of the tied pixels, so a label sits in the heart of a wide area rather than at an arbitrary end of it.
 */
export function labelPoints(labels: Int32Array, dist: Float32Array, w: number, h: number, n: number): LabelPoint[] {
  const best = new Float32Array(n).fill(-1);
  for (let p = 0; p < labels.length; p++) if (dist[p]! > best[labels[p]!]!) best[labels[p]!] = dist[p]!;
  const sx = new Float64Array(n);
  const sy = new Float64Array(n);
  const cnt = new Int32Array(n);
  for (let p = 0; p < labels.length; p++) {
    const l = labels[p]!;
    if (dist[p]! >= best[l]! - 1e-6) {
      sx[l]! += p % w;
      sy[l]! += Math.floor(p / w);
      cnt[l]!++;
    }
  }
  const pick = new Float64Array(n).fill(Infinity);
  const out: LabelPoint[] = Array.from({ length: n }, () => ({ x: 0, y: 0, radius: 0 }));
  for (let p = 0; p < labels.length; p++) {
    const l = labels[p]!;
    if (dist[p]! < best[l]! - 1e-6) continue;
    const x = p % w;
    const y = Math.floor(p / w);
    const d = (x - sx[l]! / cnt[l]!) ** 2 + (y - sy[l]! / cnt[l]!) ** 2;
    if (d < pick[l]!) {
      pick[l] = d;
      out[l] = { x: x + 0.5, y: y + 0.5, radius: best[l]! + 0.5 };
    }
  }
  return out;
}

/** How many separate 4-connected pieces each region has (1 for every valid region). */
export function pieceCounts(labels: Int32Array, w: number, h: number, n: number): Int32Array {
  const pieces = new Int32Array(n);
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  for (let s = 0; s < w * h; s++) {
    if (seen[s]) continue;
    const l = labels[s]!;
    pieces[l]!++;
    let top = 0;
    stack[top++] = s;
    seen[s] = 1;
    while (top > 0) {
      const p = stack[--top]!;
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0 && !seen[p - 1] && labels[p - 1] === l) (seen[p - 1] = 1), (stack[top++] = p - 1);
      if (x < w - 1 && !seen[p + 1] && labels[p + 1] === l) (seen[p + 1] = 1), (stack[top++] = p + 1);
      if (y > 0 && !seen[p - w] && labels[p - w] === l) (seen[p - w] = 1), (stack[top++] = p - w);
      if (y < h - 1 && !seen[p + w] && labels[p + w] === l) (seen[p + w] = 1), (stack[top++] = p + w);
    }
  }
  return pieces;
}

/** Renumbers labels to 0..n-1 in order of first appearance (raster order), so ids never depend on merge history. */
export function compact(labels: Int32Array, mapping?: Int32Array): { labels: Int32Array; count: number } {
  const next = new Map<number, number>();
  const out = new Int32Array(labels.length);
  for (let p = 0; p < labels.length; p++) {
    const raw = mapping ? mapping[labels[p]!]! : labels[p]!;
    let id = next.get(raw);
    if (id === undefined) {
      id = next.size;
      next.set(raw, id);
    }
    out[p] = id;
  }
  return { labels: out, count: next.size };
}

export async function regionMeans(labels: Int32Array, lab: Float32Array, n: number, ctx?: Context): Promise<{ area: Float64Array; mean: Float64Array }> {
  const area = new Float64Array(n);
  const mean = new Float64Array(n * 3);
  for (let p = 0; p < labels.length; p++) {
    const l = labels[p]!;
    area[l]!++;
    mean[l * 3]! += lab[p * 3]!;
    mean[l * 3 + 1]! += lab[p * 3 + 1]!;
    mean[l * 3 + 2]! += lab[p * 3 + 2]!;
  }
  for (let l = 0; l < n; l++) for (let c = 0; c < 3; c++) mean[l * 3 + c]! /= Math.max(1, area[l]!);
  await ctx?.pulse();
  return { area, mean };
}
