import type { Context } from "./context.js";
import { nearestCenter } from "./quantize.js";
import { boundaryDistance, compact } from "./raster.js";
import { buildRag, colorDistance, meanOf, mergeNodes, resolve, type Rag } from "./rag.js";

export interface MergeParams {
  /** Merge until about this many regions remain. */
  target: number;
  /** Neighbours this close in color AND sharing a palette color are the same patch: merged outright. */
  flatDeltaE: number;
  /** No merge may create a region larger than this fraction of the image (flat merges excepted). */
  maxAreaFraction: number;
  /** How much a strong picture edge along a shared boundary resists merging. */
  edgeWeight: number;
  centers: Float32Array;
  paletteCount: number;
  /** See TUNING.compactness. */
  compactness: number;
}

class Heap {
  private readonly items: Array<{ c: number; a: number; b: number; va: number; vb: number }> = [];
  get size() {
    return this.items.length;
  }
  private less(i: number, j: number) {
    const x = this.items[i]!;
    const y = this.items[j]!;
    return x.c < y.c || (x.c === y.c && (x.a < y.a || (x.a === y.a && x.b < y.b)));
  }
  push(item: { c: number; a: number; b: number; va: number; vb: number }) {
    const it = this.items;
    it.push(item);
    let i = it.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(i, p)) break;
      [it[i], it[p]] = [it[p]!, it[i]!];
      i = p;
    }
  }
  pop() {
    const it = this.items;
    const top = it[0]!;
    const last = it.pop()!;
    if (it.length) {
      it[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < it.length && this.less(l, m)) m = l;
        if (r < it.length && this.less(r, m)) m = r;
        if (m === i) break;
        [it[i], it[m]] = [it[m]!, it[i]!];
        i = m;
      }
    }
    return top;
  }
}

/**
 * Stage "merge": agglomerate neighbouring regions, cheapest first, until about `target` remain.
 *
 * Cost is a Ward-style measure (color difference weighted by how much area is being joined, so small patches go first)
 * scaled by: strength of the picture's edge along the shared boundary (preserves real outlines), how much of the
 * smaller region's perimeter is shared (swallows islands, resists merging across a mere corner), and a discount when
 * both belong to the same palette color. Ties always break by region index, so the result never depends on timing.
 */
export async function agglomerate(rag: Rag, p: MergeParams, ctx: Context): Promise<void> {
  const total = rag.area.reduce((s, v) => s + v, 0);
  const pidx = new Int32Array(rag.n);
  const setIdx = (i: number) => (pidx[i] = nearestCenter(p.centers, p.paletteCount, meanOf(rag, i, 0), meanOf(rag, i, 1), meanOf(rag, i, 2)));
  for (let i = 0; i < rag.n; i++) setIdx(i);

  let gradSum = 0;
  let gradLen = 0;
  for (let i = 0; i < rag.n; i++) for (const [j, e] of rag.adj[i]!) if (j > i) (gradSum += e.grad), (gradLen += e.len);
  const gradRef = Math.max(0.5, gradSum / Math.max(1, gradLen));

  const cost = (a: number, b: number): { c: number; flat: boolean } | null => {
    const e = rag.adj[a]!.get(b)!;
    const dE = colorDistance(rag, a, b);
    const same = pidx[a] === pidx[b];
    if (same && dE < p.flatDeltaE) return { c: dE - 1e6, flat: true };
    if (rag.area[a]! + rag.area[b]! > p.maxAreaFraction * total) return null;
    const aa = rag.area[a]!;
    const ab = rag.area[b]!;
    const ward = dE * Math.sqrt((2 * aa * ab) / (aa + ab));
    const edge = 1 + p.edgeWeight * (e.grad / e.len / gradRef);
    const shared = e.len / Math.max(1, Math.min(rag.perim[a]!, rag.perim[b]!));
    const shape = 1.6 - 0.6 * Math.min(1, shared * 2);
    // Prefer joins that make a blobby shape over ones that make a long thin snake.
    const unionPerim = rag.perim[a]! + rag.perim[b]! - 2 * e.len;
    const q = (4 * Math.PI * (aa + ab)) / Math.max(1, unionPerim * unionPerim);
    const blobby = 1 + p.compactness * Math.max(0, 1 - q / 0.5);
    return { c: ward * edge * shape * blobby * (same ? 0.5 : 1), flat: false };
  };

  const heap = new Heap();
  const push = (a: number, b: number) => {
    const c = cost(a, b);
    if (c) heap.push({ c: c.c, a: Math.min(a, b), b: Math.max(a, b), va: rag.version[Math.min(a, b)]!, vb: rag.version[Math.max(a, b)]! });
  };
  for (let i = 0; i < rag.n; i++) for (const j of rag.adj[i]!.keys()) if (j > i) push(i, j);

  let steps = 0;
  while (heap.size) {
    const e = heap.pop();
    if (!rag.alive[e.a] || !rag.alive[e.b] || rag.version[e.a] !== e.va || rag.version[e.b] !== e.vb) continue;
    const flat = e.c < -1e5;
    if (!flat && rag.aliveCount <= p.target) break;
    // The larger region survives; ties keep the lower index.
    const keep = rag.area[e.a]! >= rag.area[e.b]! ? e.a : e.b;
    const drop = keep === e.a ? e.b : e.a;
    mergeNodes(rag, keep, drop);
    setIdx(keep);
    for (const j of rag.adj[keep]!.keys()) push(keep, j);
    if (++steps % 256 === 0) {
      ctx.report({ regions: rag.aliveCount });
      await ctx.pulse();
    }
  }
}

