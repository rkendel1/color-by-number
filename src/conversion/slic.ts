import type { Context } from "./context.js";

export interface Superpixels {
  /** Region index per pixel, 0..count-1. Every region is 4-connected. */
  labels: Int32Array;
  count: number;
}

/**
 * Stage "segment": SLIC superpixels. Cluster centers start on a regular grid (nudged off edges) and are refined by
 * k-means in a space that mixes Lab color with position, searched only in a window around each center, so regions are
 * compact yet follow color edges. Fully deterministic: grid start, fixed iteration order, strict tie-breaking.
 */
export async function slic(lab: Float32Array, grad: Float32Array, w: number, h: number, target: number, compactness: number, iterations: number, ctx: Context): Promise<Superpixels> {
  const S = Math.sqrt((w * h) / Math.max(1, target));
  const gx = Math.max(1, Math.round(w / S));
  const gy = Math.max(1, Math.round(h / S));
  const K = gx * gy;
  const sx = w / gx;
  const sy = h / gy;
  const cL = new Float64Array(K);
  const cA = new Float64Array(K);
  const cB = new Float64Array(K);
  const cX = new Float64Array(K);
  const cY = new Float64Array(K);
  for (let j = 0; j < gy; j++) {
    for (let i = 0; i < gx; i++) {
      let x = Math.min(w - 1, Math.floor((i + 0.5) * sx));
      let y = Math.min(h - 1, Math.floor((j + 0.5) * sy));
      // Start on the calmest pixel nearby, not on an edge.
      let best = grad[y * w + x]!;
      let bx = x;
      let by = y;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const g = grad[yy * w + xx]!;
          if (g < best) {
            best = g;
            bx = xx;
            by = yy;
          }
        }
      }
      x = bx;
      y = by;
      const k = j * gx + i;
      cX[k] = x;
      cY[k] = y;
      cL[k] = lab[(y * w + x) * 3]!;
      cA[k] = lab[(y * w + x) * 3 + 1]!;
      cB[k] = lab[(y * w + x) * 3 + 2]!;
    }
  }

  const rx = Math.ceil(sx * 1.25);
  const ry = Math.ceil(sy * 1.25);
  const spatialWeight = (compactness / ((sx + sy) / 2)) ** 2;
  const labels = new Int32Array(w * h);
  const dist = new Float32Array(w * h);
  const sumL = new Float64Array(K);
  const sumA = new Float64Array(K);
  const sumB = new Float64Array(K);
  const sumX = new Float64Array(K);
  const sumY = new Float64Array(K);
  const cnt = new Int32Array(K);

  for (let iter = 0; iter < iterations; iter++) {
    labels.fill(-1);
    dist.fill(Infinity);
    for (let k = 0; k < K; k++) {
      const x0 = Math.max(0, Math.floor(cX[k]! - rx));
      const x1 = Math.min(w - 1, Math.ceil(cX[k]! + rx));
      const y0 = Math.max(0, Math.floor(cY[k]! - ry));
      const y1 = Math.min(h - 1, Math.ceil(cY[k]! + ry));
      for (let y = y0; y <= y1; y++) {
        const dy = y - cY[k]!;
        for (let x = x0; x <= x1; x++) {
          const p = y * w + x;
          const dx = x - cX[k]!;
          const q = p * 3;
          const dL = lab[q]! - cL[k]!;
          const dA = lab[q + 1]! - cA[k]!;
          const dB = lab[q + 2]! - cB[k]!;
          const d = dL * dL + dA * dA + dB * dB + spatialWeight * (dx * dx + dy * dy);
          if (d < dist[p]!) {
            dist[p] = d;
            labels[p] = k;
          }
        }
      }
    }
    sumL.fill(0);
    sumA.fill(0);
    sumB.fill(0);
    sumX.fill(0);
    sumY.fill(0);
    cnt.fill(0);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        const k = labels[p]!;
        if (k < 0) continue;
        cnt[k]!++;
        sumL[k]! += lab[p * 3]!;
        sumA[k]! += lab[p * 3 + 1]!;
        sumB[k]! += lab[p * 3 + 2]!;
        sumX[k]! += x;
        sumY[k]! += y;
      }
    }
    for (let k = 0; k < K; k++) {
      if (!cnt[k]) continue;
      cL[k] = sumL[k]! / cnt[k]!;
      cA[k] = sumA[k]! / cnt[k]!;
      cB[k] = sumB[k]! / cnt[k]!;
      cX[k] = sumX[k]! / cnt[k]!;
      cY[k] = sumY[k]! / cnt[k]!;
    }
    ctx.report({ iteration: iter + 1, of: iterations });
    await ctx.pulse();
  }
  return connectedComponents(labels, w, h);
}

/** Relabels so that every region is one 4-connected piece (a superpixel can be split by its neighbours). Pixels the search missed join a neighbour. */
export function connectedComponents(input: Int32Array, w: number, h: number): Superpixels {
  const out = new Int32Array(w * h).fill(-1);
  const stack = new Int32Array(w * h);
  let count = 0;
  for (let start = 0; start < w * h; start++) {
    if (out[start]! >= 0) continue;
    const label = input[start]!;
    let top = 0;
    stack[top++] = start;
    out[start] = count;
    while (top > 0) {
      const p = stack[--top]!;
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0 && out[p - 1]! < 0 && input[p - 1] === label) (out[p - 1] = count), (stack[top++] = p - 1);
      if (x < w - 1 && out[p + 1]! < 0 && input[p + 1] === label) (out[p + 1] = count), (stack[top++] = p + 1);
      if (y > 0 && out[p - w]! < 0 && input[p - w] === label) (out[p - w] = count), (stack[top++] = p - w);
      if (y < h - 1 && out[p + w]! < 0 && input[p + w] === label) (out[p + w] = count), (stack[top++] = p + w);
    }
    count++;
  }
  return { labels: out, count };
}
