import type { Point } from "../types.js";

const TAU = Math.PI * 2;

export const rect = (x: number, y: number, w: number, h: number): Point[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

export const poly = (...pts: Array<[number, number]>): Point[] => pts.map(([x, y]) => ({ x, y }));

export function ellipse(cx: number, cy: number, rx: number, ry: number, rot = 0, n = 40): Point[] {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return Array.from({ length: n }, (_, i) => {
    const t = (i / n) * TAU;
    const x = Math.cos(t) * rx;
    const y = Math.sin(t) * ry;
    return { x: cx + x * c - y * s, y: cy + x * s + y * c };
  });
}

export const circle = (cx: number, cy: number, r: number, n = 40): Point[] => ellipse(cx, cy, r, r, 0, n);

/** A softly lobed circle (foliage, bushes). Deterministic: the same arguments always give the same shape. */
export function blob(cx: number, cy: number, r: number, phase = 0, bumps = 7, amp = 0.07, n = 72): Point[] {
  return Array.from({ length: n }, (_, i) => {
    const t = (i / n) * TAU;
    const k = r * (1 + amp * Math.sin(bumps * t + phase));
    return { x: cx + Math.cos(t) * k, y: cy + Math.sin(t) * k };
  });
}

/** A cloud: scalloped top, flat bottom. */
export function cloud(cx: number, cy: number, w: number, h: number, n = 72): Point[] {
  return Array.from({ length: n }, (_, i) => {
    const t = (i / n) * TAU;
    const k = 1 + 0.16 * Math.cos(6 * t) + 0.08 * Math.cos(11 * t + 1);
    return { x: cx + Math.cos(t) * w * k, y: Math.min(cy + Math.sin(t) * h * k, cy + h * 0.55) };
  });
}

/** The area under a curve y = f(x), down to `bottom`. */
export function landscape(width: number, f: (x: number) => number, bottom: number, step = 20): Point[] {
  const top: Point[] = [];
  for (let x = 0; x <= width; x += step) top.push({ x, y: f(x) });
  return [...top, { x: width, y: bottom }, { x: 0, y: bottom }];
}

/** A stroke of constant width along a quadratic curve (stems). */
export function ribbon(a: [number, number], b: [number, number], c: [number, number], width: number, n = 16): Point[] {
  const left: Point[] = [];
  const right: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    const x = u * u * a[0] + 2 * u * t * b[0] + t * t * c[0];
    const y = u * u * a[1] + 2 * u * t * b[1] + t * t * c[1];
    const dx = 2 * u * (b[0] - a[0]) + 2 * t * (c[0] - b[0]);
    const dy = 2 * u * (b[1] - a[1]) + 2 * t * (c[1] - b[1]);
    const len = Math.hypot(dx, dy) || 1;
    const w = (width / 2) * (1 - 0.25 * t);
    left.push({ x: x - (dy / len) * w, y: y + (dx / len) * w });
    right.push({ x: x + (dy / len) * w, y: y - (dx / len) * w });
  }
  return [...left, ...right.reverse()];
}

export function transform(pts: Point[], dx: number, dy: number, scale = 1, flipX = false, rot = 0): Point[] {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return pts.map((p) => {
    const x = (flipX ? -p.x : p.x) * scale;
    const y = p.y * scale;
    return { x: dx + x * c - y * s, y: dy + x * s + y * c };
  });
}
