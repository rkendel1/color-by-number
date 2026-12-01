import type { ColoringRegion, Point, Rect } from "./types.js";

export function polygonArea(poly: readonly Point[]): number {
  let sum = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    sum += poly[j]!.x * poly[i]!.y - poly[i]!.x * poly[j]!.y;
  }
  return Math.abs(sum) / 2;
}

export function polygonBBox(poly: readonly Point[]): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Even-odd point-in-polygon test. */
export function pointInPolygon(x: number, y: number, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

interface Entry {
  id: number;
  polygon: readonly Point[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Geometry index for hit testing. Regions are painted in list order, so the last one containing a point is the one the
 * user sees there. Hit testing uses geometry only: never labels, outline pixels or a rendered image.
 */
export class RegionIndex {
  private readonly entries: Entry[];

  constructor(regions: ReadonlyArray<Pick<ColoringRegion, "id" | "polygon" | "bbox">>) {
    this.entries = regions.map((r) => ({
      id: r.id,
      polygon: r.polygon,
      minX: r.bbox.x,
      minY: r.bbox.y,
      maxX: r.bbox.x + r.bbox.width,
      maxY: r.bbox.y + r.bbox.height,
    }));
  }

  hitTest(x: number, y: number): number | null {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i]!;
      if (x < e.minX || x > e.maxX || y < e.minY || y > e.maxY) continue;
      if (pointInPolygon(x, y, e.polygon)) return e.id;
    }
    return null;
  }
}

const RING = Array.from({ length: 16 }, (_, i) => [Math.cos((i / 16) * Math.PI * 2), Math.sin((i / 16) * Math.PI * 2)] as const);

function ringInside(index: RegionIndex, id: number, x: number, y: number, r: number): boolean {
  for (const [c, s] of RING) if (index.hitTest(x + c * r, y + s * r) !== id) return false;
  return true;
}

/** Largest radius (to within a small tolerance) of a circle centred here that stays inside region `id`'s visible area. */
function clearanceAt(index: RegionIndex, id: number, x: number, y: number, maxR: number, mustBeat = 0): number {
  if (index.hitTest(x, y) !== id) return 0;
  // Cheap rejection: a candidate that cannot beat the best so far is dropped after one ring test.
  if (mustBeat > 0 && (mustBeat >= maxR || !ringInside(index, id, x, y, mustBeat * 1.02 + 0.01))) return 0;
  let good = 0;
  let r = 1;
  while (r <= maxR && ringInside(index, id, x, y, r)) {
    good = r;
    r *= 2;
  }
  let hi = Math.min(r, maxR);
  let lo = good;
  if (lo >= maxR) return maxR;
  for (let i = 0; i < 5; i++) {
    const mid = (lo + hi) / 2;
    if (ringInside(index, id, x, y, mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * Where to draw a region's number: the interior point with the most room around it that is actually visible (not under
 * a region painted on top), not merely the polygon's centroid, which can fall outside a concave shape.
 */
export function computeLabel(region: Pick<ColoringRegion, "id" | "bbox">, index: RegionIndex): { position: Point; clearance: number } {
  const { bbox, id } = region;
  const maxR = Math.max(0.5, Math.min(bbox.width, bbox.height) / 2);
  let best = { x: bbox.x + bbox.width / 2, y: bbox.y + bbox.height / 2, c: -1 };
  const search = (x0: number, y0: number, x1: number, y1: number, step: number) => {
    for (let y = y0; y <= y1; y += step) {
      for (let x = x0; x <= x1; x += step) {
        const c = clearanceAt(index, id, x, y, maxR, best.c);
        if (c > best.c) best = { x, y, c };
      }
    }
  };
  const coarse = Math.max(0.75, Math.max(bbox.width, bbox.height) / 18);
  search(bbox.x, bbox.y, bbox.x + bbox.width, bbox.y + bbox.height, coarse);
  const fine = coarse / 4;
  search(best.x - coarse, best.y - coarse, best.x + coarse, best.y + coarse, fine);
  return { position: { x: best.x, y: best.y }, clearance: Math.max(0, best.c) };
}
