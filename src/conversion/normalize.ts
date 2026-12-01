import { checksum } from "./hash.js";
import { rgbToLab } from "./color.js";
import type { Context } from "./context.js";
import { MAX_SOURCE_PIXELS, MIN_SOURCE_SIDE } from "./profiles.js";
import { ConversionError, type ImageSource } from "./types.js";

export interface CheckedSource {
  /** Dimensions after orientation is applied. */
  width: number;
  height: number;
  orientation: number;
  fingerprint: string;
}

/** Stage "normalize": decide whether these pixels can be used at all, and what they look like once upright. */
export function checkSource(src: ImageSource): CheckedSource {
  if (!src || typeof src !== "object") throw new ConversionError("invalid-image", "normalize", "no image was given");
  const { width, height, data } = src;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new ConversionError("invalid-image", "normalize", `the image size ${width}×${height} is not valid`);
  }
  if (width * height > MAX_SOURCE_PIXELS) {
    throw new ConversionError("too-large", "normalize", `the image is ${width}×${height}; the limit is ${MAX_SOURCE_PIXELS / 1e6} megapixels. Try a smaller copy of the picture.`);
  }
  if (width < MIN_SOURCE_SIDE || height < MIN_SOURCE_SIDE) {
    throw new ConversionError("too-small", "normalize", `the image is only ${width}×${height}; it needs at least ${MIN_SOURCE_SIDE} pixels on each side`);
  }
  if (!(data instanceof Uint8Array || data instanceof Uint8ClampedArray) || data.length !== width * height * 4) {
    throw new ConversionError("invalid-image", "normalize", "the pixel data is not 8-bit RGBA of the stated size");
  }
  const orientation = src.orientation === undefined ? 1 : src.orientation;
  if (!Number.isInteger(orientation) || orientation < 1 || orientation > 8) {
    throw new ConversionError("invalid-image", "normalize", `orientation ${String(src.orientation)} is not an EXIF value (1-8)`);
  }
  const swap = orientation >= 5;
  // Fingerprint a sample of pixels (every 5th) plus the size: identifies the input without hashing every byte of a photo.
  const fingerprint = `${width}x${height}:${checksum(data, 20)}`;
  return { width: swap ? height : width, height: swap ? width : height, orientation, fingerprint };
}

/** Maps a pixel of the upright image to its index in the stored pixels, for each EXIF orientation. */
export function orientedIndex(orientation: number, sw: number, sh: number): (ox: number, oy: number) => number {
  switch (orientation) {
    case 2:
      return (ox, oy) => oy * sw + (sw - 1 - ox);
    case 3:
      return (ox, oy) => (sh - 1 - oy) * sw + (sw - 1 - ox);
    case 4:
      return (ox, oy) => (sh - 1 - oy) * sw + ox;
    case 5:
      return (ox, oy) => ox * sw + oy;
    case 6:
      return (ox, oy) => (sh - 1 - ox) * sw + oy;
    case 7:
      return (ox, oy) => (sh - 1 - ox) * sw + (sw - 1 - oy);
    case 8:
      return (ox, oy) => ox * sw + (sw - 1 - oy);
    default:
      return (ox, oy) => oy * sw + ox;
  }
}

export function processingSize(width: number, height: number, longSide: number): { width: number; height: number } {
  const long = Math.max(width, height);
  const k = Math.min(1, longSide / long);
  return { width: Math.max(8, Math.round(width * k)), height: Math.max(8, Math.round(height * k)) };
}

/**
 * Stage "resize": a box-filtered working copy (RGB, alpha composited over white paper) read straight from the source
 * through the orientation map, so the full-size upright image is never materialised and the source is never touched.
 */
