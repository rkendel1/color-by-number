/**
 * A minimal writer for layered Photoshop files (PSD, version 1, 8-bit RGB, RLE), which Procreate, Photoshop and most
 * drawing apps open with the layers intact. Each layer is one solid color with its own transparency, which is all a
 * value study needs and keeps the file small.
 */

export interface PsdLayer {
  name: string;
  color: readonly [number, number, number];
  /** The transparency of row `y`, as [length, alpha, length, alpha, …] covering the whole width. */
  alphaRuns(y: number): number[];
}

export interface PsdImage {
  width: number;
  height: number;
  /** Bottom layer first. */
  layers: PsdLayer[];
  /** The flattened picture, one row of one channel (0 red, 1 green, 2 blue) as runs: what previews show. */
  compositeRuns(channel: 0 | 1 | 2, y: number): number[];
  dpi?: number;
}

/** PackBits, from runs. */
function packRuns(runs: number[], out: number[]): void {
  for (let i = 0; i < runs.length; i += 2) {
    let n = runs[i]!;
    const v = runs[i + 1]!;
    while (n > 0) {
      if (n === 1) {
        out.push(0, v); // one literal byte
        n = 0;
      } else {
        const take = Math.min(128, n);
        out.push(257 - take, v);
        n -= take;
      }
    }
  }
}

class Bytes {
  private parts: Uint8Array[] = [];
  length = 0;
  push(part: Uint8Array): void {
    this.parts.push(part);
    this.length += part.length;
  }
  u8(...v: number[]): void {
    this.push(Uint8Array.from(v));
  }
  u16(v: number): void {
    this.u8((v >> 8) & 255, v & 255);
  }
  u32(v: number): void {
    this.u8((v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255);
  }
  ascii(s: string): void {
    this.push(Uint8Array.from(s, (c) => c.charCodeAt(0) & 127));
  }
  done(): Uint8Array {
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const p of this.parts) (out.set(p, at), (at += p.length));
    return out;
  }
}

/** One channel's rows, compressed: the table of row lengths, then the rows. */
function channel(height: number, row: (y: number) => number[]): { counts: Uint8Array; rows: Uint8Array[] } {
  const counts = new Uint8Array(height * 2);
  const rows: Uint8Array[] = [];
  const buffer: number[] = [];
  for (let y = 0; y < height; y++) {
    buffer.length = 0;
    packRuns(row(y), buffer);
    counts[y * 2] = buffer.length >> 8;
    counts[y * 2 + 1] = buffer.length & 255;
    rows.push(Uint8Array.from(buffer));
  }
  return { counts, rows };
}

const size = (c: { counts: Uint8Array; rows: Uint8Array[] }) => c.counts.length + c.rows.reduce((n, r) => n + r.length, 0);

function layerRecord(out: Bytes, width: number, height: number, name: string, channelBytes: number[]): void {
  out.u32(0);
  out.u32(0);
  out.u32(height);
  out.u32(width);
  out.u16(4);
  [-1, 0, 1, 2].forEach((id, i) => {
    out.u16(id & 0xffff);
    out.u32(channelBytes[i]! + 2); // plus the compression marker
  });
  out.ascii("8BIMnorm");
  out.u8(255, 0, 0x08, 0); // opaque, not clipped, visible, filler

  const short = name.slice(0, 31);
  const pascal = new Uint8Array(Math.ceil((short.length + 1) / 4) * 4);
  pascal[0] = short.length;
  for (let i = 0; i < short.length; i++) pascal[i + 1] = short.charCodeAt(i) & 127;

  const unicode = new Bytes();
  unicode.u32(name.length);
  for (let i = 0; i < name.length; i++) unicode.u16(name.charCodeAt(i));
  if (unicode.length % 4) unicode.u16(0);

  out.u32(4 + 4 + pascal.length + 12 + unicode.length);
  out.u32(0); // no mask
  out.u32(0); // no blending ranges
  out.push(pascal);
  out.ascii("8BIMluni");
  out.u32(unicode.length);
  out.push(unicode.done());
}

export function writePsd({ width, height, layers, compositeRuns, dpi = 300 }: PsdImage): Uint8Array {
  const out = new Bytes();
  out.ascii("8BPS");
  out.u16(1);
  out.push(new Uint8Array(6));
  out.u16(3);
  out.u32(height);
  out.u32(width);
  out.u16(8);
  out.u16(3); // RGB
  out.u32(0); // no color mode data

  // Image resources: the print resolution (300 dpi).
  out.u32(28);
  out.ascii("8BIM");
  out.u16(1005);
  out.u16(0);
  out.u32(16);
  for (let i = 0; i < 2; i++) (out.u32(dpi * 65536), out.u16(1), out.u16(2));

  const records = new Bytes();
  const data = new Bytes();
  records.u16(layers.length);
  for (const layer of layers) {
    const solid = (v: number) => channel(height, () => [width, v]);
    const channels = [channel(height, (y) => layer.alphaRuns(y)), solid(layer.color[0]), solid(layer.color[1]), solid(layer.color[2])];
    layerRecord(records, width, height, layer.name, channels.map(size));
    for (const c of channels) {
      data.u16(1); // RLE
      data.push(c.counts);
      for (const r of c.rows) data.push(r);
    }
  }
  const info = records.length + data.length;
  const pad = (4 - (info % 4)) % 4;
  out.u32(4 + info + pad + 4);
  out.u32(info + pad);
  out.push(records.done());
  out.push(data.done());
  out.push(new Uint8Array(pad));
  out.u32(0); // no global layer mask

  out.u16(1); // composite: RLE, all row lengths first, then all rows
  const composite = ([0, 1, 2] as const).map((c) => channel(height, (y) => compositeRuns(c, y)));
  for (const c of composite) out.push(c.counts);
  for (const c of composite) for (const r of c.rows) out.push(r);
  return out.done();
}
