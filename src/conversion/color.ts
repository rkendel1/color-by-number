/** sRGB <-> CIELAB (D65). Lab distances approximate perceived color difference, which is what merging and palettes need. */

const LINEAR = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

const XN = 0.95047;
const ZN = 1.08883;
const EPS = 216 / 24389;
const KAPPA = 24389 / 27;
const f = (t: number) => (t > EPS ? Math.cbrt(t) : (KAPPA * t + 16) / 116);

export function rgbToLab(r: number, g: number, b: number, out: Float32Array | Float64Array, o: number): void {
  const lr = LINEAR[r]!;
  const lg = LINEAR[g]!;
  const lb = LINEAR[b]!;
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / XN;
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb;
  const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / ZN;
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  out[o] = 116 * fy - 16;
  out[o + 1] = 500 * (fx - fy);
  out[o + 2] = 200 * (fy - fz);
}

const finv = (t: number) => (t * t * t > EPS ? t * t * t : (116 * t - 16) / KAPPA);
const gamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));

export function labToRgb(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116;
  const x = XN * finv(fy + a / 500);
  const y = finv(fy);
  const z = ZN * finv(fy - b / 200);
  return [
    clamp255(gamma(3.2404542 * x - 1.5371385 * y - 0.4985314 * z)),
    clamp255(gamma(-0.969266 * x + 1.8760108 * y + 0.041556 * z)),
    clamp255(gamma(0.0556434 * x - 0.2040259 * y + 1.0572252 * z)),
  ];
}

export function toHex(rgb: readonly [number, number, number]): string {
  return `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export const deltaE = (L1: number, a1: number, b1: number, L2: number, a2: number, b2: number) => Math.hypot(L1 - L2, a1 - a2, b1 - b2);

/** A plain-language name ("Dark green", "Pale blue") so a palette reads as colors, not just numbers. */
export function colorName(L: number, a: number, b: number): string {
  const chroma = Math.hypot(a, b);
  if (chroma < 9) return L < 18 ? "Black" : L < 38 ? "Charcoal" : L < 62 ? "Gray" : L < 84 ? "Silver" : "White";
  const h = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  let base: string;
  if (h < 25 || h >= 345) base = L > 70 ? "Rose" : "Red";
  else if (h < 55) base = L < 55 ? "Brown" : L > 75 ? "Peach" : "Orange";
  else if (h < 80) base = L < 60 ? "Ochre" : "Gold";
  else if (h < 115) base = L < 60 ? "Olive" : "Yellow";
  else if (h < 170) base = "Green";
  else if (h < 215) base = "Teal";
  else if (h < 290) base = "Blue";
  else if (h < 330) base = "Purple";
  else base = "Pink";
  const prefix = L < 28 ? "Deep " : L < 42 ? "Dark " : L > 88 ? "Pale " : L > 76 && base !== "Peach" && base !== "Rose" ? "Light " : "";
  return `${prefix}${base}`;
}
