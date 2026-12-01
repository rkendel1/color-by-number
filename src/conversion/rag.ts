export interface Edge {
  /** Number of pixel sides the two regions share. */
  len: number;
  /** Sum of image-edge strength along the shared boundary. */
  grad: number;
}

/** Region adjacency graph with running color statistics, so regions can be merged cheaply and repeatedly. */
export interface Rag {
  n: number;
  area: Float64Array;
  sum: Float64Array;
  perim: Float64Array;
  alive: Uint8Array;
  version: Int32Array;
  adj: Array<Map<number, Edge>>;
  aliveCount: number;
  /** For each original region, the region it was merged into (itself if never merged). */
  parent: Int32Array;
}

export function buildRag(labels: Int32Array, w: number, h: number, lab: Float32Array, grad: Float32Array, n: number): Rag {
  const area = new Float64Array(n);
  const sum = new Float64Array(n * 3);
  const perim = new Float64Array(n);
  const adj: Array<Map<number, Edge>> = Array.from({ length: n }, () => new Map());
  const link = (a: number, b: number, g: number) => {
    let e = adj[a]!.get(b);
    if (!e) {
      e = { len: 0, grad: 0 };
      adj[a]!.set(b, e);
      adj[b]!.set(a, e);
    }
    e.len++;
    e.grad += g;
    perim[a]!++;
    perim[b]!++;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const l = labels[p]!;
      area[l]!++;
      sum[l * 3]! += lab[p * 3]!;
      sum[l * 3 + 1]! += lab[p * 3 + 1]!;
      sum[l * 3 + 2]! += lab[p * 3 + 2]!;
      if (x === 0 || x === w - 1) perim[l]!++;
      if (y === 0 || y === h - 1) perim[l]!++;
      if (x < w - 1) {
        const r = labels[p + 1]!;
        if (r !== l) link(l, r, (grad[p]! + grad[p + 1]!) / 2);
      }
      if (y < h - 1) {
        const d = labels[p + w]!;
        if (d !== l) link(l, d, (grad[p]! + grad[p + w]!) / 2);
      }
    }
  }
  return { n, area, sum, perim, alive: new Uint8Array(n).fill(1), version: new Int32Array(n), adj, aliveCount: n, parent: Int32Array.from({ length: n }, (_, i) => i) };
}

export const meanOf = (rag: Rag, i: number, c: number) => rag.sum[i * 3 + c]! / rag.area[i]!;

export const colorDistance = (rag: Rag, a: number, b: number) =>
  Math.hypot(meanOf(rag, a, 0) - meanOf(rag, b, 0), meanOf(rag, a, 1) - meanOf(rag, b, 1), meanOf(rag, a, 2) - meanOf(rag, b, 2));

/** Folds region `drop` into `keep`: pixels, color sums, boundary and neighbours. */
export function mergeNodes(rag: Rag, keep: number, drop: number): void {
  const shared = rag.adj[keep]!.get(drop);
  rag.area[keep]! += rag.area[drop]!;
  for (let c = 0; c < 3; c++) rag.sum[keep * 3 + c]! += rag.sum[drop * 3 + c]!;
  rag.perim[keep] = rag.perim[keep]! + rag.perim[drop]! - 2 * (shared?.len ?? 0);
  rag.adj[keep]!.delete(drop);
  for (const [nbr, e] of rag.adj[drop]!) {
    if (nbr === keep) continue;
    const existing = rag.adj[keep]!.get(nbr);
    if (existing) {
      existing.len += e.len;
      existing.grad += e.grad;
    } else {
      rag.adj[keep]!.set(nbr, e);
      rag.adj[nbr]!.set(keep, e);
    }
    rag.adj[nbr]!.delete(drop);
  }
  rag.adj[drop]!.clear();
  rag.alive[drop] = 0;
  rag.aliveCount--;
  rag.version[keep]!++;
  rag.parent[drop] = keep;
}

/** Final region of each original node, following merge chains. */
export function resolve(rag: Rag): Int32Array {
  const out = new Int32Array(rag.n);
  for (let i = 0; i < rag.n; i++) {
    let r = i;
    while (rag.parent[r] !== r) r = rag.parent[r]!;
    out[i] = r;
  }
  return out;
}
