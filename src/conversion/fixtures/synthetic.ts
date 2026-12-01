import type { ImageSource } from "../types.js";

/**
 * Procedural stand-ins for real photographs, each built to stress a different part of the engine: soft skin shading and
 * small facial features, atmospheric gradients, fur texture, overlapping petals and leaves, repeating structure with
 * reflections, flat colour with hard outlines, smooth shadows, and fine detail. Seeded, so they are identical everywhere.
 */
export interface Fixture {
  name: string;
  description: string;
  image: ImageSource;
}

type RGB = readonly [number, number, number];

const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const shade = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];
const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hash2 = (x: number, y: number, s: number) => {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
function noise(x: number, y: number, s: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, s);
  const b = hash2(xi + 1, yi, s);
  const c = hash2(xi, yi + 1, s);
  const d = hash2(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x: number, y: number, s: number, octaves = 4) {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  for (let o = 0; o < octaves; o++, amp /= 2, f *= 2) sum += amp * noise(x * f, y * f, s + o * 31);
  return sum;
}

class Canvas {
  readonly data: Uint8ClampedArray;
  constructor(readonly w: number, readonly h: number, bg: (x: number, y: number) => RGB) {
    this.data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) this.put(x, y, bg(x, y), 1);
  }
  put(x: number, y: number, c: RGB, a: number) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || a <= 0) return;
    const i = (y * this.w + x) * 4;
    this.data[i] = this.data[i + 3] === 0 ? c[0] : this.data[i]! * (1 - a) + c[0] * a;
    this.data[i + 1] = this.data[i + 3] === 0 ? c[1] : this.data[i + 1]! * (1 - a) + c[1] * a;
    this.data[i + 2] = this.data[i + 3] === 0 ? c[2] : this.data[i + 2]! * (1 - a) + c[2] * a;
    this.data[i + 3] = 255;
  }
  /** An anti-aliased ellipse; `color` may depend on the normalised position (u, v in -1..1) and pixel. */
  ellipse(cx: number, cy: number, rx: number, ry: number, rot: number, color: RGB | ((u: number, v: number, x: number, y: number) => RGB), alpha = 1) {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const R = Math.max(rx, ry) + 2;
    for (let y = Math.floor(cy - R); y <= Math.ceil(cy + R); y++) {
      for (let x = Math.floor(cx - R); x <= Math.ceil(cx + R); x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const u = (dx * c + dy * s) / rx;
        const v = (-dx * s + dy * c) / ry;
        const q = Math.hypot(u, v);
        const cov = clamp((1 - q) * Math.min(rx, ry) + 0.5);
        if (cov > 0) this.put(x, y, typeof color === "function" ? color(u, v, x, y) : color, cov * alpha);
      }
    }
  }
  rect(x0: number, y0: number, x1: number, y1: number, color: RGB | ((x: number, y: number) => RGB), alpha = 1) {
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(this.h, Math.ceil(y1)); y++) {
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(this.w, Math.ceil(x1)); x++) this.put(x, y, typeof color === "function" ? color(x, y) : color, alpha);
    }
  }
  poly(pts: Array<[number, number]>, color: RGB | ((x: number, y: number) => RGB), alpha = 1) {
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    for (let y = Math.floor(Math.min(...ys)); y <= Math.ceil(Math.max(...ys)); y++) {
      for (let x = Math.floor(Math.min(...xs)); x <= Math.ceil(Math.max(...xs)); x++) {
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const [ax, ay] = pts[i]!;
          const [bx, by] = pts[j]!;
          if (ay > y + 0.5 !== by > y + 0.5 && x + 0.5 < ((bx - ax) * (y + 0.5 - ay)) / (by - ay) + ax) inside = !inside;
        }
        if (inside) this.put(x, y, typeof color === "function" ? color(x, y) : color, alpha);
      }
    }
  }
  line(x0: number, y0: number, x1: number, y1: number, width: number, color: RGB, alpha = 1) {
    const len = Math.hypot(x1 - x0, y1 - y0) || 1;
    const R = width / 2 + 1;
    for (let y = Math.floor(Math.min(y0, y1) - R); y <= Math.ceil(Math.max(y0, y1) + R); y++) {
      for (let x = Math.floor(Math.min(x0, x1) - R); x <= Math.ceil(Math.max(x0, x1) + R); x++) {
        const t = clamp(((x + 0.5 - x0) * (x1 - x0) + (y + 0.5 - y0) * (y1 - y0)) / (len * len));
        const d = Math.hypot(x + 0.5 - (x0 + t * (x1 - x0)), y + 0.5 - (y0 + t * (y1 - y0)));
        this.put(x, y, color, clamp(width / 2 - d + 0.5) * alpha);
      }
    }
  }
  /** Camera softness and sensor noise: what makes a photo different from a drawing. */
  photo(seed: number, blur: boolean, grain: number) {
    const { w, h } = this;
    if (blur) {
      const src = Uint8ClampedArray.from(this.data);
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          for (let c = 0; c < 3; c++) {
            let s = 0;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += src[((y + dy) * w + x + dx) * 4 + c]! * (dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1);
            this.data[(y * w + x) * 4 + c] = s / 16;
          }
        }
      }
    }
    const r = rng(seed);
    for (let i = 0; i < w * h; i++) {
      const g = (r() + r() + r() - 1.5) * grain;
      for (let c = 0; c < 3; c++) this.data[i * 4 + c] = this.data[i * 4 + c]! + g;
    }
  }
  image(): ImageSource {
    return { width: this.w, height: this.h, data: this.data };
  }
}