export async function resizeToWorkingCopy(src: ImageSource, checked: CheckedSource, pw: number, ph: number, ctx: Context): Promise<Uint8Array> {
  const sw = src.width;
  const sh = src.height;
  const W = checked.width;
  const H = checked.height;
  const at = orientedIndex(checked.orientation, sw, sh);
  const data = src.data;
  const out = new Uint8Array(pw * ph * 3);
  for (let y = 0; y < ph; y++) {
    const oy0 = Math.floor((y * H) / ph);
    const oy1 = Math.max(oy0 + 1, Math.floor(((y + 1) * H) / ph));
    for (let x = 0; x < pw; x++) {
      const ox0 = Math.floor((x * W) / pw);
      const ox1 = Math.max(ox0 + 1, Math.floor(((x + 1) * W) / pw));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let oy = oy0; oy < oy1; oy++) {
        for (let ox = ox0; ox < ox1; ox++) {
          const i = at(ox, oy) * 4;
          const a = data[i + 3]!;
          if (a === 255) {
            r += data[i]!;
            g += data[i + 1]!;
            b += data[i + 2]!;
          } else {
            const k = 255 - a;
            r += (data[i]! * a + 255 * k) / 255;
            g += (data[i + 1]! * a + 255 * k) / 255;
            b += (data[i + 2]! * a + 255 * k) / 255;
          }
          n++;
        }
      }
      const o = (y * pw + x) * 3;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
    }
    if ((y & 15) === 15) await ctx.pulse();
  }
  return out;
}

export function rgbToLabImage(rgb: Uint8Array, count: number): Float32Array {
  const lab = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) rgbToLab(rgb[i * 3]!, rgb[i * 3 + 1]!, rgb[i * 3 + 2]!, lab, i * 3);
  return lab;
}

/**
 * Edge-preserving smoothing in Lab: noise and fine texture flatten, real edges stay. Without it, photographic grain
 * would shatter every flat area into specks that merging then has to clean up.
 */
export async function bilateral(lab: Float32Array, w: number, h: number, passes: number, sigmaR: number, ctx: Context): Promise<Float32Array> {
  const R = 3;
  const sigmaS = 2;
  const spatial: number[] = [];
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) spatial.push(Math.exp(-(dx * dx + dy * dy) / (2 * sigmaS * sigmaS)));
  const LUT = Math.ceil(9 * sigmaR * sigmaR);
  const range = new Float32Array(LUT);
  for (let i = 0; i < LUT; i++) range[i] = Math.exp(-i / (2 * sigmaR * sigmaR));
  let src = lab;
  for (let pass = 0; pass < passes; pass++) {
    const dst = new Float32Array(src.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 3;
        const L0 = src[p]!;
        const a0 = src[p + 1]!;
        const b0 = src[p + 2]!;
        let sL = 0;
        let sa = 0;
        let sb = 0;
        let sw = 0;
        let k = 0;
        for (let dy = -R; dy <= R; dy++) {
          const yy = y + dy;
          for (let dx = -R; dx <= R; dx++, k++) {
            const xx = x + dx;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
            const q = (yy * w + xx) * 3;
            const dL = src[q]! - L0;
            const da = src[q + 1]! - a0;
            const db = src[q + 2]! - b0;
            const d2 = (dL * dL + da * da + db * db) | 0;
            if (d2 >= LUT) continue;
            const wt = spatial[k]! * range[d2]!;
            sL += src[q]! * wt;
            sa += src[q + 1]! * wt;
            sb += src[q + 2]! * wt;
            sw += wt;
          }
        }
        dst[p] = sL / sw;
        dst[p + 1] = sa / sw;
        dst[p + 2] = sb / sw;
      }
      if ((y & 15) === 15) await ctx.pulse();
    }
    src = dst;
  }
  return src;
}

/** Colour gradient magnitude (Lab units per pixel): how strong an edge in the picture is at each pixel. */
export function gradient(lab: Float32Array, w: number, h: number): Float32Array {
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(w - 1, x + 1);
      const l = (y * w + x0) * 3;
      const r = (y * w + x1) * 3;
      const u = (y0 * w + x) * 3;
      const d = (y1 * w + x) * 3;
      const dx = Math.hypot(lab[r]! - lab[l]!, lab[r + 1]! - lab[l + 1]!, lab[r + 2]! - lab[l + 2]!) / (x1 - x0 || 1);
      const dy = Math.hypot(lab[d]! - lab[u]!, lab[d + 1]! - lab[u + 1]!, lab[d + 2]! - lab[u + 2]!) / (y1 - y0 || 1);
      g[y * w + x] = Math.hypot(dx, dy);
    }
  }
  return g;
}
