/**
 * Quality analysis for conversion results. Diagnostic only: nothing here feeds back into the engine. It answers "where did
 * the region budget go, and is the result pleasant to color?" with deterministic measurements.
 *
 * The "subject" here is a PROXY (a simple saliency heuristic), used only to compare how much detail the subject and the
 * background receive. It is not subject detection, and its mask is always shown next to the results so it can be judged.
 */

export interface Mask {
  width: number;
  height: number;
  /** 1 where the proxy says "subject". */
  data: Uint8Array;
  /** The fraction of the picture marked as subject. */
  fraction: number;
}

/**
 * Block-level saliency from three cues: colour contrast against the rest of the picture (spatially weighted), edge density,
 * and a mild centre prior. The most salient `fraction` of the picture becomes the subject proxy.
 */
export function subjectProxy(lab: Float32Array, grad: Float32Array, w: number, h: number, fraction = 0.3): Mask {
  const B = Math.max(4, Math.round(Math.sqrt((w * h) / 1500)));
  const bw = Math.ceil(w / B);
  const bh = Math.ceil(h / B);
  const n = bw * bh;
  const mean = new Float64Array(n * 3);
  const edge = new Float64Array(n);
  const cnt = new Float64Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const b = Math.floor(y / B) * bw + Math.floor(x / B);
      const p = y * w + x;
      mean[b * 3]! += lab[p * 3]!;
      mean[b * 3 + 1]! += lab[p * 3 + 1]!;
      mean[b * 3 + 2]! += lab[p * 3 + 2]!;
      edge[b]! += grad[p]!;
      cnt[b]!++;
    }
  }
  for (let b = 0; b < n; b++) for (let c = 0; c < 3; c++) mean[b * 3 + c]! /= cnt[b]!;
  for (let b = 0; b < n; b++) edge[b]! /= cnt[b]!;
  const contrast = new Float64Array(n);
  const sigma2 = 2 * (0.35 * Math.max(bw, bh)) ** 2;
  for (let i = 0; i < n; i++) {
    const ix = i % bw;
    const iy = (i - ix) / bw;
    let s = 0;
    for (let j = 0; j < n; j++) {
      const jx = j % bw;
      const jy = (j - jx) / bw;
      const wgt = Math.exp(-((ix - jx) ** 2 + (iy - jy) ** 2) / sigma2);
      s += wgt * Math.hypot(mean[i * 3]! - mean[j * 3]!, mean[i * 3 + 1]! - mean[j * 3 + 1]!, mean[i * 3 + 2]! - mean[j * 3 + 2]!);
    }
    contrast[i] = s;
  }
  const norm = (a: Float64Array) => {
    const max = Math.max(...a) || 1;
    return a.map((v) => v / max);
  };
  const c = norm(contrast);
  const e = norm(edge);
  const score = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const ix = i % bw;
    const iy = (i - ix) / bw;
    const centre = Math.exp(-(((ix + 0.5) / bw - 0.5) ** 2 / (2 * 0.3 ** 2) + ((iy + 0.5) / bh - 0.5) ** 2 / (2 * 0.3 ** 2)));
    score[i] = 0.5 * c[i]! + 0.3 * e[i]! + 0.2 * centre;
  }
  const sorted = Float64Array.from(score).sort();
  const cut = sorted[Math.floor(n * (1 - fraction))]!;
  const data = new Uint8Array(w * h);
  let on = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (score[Math.floor(y / B) * bw + Math.floor(x / B)]! >= cut) (data[y * w + x] = 1), on++;
  return { width: w, height: h, data, fraction: on / (w * h) };
}

export interface RegionShape {
  area: Float64Array;
  cx: Float64Array;
  cy: Float64Array;
  /** sqrt(major/minor axis variance): ~1 for a blob, large for a sliver. A 1-pixel line is ~ 30+. */
  elongation: Float64Array;
}