const vignette = (x: number, y: number, w: number, h: number, k = 0.35) => 1 - k * Math.pow(Math.hypot((x - w / 2) / (w / 2), (y - h / 2) / (h / 2)) / 1.4, 2);

function portrait(): Fixture {
  const W = 360;
  const H = 480;
  const c = new Canvas(W, H, (x, y) => shade(mix([168, 170, 160], [120, 126, 128], y / H), vignette(x, y, W, H)));
  const skin: RGB = [232, 190, 160];
  const lit = (base: RGB) => (u: number, v: number): RGB => shade(base, 1.08 - 0.22 * clamp((u + v + 1) / 2.4) + 0.06 * (1 - Math.hypot(u, v)));
  c.ellipse(180, 560, 190, 130, 0, (u, v) => shade([52, 70, 110], 1.1 - 0.3 * clamp((u + v + 1) / 2)));
  c.ellipse(180, 365, 40, 75, 0, lit(shade(skin, 0.9)));
  c.ellipse(180, 190, 112, 128, 0, (u, v, x, y) => shade([60, 40, 30], 0.8 + 0.5 * noise(x * 0.35, y * 0.05, 4)));
  c.ellipse(84, 245, 15, 26, 0, lit(shade(skin, 0.95)));
  c.ellipse(276, 245, 15, 26, 0, lit(shade(skin, 0.95)));
  c.ellipse(180, 240, 96, 124, 0, lit(skin));
  c.ellipse(180, 150, 104, 66, 0, (u, v, x, y) => shade([66, 44, 32], 0.75 + 0.6 * noise(x * 0.4, y * 0.06 + u * 3, 9)), 0.97);
  c.ellipse(128, 292, 26, 18, 0, [226, 120, 120], 0.22);
  c.ellipse(232, 292, 26, 18, 0, [226, 120, 120], 0.22);
  for (const ex of [140, 220]) {
    c.ellipse(ex, 235, 21, 11, 0, [246, 244, 240]);
    c.ellipse(ex, 235, 10, 10, 0, (u, v) => mix([90, 130, 160], [50, 80, 100], Math.hypot(u, v)));
    c.ellipse(ex, 235, 4.5, 4.5, 0, [20, 18, 20]);
    c.ellipse(ex - 3, 232, 2.2, 2.2, 0, [255, 255, 255]);
    c.line(ex - 24, 217, ex + 24, 213 + (ex > 180 ? -2 : 2), 5, [62, 42, 30]);
  }
  c.ellipse(180, 278, 14, 24, 0, [150, 100, 80], 0.2);
  c.ellipse(180, 296, 16, 6, 0, [255, 235, 215], 0.35);
  c.ellipse(180, 330, 32, 9, 0, [172, 72, 82]);
  c.ellipse(180, 336, 26, 6, 0, [196, 98, 104]);
  c.photo(11, true, 7);
  return { name: "portrait", description: "Soft skin shading, hair texture, small facial features", image: c.image() };
}