export interface CleanupParams {
  /** EXPERIMENT: 0 = every region is judged against the same minimums (shipped). 1 = regions on strong edges may be smaller. */
  protect?: number;
  minProtect?: number;
  minArea: number;
  /** A region whose widest inscribed circle is smaller than this (pixels) is a sliver nobody could tap. */
  minRadius: number;
}

/**
 * Stage "cleanup": absorb every fragment that is too small or too thin to color into the neighbour it resembles most
 * (preferring one it shares a long border with). Repeats, because absorbing one can leave another sliver behind.
 */
export async function cleanup(labels: Int32Array, w: number, h: number, lab: Float32Array, grad: Float32Array, n: number, p: CleanupParams, ctx: Context): Promise<{ labels: Int32Array; count: number; absorbed: number }> {
  let current = labels;
  let count = n;
  let absorbed = 0;
  for (let round = 0; round < 6; round++) {
    const rag = buildRag(current, w, h, lab, grad, count);
    const dist = boundaryDistance(current, w, h);
    const reach = new Float32Array(count);
    for (let q = 0; q < current.length; q++) if (dist[q]! > reach[current[q]!]!) reach[current[q]!] = dist[q]!;
    // Optional edge protection: a small region bounded by strong picture edges (an eye, a button) is a real detail, while one
    // bounded by weak edges is just a patch. Strength is the mean edge strength along its boundary, relative to the picture's mean.
    const protect = new Float32Array(count).fill(1);
    if (p.protect) {
      let gs = 0;
      let gl = 0;
      for (let i = 0; i < count; i++) for (const [j, e] of rag.adj[i]!) if (j > i) (gs += e.grad), (gl += e.len);
      const ref = Math.max(0.5, gs / Math.max(1, gl));
      const floor = p.minProtect ?? 0.3;
      for (let i = 0; i < count; i++) {
        let s = 0;
        let l = 0;
        for (const e of rag.adj[i]!.values()) (s += e.grad), (l += e.len);
        const strength = l ? s / l / ref : 0;
        protect[i] = 1 - (1 - floor) * Math.min(1, Math.max(0, (strength - 1) / 2));
      }
    }
    const bad: number[] = [];
    for (let i = 0; i < count; i++) if (rag.area[i]! < p.minArea * protect[i]! || reach[i]! + 0.5 < p.minRadius * protect[i]!) bad.push(i);
    if (!bad.length) break;
    bad.sort((a, b) => rag.area[a]! - rag.area[b]! || a - b);
    let any = false;
    for (const r of bad) {
      if (!rag.alive[r] || rag.adj[r]!.size === 0) continue;
      // The list was made before any merging. A fragment that has since gathered its siblings into a proper region
      // (several small pieces of one eye-white, say) is judged by its new size, not the old verdict.
      if (rag.version[r]! > 0 && rag.area[r]! >= p.minArea * protect[r]!) continue;
      let best = -1;
      let bestScore = Infinity;
      for (const [j, e] of rag.adj[r]!) {
        const score = colorDistance(rag, r, j) + 10 * (1 - e.len / Math.max(1, rag.perim[r]!));
        if (score < bestScore || (score === bestScore && j < best)) {
          bestScore = score;
          best = j;
        }
      }
      mergeNodes(rag, best, r);
      absorbed++;
      any = true;
    }
    const next = compact(current, resolve(rag));
    current = next.labels;
    count = next.count;
    ctx.report({ round: round + 1, regions: count });
    await ctx.pulse();
    if (!any) break;
  }
  return { labels: current, count, absorbed };
}