export function regionShapes(labels: Int32Array, w: number, h: number, n: number): RegionShape {
  const area = new Float64Array(n);
  const sx = new Float64Array(n);
  const sy = new Float64Array(n);
  const sxx = new Float64Array(n);
  const syy = new Float64Array(n);
  const sxy = new Float64Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = labels[y * w + x]!;
      area[l]!++;
      sx[l]! += x;
      sy[l]! += y;
      sxx[l]! += x * x;
      syy[l]! += y * y;
      sxy[l]! += x * y;
    }
  }
  const cx = new Float64Array(n);
  const cy = new Float64Array(n);
  const elongation = new Float64Array(n);
  for (let l = 0; l < n; l++) {
    const a = area[l]!;
    cx[l] = sx[l]! / a;
    cy[l] = sy[l]! / a;
    const vxx = sxx[l]! / a - cx[l]! ** 2 + 1 / 12;
    const vyy = syy[l]! / a - cy[l]! ** 2 + 1 / 12;
    const vxy = sxy[l]! / a - cx[l]! * cy[l]!;
    const tr = vxx + vyy;
    const det = vxx * vyy - vxy * vxy;
    const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
    const l1 = tr / 2 + disc;
    const l2 = Math.max(tr / 2 - disc, 1 / 12);
    elongation[l] = Math.sqrt(l1 / l2);
  }
  return { area, cx, cy, elongation };
}

export interface BoundaryStats {
  /** Total boundary length, in pixel sides. */
  length: number;
  /** Fraction of that length lying where the picture has no real edge: a cut through a smooth area (a "patch" boundary). */
  weakFraction: number;
  /** Fraction lying on a strong picture edge. */
  strongFraction: number;
}

/** How much of the boundary is justified by something in the picture? `inside` restricts to boundary pixels where mask = want. */
export function boundaryJustification(labels: Int32Array, grad: Float32Array, w: number, h: number, weak = 1.5, strong = 4, mask?: { data: Uint8Array; want: number }): BoundaryStats {
  let length = 0;
  let weakLen = 0;
  let strongLen = 0;
  const pair = (p: number, q: number) => {
    if (labels[p] === labels[q]) return;
    if (mask && mask.data[p] !== mask.want) return;
    length++;
    const g = (grad[p]! + grad[q]!) / 2;
    if (g < weak) weakLen++;
    else if (g >= strong) strongLen++;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (x < w - 1) pair(p, p + 1);
      if (y < h - 1) pair(p, p + w);
    }
  }
  return { length, weakFraction: length ? weakLen / length : 0, strongFraction: length ? strongLen / length : 0 };
}

export interface Blob {
  x: number;
  y: number;
  /** Local contrast (L units) against the surroundings, and the scale (pixels) it was found at. */
  contrast: number;
  radius: number;
}

function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    let cnt = 0;
    for (let x = -r; x <= r; x++) if (x >= 0 && x < w) (acc += src[y * w + x]!), cnt++;
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / cnt;
      const add = x + r + 1;
      const rem = x - r;
      if (add < w) (acc += src[y * w + add]!), cnt++;
      if (rem >= 0) (acc -= src[y * w + rem]!), cnt--;
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    let cnt = 0;
    for (let y = -r; y <= r; y++) if (y >= 0 && y < h) (acc += tmp[y * w + x]!), cnt++;
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / cnt;
      const add = y + r + 1;
      const rem = y - r;
      if (add < h) (acc += tmp[add * w + x]!), cnt++;
      if (rem >= 0) (acc -= tmp[rem * w + x]!), cnt--;
    }
  }
  return out;
}

/**
 * Small, high-contrast structures (eyes, noses, buttons, windows): local lightness extrema from a difference of blurs at a
 * few scales, strongest first, kept apart from each other. These are the details a coloring page must not lose.
 */
