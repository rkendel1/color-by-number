/**
 * Draws a finished Color Anything picture at print resolution, on the server, from its shapes: the same geometry and
 * colors the app colors, not a screenshot or a thumbnail. The output is an 8-bit RGB PNG tagged sRGB (the palette's
 * hex colors are sRGB) with its print resolution in pHYs.
 *
 * Memory stays bounded at any size: the picture is drawn in horizontal bands and streamed through deflate, so a
 * 24 × 36 in print at 300 ppi (7200 × 10800) never holds the whole image.
 *
 * Like the app's own export (src/app/exportImage.ts) a finished picture is drawn without outlines. Shapes are painted
 * in order, a later one covering an earlier one, sampled at pixel centres; anything no shape covers is paper white.
 */
import { createDeflate, crc32 } from "node:zlib";
import { toColoringPage } from "../../src/conversion/adapter.js";
import type { ConversionDocument } from "../../src/conversion/types.js";
import { fromBase64 } from "../../src/backup/base64.js";
import type { ColoringPage } from "../../src/engine/types.js";
import { shades } from "../../src/ui/mono.js";
import { centredCrop, type Rect, type Size } from "../../shared/print/quality.js";

/** What the app uploads for a "finished picture" order: the stored conversion plus which shapes are colored. */
export interface ArtworkBundle {
  v: 1;
  kind: "artwork";
  title: string;
  document: ConversionDocument;
  /** base64 of the geometry asset, exactly as stored on the device. */
  geometry: string;
  filled: number[];
  mono: boolean;
}

export const BUNDLE_MAX_BYTES = 16 * 1024 * 1024;

/** Opens a bundle and checks it is a finished picture. Throws a plain message otherwise. */
export function openBundle(bytes: Uint8Array): { page: ColoringPage; bundle: ArtworkBundle } {
  let bundle: ArtworkBundle;
  try {
    bundle = JSON.parse(Buffer.from(bytes).toString("utf8")) as ArtworkBundle;
  } catch {
    throw new Error("the uploaded picture is not readable");
  }
  if (bundle?.v !== 1 || bundle.kind !== "artwork" || typeof bundle.geometry !== "string" || !Array.isArray(bundle.filled)) throw new Error("the uploaded picture is not in a format this server knows");
  const page = toColoringPage(bundle.document, fromBase64(bundle.geometry), { id: "print", title: String(bundle.title ?? "Picture") });
  const filled = new Set(bundle.filled);
  const missing = page.regions.filter((r) => !filled.has(r.id)).length;
  if (missing > 0) throw new Error(`the picture isn't finished yet (${missing} shapes left to color)`);
  return { page, bundle };
}

const hexToRgb = (hex: string): [number, number, number] => {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.replace(/./g, (c) => c + c) : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** The page's own size, for quality.ts. */
export const pageSize = (page: ColoringPage): Size => ({ width: page.width, height: page.height });

/**
 * Renders `crop` (in page units) of `page` to exactly `out` pixels, `copies` times side by side (quality.ts Layout).
 * Returns the PNG bytes; the file is `out.width * copies` wide.
 */
export async function renderPng(page: ColoringPage, mono: boolean, out: Size, crop: Rect, ppi: number, bandRows = 256, copies = 1): Promise<Buffer> {
  const { width: tile, height } = out;
  if (!(Number.isInteger(tile) && Number.isInteger(height) && tile > 0 && height > 0 && Number.isInteger(copies) && copies >= 1)) throw new Error("bad output size");
  const width = tile * copies;
  if (width * height > 120_000_000) throw new Error("print file would be larger than 120 megapixels");
  const sx = tile / crop.width;
  const sy = height / crop.height;
  const colors = new Map<number, [number, number, number]>(shades(page.palette, mono).map((c) => [c.id, hexToRgb(c.hex)]));
  const regionColor = new Map<number, [number, number, number]>(page.regions.map((r) => [r.id, colors.get(r.paletteId) ?? [255, 255, 255]]));

  const deflate = createDeflate({ level: 6 });
  const compressed: Buffer[] = [];
  deflate.on("data", (c: Buffer) => compressed.push(c));
  const finished = new Promise<void>((resolve, reject) => {
    deflate.on("end", resolve);
    deflate.on("error", reject);
  });
  const write = (buf: Buffer) => new Promise<void>((resolve) => (deflate.write(buf) ? resolve() : deflate.once("drain", resolve)));

  const ids = new Uint16Array(width * bandRows);
  const xs: number[] = [];
  for (let top = 0; top < height; top += bandRows) {
    const rows = Math.min(bandRows, height - top);
    ids.fill(0);
    // Page-unit span of this band, to skip shapes entirely above or below it.
    const pTop = crop.y + top / sy;
    const pBottom = crop.y + (top + rows) / sy;
    for (const region of page.regions) {
      const b = region.bbox;
      if (b.y > pBottom || b.y + b.height < pTop || b.x > crop.x + crop.width || b.x + b.width < crop.x) continue;
      const pts = region.polygon;
      const r0 = Math.max(0, Math.floor((b.y - crop.y) * sy) - top);
      const r1 = Math.min(rows - 1, Math.ceil((b.y + b.height - crop.y) * sy) - top);
      for (let r = r0; r <= r1; r++) {
        const py = crop.y + (top + r + 0.5) / sy; // pixel centre, in page units
        xs.length = 0;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const a = pts[i]!;
          const c = pts[j]!;
          if (a.y > py !== c.y > py) xs.push((a.x + ((py - a.y) / (c.y - a.y)) * (c.x - a.x) - crop.x) * sx);
        }
        if (xs.length < 2) continue;
        xs.sort((p, q) => p - q);
        const row = r * width;
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const from = Math.max(0, Math.ceil(xs[k]! - 0.5));
          const to = Math.min(tile, Math.ceil(xs[k + 1]! - 0.5));
          if (to > from) for (let c = 0; c < copies; c++) ids.fill(region.id, row + c * tile + from, row + c * tile + to);
        }
      }
    }
    const raw = Buffer.alloc((width * 3 + 1) * rows);
    for (let r = 0; r < rows; r++) {
      let o = r * (width * 3 + 1);
      raw[o++] = 0; // filter: none
      for (let x = 0; x < width; x++) {
        const id = ids[r * width + x]!;
        const rgb = id ? regionColor.get(id)! : WHITE;
        raw[o++] = rgb[0];
        raw[o++] = rgb[1];
        raw[o++] = rgb[2];
      }
    }
    await write(raw);
  }
  deflate.end();
  await finished;
  return pngFile(width, height, Buffer.concat(compressed), ppi);
}

const WHITE: [number, number, number] = [255, 255, 255];

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0);
  return Buffer.concat([head, data, crc]);
}

function pngFile(width: number, height: number, idat: Buffer, ppi: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const phys = Buffer.alloc(9);
  const ppm = Math.round(ppi / 0.0254);
  phys.writeUInt32BE(ppm, 0);
  phys.writeUInt32BE(ppm, 4);
  phys[8] = 1; // metres
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("sRGB", Buffer.from([0])), // perceptual
    chunk("pHYs", phys),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** The crop of the page (page units) for a print of shape `area`: centred, like quality.ts. */
export const pageCrop = (page: ColoringPage, area: Size): Rect => centredCrop(pageSize(page), area);
