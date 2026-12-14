/**
 * Real size and EXIF orientation of a JPEG or PNG, read from the file's headers. Platform-neutral (Uint8Array and
 * DataView only), so the phone shows a price and quality check from the photo's true size, and the server re-checks
 * the same way on the uploaded file.
 */
export interface ImageInfo {
  type: "image/jpeg" | "image/png";
  /** Stored size, before orientation. */
  stored: { width: number; height: number };
  /** EXIF orientation 1..8 (1 = upright). */
  orientation: number;
  /** Size as the person sees it (orientation applied). */
  upright: { width: number; height: number };
}

export interface JpegSegment {
  marker: number;
  /** Byte offset of the FF marker. */
  start: number;
  /** Byte offset of the payload (after the length field) and its end. */
  dataStart: number;
  end: number;
}

/** JPEG marker segments up to the start of scan. */
export function* jpegSegments(b: Uint8Array): Generator<JpegSegment> {
  let o = 2;
  while (o + 4 <= b.length) {
    if (b[o] !== 0xff) return;
    const marker = b[o + 1]!;
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xff) {
      o += marker === 0xff ? 1 : 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return;
    const len = (b[o + 2]! << 8) | b[o + 3]!;
    yield { marker, start: o, dataStart: o + 4, end: o + 2 + len };
    o += 2 + len;
  }
}

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

/** Orientation tag (0x0112) from a TIFF header, or null. */
export function exifOrientation(tiff: Uint8Array): number | null {
  if (tiff.length < 8) return null;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const le = ascii(tiff, 0, 2) === "II";
  const u16 = (o: number) => view.getUint16(o, le);
  const ifd = view.getUint32(4, le);
  if (ifd + 2 > tiff.length) return null;
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > tiff.length) return null;
    if (u16(e) === 0x0112) {
      const v = u16(e + 8);
      return v >= 1 && v <= 8 ? v : null;
    }
  }
  return null;
}

export function readImageInfo(b: Uint8Array): ImageInfo {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length > 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
    const stored = { width: view.getUint32(16), height: view.getUint32(20) };
    return { type: "image/png", stored, orientation: 1, upright: stored };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let stored: { width: number; height: number } | null = null;
    let orientation = 1;
    for (const seg of jpegSegments(b)) {
      if (seg.marker === 0xe1 && ascii(b, seg.dataStart, seg.dataStart + 6) === "Exif\0\0") orientation = exifOrientation(b.subarray(seg.dataStart + 6, seg.end)) ?? orientation;
      // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC).
      if (seg.marker >= 0xc0 && seg.marker <= 0xcf && seg.marker !== 0xc4 && seg.marker !== 0xc8 && seg.marker !== 0xcc) {
        stored = { height: view.getUint16(seg.dataStart + 1), width: view.getUint16(seg.dataStart + 3) };
        break;
      }
    }
    if (!stored) throw new Error("this JPEG has no image size");
    const swap = orientation >= 5 && orientation <= 8;
    return { type: "image/jpeg", stored, orientation, upright: swap ? { width: stored.height, height: stored.width } : stored };
  }
  throw new Error("only JPEG and PNG photos can be printed");
}