export function findBlobs(lab: Float32Array, w: number, h: number, minContrast = 14, max = 60): Blob[] {
  const L = new Float32Array(w * h);
  for (let i = 0; i < L.length; i++) L[i] = lab[i * 3]!;
  const cands: Blob[] = [];
  for (const r of [2, 4, 7]) {
    const inner = boxBlur(L, w, h, r);
    const outer = boxBlur(L, w, h, r * 3);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const p = y * w + x;
        const d = inner[p]! - outer[p]!;
        if (Math.abs(d) < minContrast) continue;
        let ext = true;
        for (let dy = -1; dy <= 1 && ext; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && Math.abs(inner[p + dy * w + dx]! - outer[p + dy * w + dx]!) > Math.abs(d)) { ext = false; break; }
        if (ext) cands.push({ x, y, contrast: Math.abs(d), radius: r });
      }
    }
  }
  cands.sort((a, b) => b.contrast - a.contrast || a.y - b.y || a.x - b.x);
  const kept: Blob[] = [];
  for (const c of cands) {
    if (kept.length >= max) break;
    if (kept.every((k) => Math.hypot(k.x - c.x, k.y - c.y) > Math.max(k.radius, c.radius) * 2.5)) kept.push(c);
  }
  return kept;
}

/**
 * Did a small structure survive as its own region? Yes if the region under it is small relative to the structure's scale and
 * is a different region from the ones all around it, with a clearly different colour.
 */
export function blobSurvives(b: Blob, labels: Int32Array, mean: Float64Array, w: number, h: number): boolean {
  const own = labels[b.y * w + b.x]!;
  let area = 0;
  const r = b.radius * 3;
  let differing = 0;
  let total = 0;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]] as const) {
    const x = Math.round(b.x + dx * r * 1.4);
    const y = Math.round(b.y + dy * r * 1.4);
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    total++;
    const o = labels[y * w + x]!;
    if (o !== own && Math.hypot(mean[own * 3]! - mean[o * 3]!, mean[own * 3 + 1]! - mean[o * 3 + 1]!, mean[own * 3 + 2]! - mean[o * 3 + 2]!) >= 8) differing++;
  }
  const x0 = Math.max(0, b.x - r * 3);
  const x1 = Math.min(w - 1, b.x + r * 3);
  const y0 = Math.max(0, b.y - r * 3);
  const y1 = Math.min(h - 1, b.y + r * 3);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (labels[y * w + x] === own) area++;
  const window = (x1 - x0 + 1) * (y1 - y0 + 1);
  return total > 0 && differing >= Math.ceil(total * 0.6) && area < window * 0.6;
}

export interface Budget {
  regions: number;
  subjectRegions: number;
  backgroundRegions: number;
  /** Regions per 10,000 working pixels in the subject proxy and in the background. */
  subjectDensity: number;
  backgroundDensity: number;
  /** subject density / background density: above 1 means the subject gets more detail than the background. */
  densityRatio: number;
}

/** Where do the regions go? Each region is placed by its centroid. */
export function regionBudget(shapes: RegionShape, mask: Mask, n: number): Budget {
  let subject = 0;
  for (let l = 0; l < n; l++) if (mask.data[Math.min(mask.height - 1, Math.round(shapes.cy[l]!)) * mask.width + Math.min(mask.width - 1, Math.round(shapes.cx[l]!))]) subject++;
  const subPx = mask.fraction * mask.width * mask.height;
  const bgPx = mask.width * mask.height - subPx;
  const sd = (subject / Math.max(1, subPx)) * 10000;
  const bd = ((n - subject) / Math.max(1, bgPx)) * 10000;
  return { regions: n, subjectRegions: subject, backgroundRegions: n - subject, subjectDensity: sd, backgroundDensity: bd, densityRatio: bd ? sd / bd : 0 };
}

export const percentiles = (a: ArrayLike<number>, ps: number[]) => {
  const s = Array.from(a).sort((x, y) => x - y);
  return ps.map((p) => s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0);
};
