import type { Context } from "./context.js";

export interface Vectorized {
  /** Outer boundary of each region as flat [x0,y0,x1,y1,...] in page units. Closed implicitly; no repeated last point. */
  polygons: Float64Array[];
  /** How many holes each region has (the regions inside them are painted on top of it). */
  holes: Int32Array;
  vertexCount: number;
  chainCount: number;
}

const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

/** Douglas-Peucker on a polyline given as flat xy; returns the indices kept (always including both ends). */
function douglasPeucker(pts: Float64Array, eps: number, lo: number, hi: number, keep: Uint8Array): void {
  const stack = [lo, hi];
  keep[lo] = 1;
  keep[hi] = 1;
  while (stack.length) {
    const b = stack.pop()!;
    const a = stack.pop()!;
    if (b <= a + 1) continue;
    const ax = pts[a * 2]!;
    const ay = pts[a * 2 + 1]!;
    const dx = pts[b * 2]! - ax;
    const dy = pts[b * 2 + 1]! - ay;
    const len = Math.hypot(dx, dy);
    let far = -1;
    let farD = eps;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i * 2]! - ax;
      const py = pts[i * 2 + 1]! - ay;
      const d = len === 0 ? Math.hypot(px, py) : Math.abs(px * dy - py * dx) / len;
      if (d > farD) {
        farD = d;
        far = i;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push(a, far, far, b);
    }
  }
}

/**
 * One round of corner cutting, with the two ends fixed so neighbouring chains still meet exactly. The cut at a corner is
 * capped (in working-copy pixels): it softens staircase jaggies but never rounds off a real corner, such as a window's.
 */
const MAX_CUT = 1.4;
function chaikin(pts: number[]): number[] {
  const n = pts.length / 2;
  if (n < 3) return pts;
  const out = [pts[0]!, pts[1]!];
  for (let i = 0; i < n - 1; i++) {
    const x0 = pts[i * 2]!;
    const y0 = pts[i * 2 + 1]!;
    const dx = pts[i * 2 + 2]! - x0;
    const dy = pts[i * 2 + 3]! - y0;
    const len = Math.hypot(dx, dy) || 1;
    const t = Math.min(0.25, MAX_CUT / len);
    if (i > 0) out.push(x0 + dx * t, y0 + dy * t);
    if (i < n - 2) out.push(x0 + dx * (1 - t), y0 + dy * (1 - t));
  }
  out.push(pts[(n - 1) * 2]!, pts[(n - 1) * 2 + 1]!);
  return out;
}

function simplifyChain(ids: number[], stride: number, epsIn: number, passesIn: number): number[] {
  const n = ids.length;
  // Short chains belong to small features (an iris, a window pane). Simplifying and rounding them at full strength would
  // shave a visible fraction off their area, so they get a light touch.
  const small = n < 16;
  const eps = small ? Math.min(epsIn, 0.45) : epsIn;
  const smoothPasses = small ? 0 : passesIn;
  const pts = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) {
    pts[i * 2] = ids[i]! % stride;
    pts[i * 2 + 1] = Math.floor(ids[i]! / stride);
  }
  const keep = new Uint8Array(n);
  if (ids[0] === ids[n - 1]) {
    // A closed loop: anchor at the point farthest from the start so both halves are well defined.
    let m = 1;
    let md = -1;
    for (let i = 1; i < n - 1; i++) {
      const d = Math.hypot(pts[i * 2]! - pts[0]!, pts[i * 2 + 1]! - pts[1]!);
      if (d > md) {
        md = d;
        m = i;
      }
    }
    douglasPeucker(pts, eps, 0, m, keep);
    douglasPeucker(pts, eps, m, n - 1, keep);
  } else {
    douglasPeucker(pts, eps, 0, n - 1, keep);
  }
  let out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i * 2]!, pts[i * 2 + 1]!);
  for (let i = 0; i < smoothPasses; i++) out = chaikin(out);
  return out;
}

/**
 * Stage "boundaries": turn the region map into closed polygons.
 *
 * Boundaries are traced on the pixel-corner lattice and cut into chains at every junction (where three or more regions
 * meet). Each chain is simplified and smoothed once, in a canonical direction, and both regions beside it reuse that
 * same chain. So neighbours share every boundary exactly: no gaps, no overlaps, no sliver that hit-tests as the wrong
 * region. A region with a hole yields its outer ring; what lies in the hole is painted over it by the caller.
 */