/**
 * Joins neighbouring regions that were given the same palette color, so a line on the page always means a color change
 * (a boundary between two regions both numbered 7 would vanish the moment they were colored). A joined region may not
 * exceed `maxArea`, which keeps a big shaded area from collapsing into one enormous region (Infinity and 0 turn the caps off:
 * then no two neighbouring regions ever share a color). Longest shared borders go
 * first; ties break by index.
 */
export async function consolidate(labels: Int32Array, w: number, h: number, lab: Float32Array, grad: Float32Array, n: number, regionPalette: Int32Array, maxArea: number, minCompactness: number, ctx: Context): Promise<{ labels: Int32Array; count: number; regionPalette: Int32Array; joined: number }> {
  const rag = buildRag(labels, w, h, lab, grad, n);
  const find = (i: number) => {
    let r = i;
    while (rag.parent[r] !== r) r = rag.parent[r]!;
    return r;
  };
  let joined = 0;
  // With no size or shape cap every same-colored neighbour is joined, which takes as many rounds as it takes.
  for (let pass = 0; pass < (maxArea === Infinity ? 100 : 6); pass++) {
    const pairs: Array<{ a: number; b: number; len: number }> = [];
    for (let i = 0; i < n; i++) {
      if (!rag.alive[i]) continue;
      for (const [j, e] of rag.adj[i]!) if (j > i && regionPalette[i] === regionPalette[j]) pairs.push({ a: i, b: j, len: e.len });
    }
    pairs.sort((x, y) => y.len - x.len || x.a - y.a || x.b - y.b);
    let any = false;
    for (const { a, b } of pairs) {
      const ra = find(a);
      const rb = find(b);
      if (ra === rb || !rag.alive[ra] || !rag.alive[rb] || !rag.adj[ra]!.has(rb)) continue;
      if (rag.area[ra]! + rag.area[rb]! > maxArea) continue;
      const e = rag.adj[ra]!.get(rb)!;
      const unionPerim = rag.perim[ra]! + rag.perim[rb]! - 2 * e.len;
      if ((4 * Math.PI * (rag.area[ra]! + rag.area[rb]!)) / Math.max(1, unionPerim * unionPerim) < minCompactness) continue;
      const keep = rag.area[ra]! >= rag.area[rb]! ? ra : rb;
      mergeNodes(rag, keep, keep === ra ? rb : ra);
      joined++;
      any = true;
    }
    await ctx.pulse();
    if (!any) break;
  }
  const next = compact(labels, resolve(rag));
  const palette = new Int32Array(next.count);
  for (let p = 0; p < labels.length; p++) palette[next.labels[p]!] = regionPalette[labels[p]!]!;
  return { labels: next.labels, count: next.count, regionPalette: palette, joined };
}