function landscape(): Fixture {
  const W = 480;
  const H = 360;
  const horizon = 235;
  const scene = (x: number, y: number): RGB => {
    const t = y / horizon;
    let col = mix([62, 120, 196], [236, 214, 190], Math.pow(t, 1.4));
    col = mix(col, [255, 240, 200], 0.7 * Math.exp(-Math.hypot(x - 360, y - 120) / 70));
    col = mix(col, [255, 255, 255], 0.85 * smooth(0.55, 0.75, fbm(x * 0.012, y * 0.03, 5)) * (1 - t * 0.6));
    const ridges: Array<[number, number, RGB, RGB]> = [
      [170, 60, [122, 140, 176], [150, 164, 190]],
      [190, 46, [84, 108, 118], [112, 132, 140]],
      [206, 34, [38, 74, 54], [74, 110, 70]],
    ];
    for (let i = 0; i < ridges.length; i++) {
      const [base, amp, dark, light] = ridges[i]!;
      const edge = base + (fbm(x * 0.012, i * 9, 21 + i) - 0.5) * amp * 2.2 - (y > 0 ? 0 : 0);
      if (y > edge) col = mix(dark, light, clamp(0.5 + (fbm(x * 0.05, y * 0.05, 40 + i, 3) - 0.5) * 1.6 - (y - edge) / 120));
    }
    return col;
  };
  const c = new Canvas(W, H, (x, y) => {
    if (y < horizon) return scene(x, y);
    if (y < 300) {
      const mirror = scene(x, 2 * horizon - y + Math.sin(y * 0.6 + x * 0.04) * 3);
      return mix(shade(mirror, 0.85), [40, 90, 120], 0.35);
    }
    return mix([60, 100, 44], [30, 60, 28], (y - 300) / 60 + 0.4 * fbm(x * 0.2, y * 0.3, 60));
  });
  c.photo(21, true, 6);
  return { name: "landscape", description: "Sky and mountain gradients, clouds, water reflection, grass", image: c.image() };
}

function animal(): Fixture {
  const W = 480;
  const H = 360;
  const r = rng(31);
  const c = new Canvas(W, H, (x, y) => mix([70, 110, 60], [140, 160, 90], fbm(x * 0.01, y * 0.012, 3)));
  for (let i = 0; i < 14; i++) c.ellipse(r() * W, r() * H, 20 + r() * 40, 20 + r() * 40, 0, mix([110, 150, 80], [190, 200, 140], r()), 0.25);
  const fur = (base: RGB, k = 0.45) => (u: number, v: number, x: number, y: number): RGB =>
    shade(base, 0.8 + k * noise(x * 0.9 + y * 0.3, y * 0.9 - x * 0.2, 7) + 0.12 * (1 - Math.hypot(u, v)) - 0.12 * clamp((u + v) / 2));
  c.ellipse(240, 330, 170, 90, 0, fur([170, 120, 70]));
  c.ellipse(130, 150, 42, 78, 0.35, fur([96, 62, 36]));
  c.ellipse(350, 150, 42, 78, -0.35, fur([96, 62, 36]));
  c.ellipse(240, 170, 112, 120, 0, fur([196, 142, 84]));
  c.ellipse(240, 220, 62, 52, 0, fur([240, 220, 190], 0.3));
  c.ellipse(240, 196, 26, 17, 0, [28, 24, 24]);
  c.ellipse(240, 268, 22, 14, 0, [220, 110, 120], 0.9);
  for (const ex of [192, 288]) {
    c.ellipse(ex, 150, 17, 15, 0, [48, 30, 20]);
    c.ellipse(ex, 150, 11, 11, 0, [90, 50, 22]);
    c.ellipse(ex, 150, 5, 6, 0, [10, 8, 8]);
    c.ellipse(ex - 3, 146, 2.5, 2.5, 0, [255, 255, 255]);
  }
  c.photo(32, true, 6);
  return { name: "animal", description: "Fur texture, overlapping ears and snout, bokeh background", image: c.image() };
}

function flowers(): Fixture {
  const W = 480;
  const H = 360;
  const r = rng(41);
  const c = new Canvas(W, H, (x, y) => mix([22, 48, 24], [54, 96, 40], fbm(x * 0.03, y * 0.03, 8)));
  for (let i = 0; i < 40; i++) {
    const x = r() * W;
    const y = r() * H;
    const a = r() * Math.PI;
    c.ellipse(x, y, 30 + r() * 30, 9 + r() * 9, a, (u) => mix([46, 110, 44], [96, 160, 70], clamp(0.5 + u * 0.4 + r() * 0.1)), 0.9);
    c.line(x - Math.cos(a) * 28, y - Math.sin(a) * 28, x + Math.cos(a) * 28, y + Math.sin(a) * 28, 1.2, [30, 76, 30], 0.5);
  }
  const blooms: Array<[number, number, number, RGB, number]> = [[110, 120, 52, [240, 130, 170], 10], [300, 90, 44, [250, 250, 245], 12], [390, 230, 50, [170, 110, 220], 9], [170, 270, 42, [250, 190, 80], 11], [260, 200, 34, [240, 90, 90], 8]];
  for (const [cx, cy, R, col, n] of blooms) {
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      c.ellipse(cx + Math.cos(a) * R * 0.62, cy + Math.sin(a) * R * 0.62, R * 0.5, R * 0.22, a, (u) => mix(shade(col, 0.78), col, clamp((u + 1) / 1.6)));
    }
    c.ellipse(cx, cy, R * 0.26, R * 0.26, 0, (u, v) => mix([255, 214, 70], [210, 140, 30], Math.hypot(u, v)));
  }
  c.photo(42, true, 8);
  return { name: "flowers", description: "Overlapping petals and leaves, busy foliage texture", image: c.image() };
}

