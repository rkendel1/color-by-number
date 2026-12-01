import { colorName, deltaE, labToRgb, toHex } from "./color.js";
import { nearestCenter } from "./quantize.js";
import type { DocumentPaletteEntry } from "./types.js";

interface Entry {
  L: number;
  a: number;
  b: number;
  area: number;
}

export interface PaletteResult {
  /** Final palette colors in id order (id = index + 1). */
  entries: Array<{ L: number; a: number; b: number }>;
  /** Palette id (1-based) of each region. */
  regionPalette: Int32Array;
}

/**
 * Stage "assign" (colors): every region takes exactly one palette color. Starts from the quantizer's centers, then
 * re-centres each color on the regions that chose it, drops unused colors, and merges colors too alike to tell apart
 * (a palette of near-identical swatches is unusable). Palette ids are by lightness, dark to light: stable and tidy.
 */
export function assignPalette(mean: Float64Array, area: Float64Array, centers: Float32Array, k: number, minSeparation = 4.5, stretch = 1): PaletteResult {
  const n = area.length;
  let entries: Entry[] = Array.from({ length: k }, (_, i) => ({ L: centers[i * 3]!, a: centers[i * 3 + 1]!, b: centers[i * 3 + 2]!, area: 0 }));
  const assign = new Int32Array(n);
  const flat = () => {
    const f = new Float32Array(entries.length * 3);
    entries.forEach((e, i) => ((f[i * 3] = e.L), (f[i * 3 + 1] = e.a), (f[i * 3 + 2] = e.b)));
    return f;
  };
  const reassign = () => {
    const f = flat();
    for (let r = 0; r < n; r++) assign[r] = nearestCenter(f, entries.length, mean[r * 3]!, mean[r * 3 + 1]!, mean[r * 3 + 2]!, stretch);
  };
  const refit = () => {
    const sums = entries.map(() => ({ L: 0, a: 0, b: 0, area: 0 }));
    for (let r = 0; r < n; r++) {
      const s = sums[assign[r]!]!;
      s.L += mean[r * 3]! * area[r]!;
      s.a += mean[r * 3 + 1]! * area[r]!;
      s.b += mean[r * 3 + 2]! * area[r]!;
      s.area += area[r]!;
    }
    const used: number[] = [];
    entries = entries.flatMap((e, i) => {
      const s = sums[i]!;
      if (s.area === 0) return [];
      used.push(i);
      return [{ L: s.L / s.area, a: s.a / s.area, b: s.b / s.area, area: s.area }];
    });
    const remap = new Map(used.map((old, i) => [old, i]));
    for (let r = 0; r < n; r++) assign[r] = remap.get(assign[r]!)!;
  };

  reassign();
  refit();
  for (let pass = 0; pass < 4; pass++) {
    let merged = false;
    for (;;) {
      let bi = -1;
      let bj = -1;
      let bd = minSeparation;
      for (let i = 0; i < entries.length; i++) {
        for (let j = i + 1; j < entries.length; j++) {
          const d = deltaE(entries[i]!.L, entries[i]!.a, entries[i]!.b, entries[j]!.L, entries[j]!.a, entries[j]!.b);
          if (d < bd) (bd = d), (bi = i), (bj = j);
        }
      }
      if (bi < 0) break;
      const [keep, drop] = entries[bi]!.area >= entries[bj]!.area ? [bi, bj] : [bj, bi];
      for (let r = 0; r < n; r++) if (assign[r] === drop) assign[r] = keep;
      entries[drop]!.area = 0;
      refit();
      merged = true;
    }
    reassign();
    refit();
    if (!merged) break;
  }

  const order = entries.map((_, i) => i).sort((p, q) => entries[p]!.L - entries[q]!.L || entries[p]!.a - entries[q]!.a || entries[p]!.b - entries[q]!.b);
  const rank = new Int32Array(entries.length);
  order.forEach((old, i) => (rank[old] = i + 1));
  const regionPalette = new Int32Array(n);
  for (let r = 0; r < n; r++) regionPalette[r] = rank[assign[r]!]!;
  return { entries: order.map((old) => ({ L: entries[old]!.L, a: entries[old]!.a, b: entries[old]!.b })), regionPalette };
}

/** Names, hex colors, per-color region counts and the area-weighted color error (Lab ΔE: how faithful the page is). */
export function finishPalette(entries: PaletteResult["entries"], regionPalette: Int32Array, mean: Float64Array, area: Float64Array): { palette: DocumentPaletteEntry[]; meanDeltaE: number } {
  const counts = new Int32Array(entries.length + 1);
  let err = 0;
  let total = 0;
  for (let r = 0; r < regionPalette.length; r++) {
    const e = entries[regionPalette[r]! - 1]!;
    counts[regionPalette[r]!]!++;
    err += deltaE(mean[r * 3]!, mean[r * 3 + 1]!, mean[r * 3 + 2]!, e.L, e.a, e.b) * area[r]!;
    total += area[r]!;
  }
  const palette = entries.map((e, i) => ({ id: i + 1, hex: toHex(labToRgb(e.L, e.a, e.b)), name: colorName(e.L, e.a, e.b), totalRegions: counts[i + 1]! }));
  return { palette, meanDeltaE: err / Math.max(1, total) };
}