export async function vectorize(labels: Int32Array, w: number, h: number, n: number, scale: number, ctx: Context, epsilon = 0.9, smoothPasses = 2): Promise<Vectorized> {
  const stride = w + 1;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : labels[y * w + x]!);
  const visited = new Uint8Array((w + 1) * (h + 1) * 4);

  // A corner is a junction when three or more regions meet there, or two regions touch only diagonally.
  const isJunction = (vx: number, vy: number) => {
    const tl = at(vx - 1, vy - 1);
    const tr = at(vx, vy - 1);
    const bl = at(vx - 1, vy);
    const br = at(vx, vy);
    if (tl === br && tr === bl) return tl !== tr;
    return distinct(tl, tr, bl, br) >= 3;
  };
  const distinct = (a: number, b: number, c: number, d: number) => {
    let k = 1;
    if (b !== a) k++;
    if (c !== a && c !== b) k++;
    if (d !== a && d !== b && d !== c) k++;
    return k;
  };

  const rings: Array<Array<{ ids: Int32Array; area: number }>> = Array.from({ length: n }, () => []);
  const trace = (r: number, sx: number, sy: number, sd: number) => {
    const ids: number[] = [];
    let vx = sx;
    let vy = sy;
    let d = sd;
    let twice = 0;
    do {
      visited[(vy * stride + vx) * 4 + d] = 1;
      ids.push(vy * stride + vx);
      vx += DX[d]!;
      vy += DY[d]!;
      let al: number;
      let ar: number;
      if (d === 0) (al = at(vx, vy - 1)), (ar = at(vx, vy));
      else if (d === 1) (al = at(vx, vy)), (ar = at(vx - 1, vy));
      else if (d === 2) (al = at(vx - 1, vy)), (ar = at(vx - 1, vy - 1));
      else (al = at(vx - 1, vy - 1)), (ar = at(vx, vy - 1));
      if (ar !== r) d = (d + 1) & 3;
      else if (al === r) d = (d + 3) & 3;
      if (++twice > 4 * (w + 1) * (h + 1)) throw new Error("boundary trace did not close");
    } while (!(vx === sx && vy === sy && d === sd));
    let area = 0;
    for (let i = 0; i < ids.length; i++) {
      const a = ids[i]!;
      const b = ids[(i + 1) % ids.length]!;
      area += (a % stride) * Math.floor(b / stride) - (b % stride) * Math.floor(a / stride);
    }
    rings[r]!.push({ ids: Int32Array.from(ids), area: Math.abs(area) / 2 });
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const r = labels[y * w + x]!;
      if (at(x, y - 1) !== r && !visited[(y * stride + x) * 4]) trace(r, x, y, 0);
      if (at(x + 1, y) !== r && !visited[(y * stride + x + 1) * 4 + 1]) trace(r, x + 1, y, 1);
      if (at(x, y + 1) !== r && !visited[((y + 1) * stride + x + 1) * 4 + 2]) trace(r, x + 1, y + 1, 2);
      if (at(x - 1, y) !== r && !visited[((y + 1) * stride + x) * 4 + 3]) trace(r, x, y + 1, 3);
    }
    if ((y & 31) === 31) await ctx.pulse();
  }

  const cache = new Map<string, number[]>();
  const polygons: Float64Array[] = [];
  const holes = new Int32Array(n);
  let vertexCount = 0;
  for (let r = 0; r < n; r++) {
    const list = rings[r]!;
    holes[r] = Math.max(0, list.length - 1);
    let outer = list[0]!;
    for (const ring of list) if (ring.area > outer.area) outer = ring;
    const ring = outer.ids;
    const m = ring.length;
    const junctions: number[] = [];
    for (let i = 0; i < m; i++) if (isJunction(ring[i]! % stride, Math.floor(ring[i]! / stride))) junctions.push(i);

    const chains: number[][] = [];
    if (!junctions.length) {
      // An island or a lone region: a closed loop, anchored at its lowest-numbered corner.
      let s = 0;
      for (let i = 1; i < m; i++) if (ring[i]! < ring[s]!) s = i;
      const ids: number[] = [];
      for (let i = 0; i <= m; i++) ids.push(ring[(s + i) % m]!);
      chains.push(ids);
    } else {
      for (let j = 0; j < junctions.length; j++) {
        const from = junctions[j]!;
        const to = junctions[(j + 1) % junctions.length]!;
        const ids: number[] = [];
        for (let i = from; ; i = (i + 1) % m) {
          ids.push(ring[i]!);
          if (i === to && ids.length > 1) break;
          if (junctions.length === 1 && ids.length === m + 1) break;
        }
        chains.push(ids);
      }
    }

    const flat: number[] = [];
    for (const ids of chains) {
      const k = ids.length - 1;
      const closed = ids[0] === ids[k];
      let reversed: boolean;
      if (closed) reversed = ids[1]! > ids[k - 1]!;
      else reversed = ids[0]! > ids[k]!;
      const canon = reversed ? [...ids].reverse() : ids;
      const key = `${canon[0]}:${canon[k]}:${canon[1]}`;
      let pts = cache.get(key);
      if (!pts) {
        pts = simplifyChain(canon, stride, epsilon, smoothPasses);
        cache.set(key, pts);
      }
      const count = pts.length / 2;
      // Walk the shared chain in this region's own direction, dropping the last point (the next chain starts there).
      for (let i = 0; i < count - 1; i++) {
        const j = reversed ? count - 1 - i : i;
        flat.push(pts[j * 2]!, pts[j * 2 + 1]!);
      }
    }
    if (flat.length < 6) {
      for (let i = 0; i < m; i++) flat.push(ring[i]! % stride, Math.floor(ring[i]! / stride));
    }
    const poly = new Float64Array(flat.length);
    for (let i = 0; i < flat.length; i++) poly[i] = Math.round(flat[i]! * scale * 100) / 100;
    polygons.push(poly);
    vertexCount += poly.length / 2;
    if ((r & 63) === 63) await ctx.pulse();
  }
  return { polygons, holes, vertexCount, chainCount: cache.size };
}