function building(): Fixture {
  const W = 480;
  const H = 360;
  const c = new Canvas(W, H, (x, y) => mix([120, 168, 220], [214, 228, 240], y / H));
  const wall = { x0: 70, x1: 410, y0: 120, y1: 345 };
  c.rect(wall.x0, wall.y0, wall.x1, wall.y1, (x, y) => {
    const row = Math.floor((y - wall.y0) / 12);
    const off = row % 2 ? 11 : 0;
    const col = Math.floor((x - wall.x0 + off) / 22);
    const mortar = (y - wall.y0) % 12 < 1.5 || (x - wall.x0 + off) % 22 < 1.5;
    const base = mix([168, 82, 58], [196, 112, 78], hash2(col, row, 5));
    return shade(mortar ? [200, 192, 180] : base, 1 - 0.3 * smooth(wall.x0, wall.x1, x) * 0.6);
  });
  c.poly([[50, 125], [240, 40], [430, 125]], (x, y) => shade([74, 76, 88], 0.85 + 0.2 * noise(x * 0.4, y * 0.12, 3) - (y - 40) / 600));
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 5; col++) {
      if (row === 2 && col === 2) continue;
      const x = 100 + col * 62;
      const y = 148 + row * 62;
      c.rect(x - 3, y - 3, x + 35, y + 47, [236, 232, 224]);
      c.rect(x, y, x + 32, y + 44, (px, py) => mix([60, 90, 130], [170, 200, 224], clamp((px - x + (py - y)) / 76)));
      c.rect(x + 15, y, x + 17, y + 44, [236, 232, 224]);
      c.rect(x, y + 21, x + 32, y + 23, [236, 232, 224]);
    }
  }
  c.rect(224, 270, 262, 345, [86, 54, 36]);
  c.ellipse(243, 270, 19, 19, 0, [86, 54, 36]);
  c.ellipse(253, 308, 2.5, 2.5, 0, [230, 200, 90]);
  c.rect(0, 345, W, H, (x, y) => mix([120, 120, 116], [90, 90, 88], (y - 345) / 15 + 0.2 * noise(x * 0.3, y * 0.3, 1)));
  c.photo(51, true, 6);
  return { name: "building", description: "Brick texture, repeating windows with reflections, roof, door", image: c.image() };
}

function illustration(): Fixture {
  const W = 480;
  const H = 360;
  const ink: RGB = [20, 18, 24];
  const c = new Canvas(W, H, () => [255, 236, 170]);
  const outlined = (draw: (grow: number, col: RGB) => void, col: RGB) => {
    draw(5, ink);
    draw(0, col);
  };
  outlined((g, col) => c.ellipse(140, 420, 330 + g, 190 + g, 0, col), [96, 190, 110]);
  outlined((g, col) => c.ellipse(400, 440, 260 + g, 160 + g, 0, col), [64, 160, 96]);
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    c.line(380 + Math.cos(a) * 52, 80 + Math.sin(a) * 52, 380 + Math.cos(a) * 82, 80 + Math.sin(a) * 82, 11, ink);
    c.line(380 + Math.cos(a) * 54, 80 + Math.sin(a) * 54, 380 + Math.cos(a) * 80, 80 + Math.sin(a) * 80, 5, [255, 150, 30]);
  }
  outlined((g, col) => c.ellipse(380, 80, 42 + g, 42 + g, 0, col), [255, 190, 40]);
  outlined((g, col) => c.rect(110 - g, 190 - g, 250 + g, 300 + g, col), [240, 120, 100]);
  outlined((g, col) => c.poly([[90 - g * 2, 192], [180, 110 - g * 2], [270 + g * 2, 192]], col), [90, 80, 170]);
  outlined((g, col) => c.rect(160 - g, 235 - g, 205 + g, 300 + g, col), [250, 230, 200]);
  outlined((g, col) => c.rect(125 - g, 205 - g, 155 + g, 235 + g, col), [140, 210, 240]);
  outlined((g, col) => c.rect(215 - g, 205 - g, 245 + g, 235 + g, col), [140, 210, 240]);
  outlined((g, col) => c.rect(320 - g, 190 - g, 340 + g, 300 + g, col), [150, 96, 60]);
  outlined((g, col) => c.ellipse(330, 168, 62 + g, 52 + g, 0, col), [50, 150, 70]);
  return { name: "illustration", description: "Flat colour with thick black outlines (high contrast, no gradients)", image: c.image() };
}