/**
 * Makes sure no two neighbouring regions share a number, without joining shapes that should not be joined: where two
 * same-numbered neighbours could not be merged (the result would be a snaking strip), the smaller one takes the nearest
 * palette color that none of its neighbours has. Colors that end up unused are dropped and the rest keep their order.
 */
export function separateNeighbours(
  labels: Int32Array,
  w: number,
  h: number,
  n: number,
  regionPalette: Int32Array,
  mean: Float64Array,
  area: Float64Array,
  entries: PaletteResult["entries"],
): { regionPalette: Int32Array; entries: PaletteResult["entries"]; recolored: number; unresolved: number } {
  const adj = adjacency(labels, w, h, n);
  const pal = Int32Array.from(regionPalette);
  let recolored = 0;
  let unresolved = 0;
  for (let round = 0; round < 12; round++) {
    const pairs: Array<[number, number]> = [];
    for (let r = 0; r < n; r++) for (const o of adj[r]!) if (o > r && pal[r] === pal[o]) pairs.push([r, o]);
    if (!pairs.length) break;
    pairs.sort((p, q) => Math.min(area[p[0]]!, area[p[1]]!) - Math.min(area[q[0]]!, area[q[1]]!) || p[0] - q[0] || p[1] - q[1]);
    unresolved = 0;
    for (const [a, b] of pairs) {
      if (pal[a] !== pal[b]) continue; // an earlier recoloring already separated them
      const [small, big] = area[a]! <= area[b]! ? [a, b] : [b, a];
      let done = false;
      for (const r of [small, big]) {
        const used = new Set<number>();
        for (const o of adj[r]!) used.add(pal[o]!);
        let best = -1;
        let bd = Infinity;
        for (let c = 1; c <= entries.length; c++) {
          if (used.has(c)) continue;
          const e = entries[c - 1]!;
          const d = deltaE(mean[r * 3]!, mean[r * 3 + 1]!, mean[r * 3 + 2]!, e.L, e.a, e.b);
          if (d < bd) (bd = d), (best = c);
        }
        if (best > 0) {
          pal[r] = best;
          recolored++;
          done = true;
          break;
        }
      }
      if (!done) unresolved++;
    }
    if (!unresolved) break;
  }
  // Drop colors nobody uses any more.
  const used = new Set<number>(pal);
  const keep = entries.map((_, i) => i + 1).filter((c) => used.has(c));
  const remap = new Map(keep.map((old, i) => [old, i + 1]));
  for (let r = 0; r < n; r++) pal[r] = remap.get(pal[r]!)!;
  return { regionPalette: pal, entries: keep.map((c) => entries[c - 1]!), recolored, unresolved };
}

export function adjacency(labels: Int32Array, w: number, h: number, n: number): Array<Set<number>> {
  const adj: Array<Set<number>> = Array.from({ length: n }, () => new Set());
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = labels[y * w + x]!;
      if (x < w - 1 && labels[y * w + x + 1] !== l) (adj[l]!.add(labels[y * w + x + 1]!), adj[labels[y * w + x + 1]!]!.add(l));
      if (y < h - 1 && labels[(y + 1) * w + x] !== l) (adj[l]!.add(labels[(y + 1) * w + x]!), adj[labels[(y + 1) * w + x]!]!.add(l));
    }
  }
  return adj;
}

function insideFlat(x: number, y: number, poly: Float64Array): boolean {
  let inside = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = poly[i * 2]!;
    const ay = poly[i * 2 + 1]!;
    const bx = poly[j * 2]!;
    const by = poly[j * 2 + 1]!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

/**
 * Painting order. The canvas draws each region's outer ring only, so a region that sits inside another's hole must be
 * painted after it. Depth = how many regions enclose it; order is (depth, original index), so it is deterministic.
 * Returns, for each region index, its 0-based position in the order.
 */
export function paintingOrder(adj: Array<Set<number>>, polygons: Float64Array[], labelPoints: Array<{ x: number; y: number }>): Int32Array {
  const n = polygons.length;
  const depth = new Int32Array(n).fill(-1);
  const visiting = new Uint8Array(n);
  const depthOf = (r: number): number => {
    if (depth[r]! >= 0) return depth[r]!;
    if (visiting[r]) return 0;
    visiting[r] = 1;
    let d = 0;
    for (const a of adj[r]!) if (insideFlat(labelPoints[r]!.x, labelPoints[r]!.y, polygons[a]!)) d = Math.max(d, 1 + depthOf(a));
    visiting[r] = 0;
    depth[r] = d;
    return d;
  };
  for (let r = 0; r < n; r++) depthOf(r);
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => depth[a]! - depth[b]! || a - b);
  const position = new Int32Array(n);
  order.forEach((r, i) => (position[r] = i));
  return position;
}
