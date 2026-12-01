import type { Context } from "./context.js";

/**
 * Stage "quantize": choose a palette. Median cut finds where the picture's colors are dense (deterministic, no seeds),
 * then k-means polishes the centers. Returns Lab centers sorted by lightness. Fewer than `k` come back if the picture
 * does not have that many distinct colors.
 */
export async function quantize(lab: Float32Array, count: number, k: number, separation: number, ctx: Context, stretch = 1, balance = 0): Promise<Float32Array> {
  // A fixed-stride sample: the same picture always yields the same samples.
  const stride = Math.max(1, Math.ceil(count / 24000));
  const n = Math.ceil(count / stride);
  const s = new Float32Array(n * 3);
  for (let i = 0, j = 0; i < count; i += stride, j++) {
    s[j * 3] = lab[i * 3]!;
    // Lightness dominates a photo's color variance, so a plain clustering spends its colors on a ladder of greys and browns.
    // Stretching the color axes (a, b) makes hue and vividness count as much as brightness; undone at the end.
    s[j * 3 + 1] = lab[i * 3 + 1]! * stretch;
    s[j * 3 + 2] = lab[i * 3 + 2]! * stretch;
  }

  // Pixel counts alone give a huge brick wall most of the palette and leave a small dog one muddy brown. Each sample is
  // weighted by how common its color is (rarer colors count more, `balance` 0 = by pixel count, 1 = every distinct color
  // equal), so what the palette keeps is the picture's variety of colors, not just its biggest areas.
  const wt = new Float64Array(n).fill(1);
  if (balance > 0) {
    const BIN = 6;
    const key = (i: number) => (Math.floor(s[i * 3]! / BIN) + 20) * 1e6 + (Math.floor(s[i * 3 + 1]! / (BIN * stretch)) + 40) * 1e3 + (Math.floor(s[i * 3 + 2]! / (BIN * stretch)) + 40);
    const counts = new Map<number, number>();
    for (let i = 0; i < n; i++) counts.set(key(i), (counts.get(key(i)) ?? 0) + 1);
    let total = 0;
    for (let i = 0; i < n; i++) total += wt[i] = Math.pow(counts.get(key(i))!, -balance);
    for (let i = 0; i < n; i++) wt[i]! *= n / total;
  }

  interface Box {
    ids: Int32Array;
    sse: number;
    axis: number;
  }
  const measure = (ids: Int32Array): Box => {
    const mean = [0, 0, 0];
    let wsum = 0;
    for (const i of ids) {
      wsum += wt[i]!;
      for (let c = 0; c < 3; c++) mean[c]! += s[i * 3 + c]! * wt[i]!;
    }
    for (let c = 0; c < 3; c++) mean[c]! /= wsum;
    const v = [0, 0, 0];
    for (const i of ids) for (let c = 0; c < 3; c++) v[c]! += wt[i]! * (s[i * 3 + c]! - mean[c]!) ** 2;
    const axis = v[0]! >= v[1]! && v[0]! >= v[2]! ? 0 : v[1]! >= v[2]! ? 1 : 2;
    return { ids, sse: v[0]! + v[1]! + v[2]!, axis };
  };
  const boxes: Box[] = [measure(Int32Array.from({ length: n }, (_, i) => i))];
  while (boxes.length < k) {
    let best = -1;
    for (let i = 0; i < boxes.length; i++) if (boxes[i]!.ids.length > 1 && (best < 0 || boxes[i]!.sse > boxes[best]!.sse)) best = i;
    if (best < 0 || boxes[best]!.sse < 1e-3) break;
    const { ids, axis } = boxes[best]!;
    const sorted = Int32Array.from(ids).sort((p, q) => s[p * 3 + axis]! - s[q * 3 + axis]! || p - q);
    let half = 0;
    for (const i of sorted) half += wt[i]!;
    half /= 2;
    let mid = 0;
    for (let acc = 0; mid < sorted.length - 1 && acc + wt[sorted[mid]!]! <= half; mid++) acc += wt[sorted[mid]!]!;
    mid = Math.min(sorted.length - 1, Math.max(1, mid));
    boxes.splice(best, 1, measure(sorted.slice(0, mid)), measure(sorted.slice(mid)));
    await ctx.pulse();
  }

  let centers: number[][] = boxes.map((b) => {
    const m = [0, 0, 0];
    let wsum = 0;
    for (const i of b.ids) wsum += wt[i]!;
    for (const i of b.ids) for (let c = 0; c < 3; c++) m[c]! += (s[i * 3 + c]! * wt[i]!) / wsum;
    return m;
  });

  const nearest = (L: number, a: number, b: number): { idx: number; d2: number } => {
    let idx = 0;
    let d2 = Infinity;
    for (let c = 0; c < centers.length; c++) {
      const d = (L - centers[c]![0]!) ** 2 + (a - centers[c]![1]!) ** 2 + (b - centers[c]![2]!) ** 2;
      if (d < d2) (d2 = d), (idx = c);
    }
    return { idx, d2 };
  };
  const kmeans = async (iters: number) => {
    for (let iter = 0; iter < iters; iter++) {
      const sum = centers.map(() => [0, 0, 0, 0]);
      for (let i = 0; i < n; i++) {
        const { idx } = nearest(s[i * 3]!, s[i * 3 + 1]!, s[i * 3 + 2]!);
        const t = sum[idx]!;
        t[0]! += s[i * 3]! * wt[i]!;
        t[1]! += s[i * 3 + 1]! * wt[i]!;
        t[2]! += s[i * 3 + 2]! * wt[i]!;
        t[3]! += wt[i]!;
      }
      let moved = 0;
      centers = centers.map((c, i) => {
        const t = sum[i]!;
        if (!t[3]) return c;
        const m = [t[0]! / t[3]!, t[1]! / t[3]!, t[2]! / t[3]!];
        moved = Math.max(moved, Math.abs(m[0]! - c[0]!), Math.abs(m[1]! - c[1]!), Math.abs(m[2]! - c[2]!));
        return m;
      });
      await ctx.pulse();
      if (moved < 0.05) break;
    }
  };
  await kmeans(10);

  // Median cut spends its colors where pixels are plentiful, which is how a portrait loses its eyes: a few hundred blue and
  // white pixels never win a box. So: drop colors that are indistinguishable from another, then spend the freed budget on
  // the colors the palette represents worst, provided enough pixels actually need them (not just noise).
  const minSupport = Math.max(6, Math.round(n * 0.0012));
  for (let round = 0; round < 4; round++) {
    let changed = false;
    for (;;) {
      let bi = -1;
      let bj = -1;
      let bd = separation;
      for (let i = 0; i < centers.length; i++) {
        for (let j = i + 1; j < centers.length; j++) {
          const d = Math.hypot(centers[i]![0]! - centers[j]![0]!, centers[i]![1]! - centers[j]![1]!, centers[i]![2]! - centers[j]![2]!);
          if (d < bd) (bd = d), (bi = i), (bj = j);
        }
      }
      if (bi < 0) break;
      centers.splice(bj, 1);
      changed = true;
    }
    const err = new Float64Array(n);
    while (centers.length < k) {
      for (let i = 0; i < n; i++) err[i] = nearest(s[i * 3]!, s[i * 3 + 1]!, s[i * 3 + 2]!).d2 * wt[i]!;
      const order = Array.from({ length: n }, (_, i) => i).sort((p, q) => err[q]! - err[p]! || p - q);
      let added = false;
      for (let t = 0; t < Math.min(n, 300) && !added; t++) {
        const c = order[t]!;
        if (Math.sqrt(err[c]!) < separation * 1.5) break;
        const sum = [0, 0, 0];
        let support = 0;
        for (let i = 0; i < n; i++) {
          const d = (s[i * 3]! - s[c * 3]!) ** 2 + (s[i * 3 + 1]! - s[c * 3 + 1]!) ** 2 + (s[i * 3 + 2]! - s[c * 3 + 2]!) ** 2;
          if (d < 64 && err[i]! > 16) {
            support += wt[i]!;
            sum[0]! += s[i * 3]! * wt[i]!;
            sum[1]! += s[i * 3 + 1]! * wt[i]!;
            sum[2]! += s[i * 3 + 2]! * wt[i]!;
          }
        }
        if (support >= minSupport) {
          centers.push([sum[0]! / support, sum[1]! / support, sum[2]! / support]);
          added = true;
        }
      }
      if (!added) break;
      changed = true;
      await kmeans(3);
    }
    if (!changed) break;
    await kmeans(4);
  }

  const K = centers.length;
  const flat = new Float64Array(K * 3);
  centers.forEach((c, i) => flat.set([c[0]!, c[1]! / stretch, c[2]! / stretch], i * 3));
  const finalCenters = flat;

  const order = Array.from({ length: K }, (_, i) => i).sort((p, q) => finalCenters[p * 3]! - finalCenters[q * 3]! || finalCenters[p * 3 + 1]! - finalCenters[q * 3 + 1]! || finalCenters[p * 3 + 2]! - finalCenters[q * 3 + 2]!);
  const out = new Float32Array(K * 3);
  order.forEach((from, to) => {
    for (let t = 0; t < 3; t++) out[to * 3 + t] = finalCenters[from * 3 + t]!;
  });
  return out;
}

export function nearestCenter(centers: ArrayLike<number>, K: number, L: number, a: number, b: number, stretch = 1): number {
  let best = 0;
  let bd = Infinity;
  for (let c = 0; c < K; c++) {
    const d = (L - centers[c * 3]!) ** 2 + ((a - centers[c * 3 + 1]!) * stretch) ** 2 + ((b - centers[c * 3 + 2]!) * stretch) ** 2;
    if (d < bd) {
      bd = d;
      best = c;
    }
  }
  return best;
}