function shadows(): Fixture {
  const W = 480;
  const H = 360;
  const c = new Canvas(W, H, (x, y) => {
    const floor = y > 200;
    const base: RGB = floor ? mix([206, 190, 170], [150, 136, 120], (y - 200) / 160) : mix([186, 182, 176], [226, 222, 214], y / 200);
    return shade(base, vignette(x, y, W, H, 0.45));
  });
  const spheres: Array<[number, number, number, RGB]> = [[130, 230, 70, [200, 60, 52]], [280, 250, 84, [70, 150, 96]], [410, 215, 52, [70, 110, 190]]];
  for (const [cx, cy, R] of spheres) {
    c.ellipse(cx + R * 0.5, cy + R * 0.95, R * 1.5, R * 0.28, 0, [30, 24, 20], 0.38);
    c.ellipse(cx + R * 0.6, cy + R * 0.95, R * 1.0, R * 0.2, 0, [30, 24, 20], 0.25);
  }
  for (const [cx, cy, R, col] of spheres) {
    c.ellipse(cx, cy, R, R, 0, (u, v) => {
      const z = Math.sqrt(Math.max(0, 1 - u * u - v * v));
      const light = clamp(-0.45 * u - 0.55 * v + 0.7 * z);
      const spec = Math.pow(clamp(-0.4 * u - 0.5 * v + 0.76 * z), 40) * 255;
      const sh = shade(col, 0.2 + 0.95 * light);
      return [sh[0] + spec, sh[1] + spec, sh[2] + spec];
    });
  }
  c.photo(61, false, 4);
  return { name: "shadows", description: "Smooth shading, specular highlights, soft cast shadows, vignette (banding risk)", image: c.image() };
}

function fineDetail(): Fixture {
  const W = 480;
  const H = 360;
  const r = rng(71);
  const c = new Canvas(W, H, (x, y) => mix([236, 230, 214], [210, 200, 180], y / H));
  for (let i = 0; i < 40; i++) {
    const R = 8 + i * 3.6;
    c.ellipse(150, 170, R, R, 0, [30, 40, 90], 0);
  }
  for (let k = 0; k < 26; k++) c.ellipse(150, 170, 6 + k * 6.5, 6 + k * 6.5, 0, k % 2 ? [236, 230, 214] : [40, 60, 120], 1);
  for (let i = 0; i < 70; i++) c.line(300 + i * 2.6, 40, 270 + i * 2.6, 200, 1.1, i % 3 ? [150, 40, 40] : [30, 30, 30], 0.9);
  for (let g = 0; g < 160; g++) {
    const x = 20 + (g % 20) * 22;
    const y = 240 + Math.floor(g / 20) * 14;
    const w = 3 + Math.floor(r() * 12);
    c.rect(x, y, x + w, y + 3 + Math.floor(r() * 3), shade([40, 40, 52], 0.8 + r() * 0.5));
  }
  for (let i = 0; i < 90; i++) c.ellipse(r() * W, r() * H, 1.4 + r() * 2.2, 1.4 + r() * 2.2, 0, mix([200, 60, 40], [40, 140, 180], r()), 0.9);
  c.photo(72, false, 5);
  return { name: "detail", description: "Concentric rings, hatching, glyph-like marks, scattered dots (fine detail stress test)", image: c.image() };
}

export function fixtures(): Fixture[] {
  return [portrait(), landscape(), animal(), flowers(), building(), illustration(), shadows(), fineDetail()];
}

export function fixture(name: string): Fixture {
  const f = fixtures().find((x) => x.name === name);
  if (!f) throw new Error(`no fixture ${name}`);
  return f;
}

/** A flat single-colour picture: legitimately has nothing to color. */
export function flatImage(w = 120, h = 90, rgb: RGB = [200, 80, 60]): ImageSource {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  return { width: w, height: h, data };
}

/** A large photo-like image for memory tests, produced cheaply and deterministically. */
export function largeImage(w: number, h: number): ImageSource {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const band = Math.floor(x / (w / 6)) + Math.floor(y / (h / 5));
      const v = hash2(band, band * 3, 9);
      data[i] = 40 + v * 180 + ((x * 7 + y * 3) % 13);
      data[i + 1] = 60 + hash2(band, 1, 4) * 160 + ((x + y * 5) % 11);
      data[i + 2] = 80 + hash2(band, 2, 8) * 150 + ((x * 3 + y) % 9);
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}
