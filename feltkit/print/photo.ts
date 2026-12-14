/**
 * Prepares the person's original photo for printing, on the server:
 *
 * 1. reads its real size and EXIF orientation from the file itself (never trusts what the app says);
 * 2. if the photo is already upright and already the print's shape, sends the original bytes untouched;
 * 3. otherwise decodes it, applies the orientation, cuts the centred crop, and re-encodes it (JPEG quality 95, or PNG),
 *    carrying the photo's embedded ICC color profile over so an iPhone's Display P3 colors are not reinterpreted as sRGB.
 *
 * Pixels are never added: the crop is sent at its own resolution, and the vendor scales it to the print. Quality
 * against the print size is decided by quality.ts from these real numbers.
 */
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { centredCrop, type Rect, type Size } from "../../shared/print/quality.js";
import { exifOrientation, jpegSegments, readImageInfo, type ImageInfo } from "../../shared/print/imageInfo.js";

export const PHOTO_MAX_PIXELS = 60_000_000;
export const PHOTO_MAX_BYTES = 40 * 1024 * 1024;

export type PhotoInfo = ImageInfo;
export { exifOrientation };

/** Size and orientation from the file itself (shared/print/imageInfo.ts; the phone uses the same reader). */
export const inspectPhoto = (bytes: Uint8Array): PhotoInfo => readImageInfo(bytes);

/** ICC profile segments (APP2 "ICC_PROFILE") to carry into a re-encoded JPEG. */
function iccSegments(b: Buffer): Buffer[] {
  return [...jpegSegments(b)].filter((s) => s.marker === 0xe2 && b.subarray(s.dataStart, s.dataStart + 12).toString("latin1") === "ICC_PROFILE\0").map((s) => Buffer.from(b.subarray(s.start, s.end)));
}

export interface PreparedPhoto {
  bytes: Buffer;
  type: "image/jpeg" | "image/png";
  ext: "jpg" | "png";
  size: Size;
  /** True when the original file is sent unchanged. */
  original: boolean;
}

/** The photo, upright and cut to `shape`'s proportions (centred), `copies` times side by side (quality.ts Layout). */
export function preparePhoto(bytes: Uint8Array, shape: Size, copies = 1): PreparedPhoto {
  if (bytes.byteLength > PHOTO_MAX_BYTES) throw new Error(`the photo is larger than ${PHOTO_MAX_BYTES / 1024 / 1024} MB`);
  const info = inspectPhoto(bytes);
  if (info.stored.width * info.stored.height > PHOTO_MAX_PIXELS) throw new Error(`the photo is larger than ${PHOTO_MAX_PIXELS / 1e6} megapixels`);
  const crop = centredCrop(info.upright, shape);
  const whole = crop.width === info.upright.width && crop.height === info.upright.height;
  const ext = info.type === "image/png" ? "png" : "jpg";
  // A PNG is always redrawn (losslessly): transparency is flattened onto white paper rather than left to the vendor.
  if (info.type === "image/jpeg" && info.orientation === 1 && whole && copies === 1) return { bytes: Buffer.from(bytes), type: info.type, ext, size: info.upright, original: true };

  const decoded =
    info.type === "image/png"
      ? (() => {
          const p = PNG.sync.read(Buffer.from(bytes));
          return { width: p.width, height: p.height, data: p.data as Buffer };
        })()
      : jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: PHOTO_MAX_PIXELS / 1e6, maxMemoryUsageInMB: 1024 });
  const out = repeatAcross(orientAndCrop(decoded, info.orientation, crop), crop.width, crop.height, copies);
  const size = { width: crop.width * copies, height: crop.height };
  if (info.type === "image/png") {
    const png = new PNG(size);
    png.data = Buffer.from(out.buffer, out.byteOffset, out.byteLength);
    return { bytes: PNG.sync.write(png), type: info.type, ext, size, original: false };
  }
  const encoded = jpeg.encode({ ...size, data: out }, 95).data as Buffer;
  return { bytes: withSegments(encoded, iccSegments(Buffer.from(bytes))), type: info.type, ext, size, original: false };
}

/** RGBA rows of `width` pixels, each repeated `copies` times along the row. */
export function repeatAcross(rgba: Uint8Array, width: number, height: number, copies: number): Uint8Array {
  if (copies === 1) return rgba;
  const row = width * 4;
  const out = new Uint8Array(row * copies * height);
  for (let y = 0; y < height; y++) for (let c = 0; c < copies; c++) out.set(rgba.subarray(y * row, (y + 1) * row), (y * copies + c) * row);
  return out;
}

/** Inserts segments right after SOI (and after JFIF APP0 if present). */
function withSegments(jpg: Buffer, segments: Buffer[]): Buffer {
  if (segments.length === 0) return jpg;
  let at = 2;
  if (jpg[2] === 0xff && jpg[3] === 0xe0) at = 4 + jpg.readUInt16BE(4);
  return Buffer.concat([jpg.subarray(0, at), ...segments, jpg.subarray(at)]);
}

/**
 * RGBA pixels of the upright image's `crop`, read straight from the stored (unrotated) pixels. For each output pixel
 * (x, y) in upright coordinates, the stored pixel is found by inverting the EXIF transform.
 */
export function orientAndCrop(img: { width: number; height: number; data: Uint8Array }, orientation: number, crop: Rect): Uint8Array {
  const W = img.width;
  const H = img.height;
  const out = new Uint8Array(crop.width * crop.height * 4);
  for (let y = 0; y < crop.height; y++) {
    for (let x = 0; x < crop.width; x++) {
      const ux = crop.x + x;
      const uy = crop.y + y;
      let sx: number;
      let sy: number;
      switch (orientation) {
        case 2: sx = W - 1 - ux; sy = uy; break;
        case 3: sx = W - 1 - ux; sy = H - 1 - uy; break;
        case 4: sx = ux; sy = H - 1 - uy; break;
        case 5: sx = uy; sy = ux; break;
        case 6: sx = uy; sy = H - 1 - ux; break;
        case 7: sx = W - 1 - uy; sy = H - 1 - ux; break;
        case 8: sx = W - 1 - uy; sy = ux; break;
        default: sx = ux; sy = uy;
      }
      const s = (sy * W + sx) * 4;
      const d = (y * crop.width + x) * 4;
      const a = img.data[s + 3]!;
      // Composite over white paper: a transparent pixel prints as paper, not as whatever color it hides.
      out[d] = a === 255 ? img.data[s]! : Math.round((img.data[s]! * a + 255 * (255 - a)) / 255);
      out[d + 1] = a === 255 ? img.data[s + 1]! : Math.round((img.data[s + 1]! * a + 255 * (255 - a)) / 255);
      out[d + 2] = a === 255 ? img.data[s + 2]! : Math.round((img.data[s + 2]! * a + 255 * (255 - a)) / 255);
      out[d + 3] = 255;
    }
  }
  return out;
}
