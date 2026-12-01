import { checksum } from "./hash.js";
import type { AssetRef } from "./types.js";

/**
 * Binary assets: big arrays live here, referenced from the document by size and checksum, never inlined in metadata.
 *
 * geometry ("CAG1"): region count, then per region its vertex count and x,y as int32 in 1/100 page unit (exact for the
 * two-decimal coordinates the engine produces). regionMap ("CAM1"): the region id of every working-copy pixel,
 * run-length coded; it is what lets a page be re-validated, or hit-tested without polygons, later.
 */
export const GEOMETRY_FORMAT = "CAG1";
export const REGION_MAP_FORMAT = "CAM1";

export function encodeGeometry(polygons: Float64Array[]): Uint8Array {
  let bytes = 8;
  for (const p of polygons) bytes += 4 + p.length * 4;
  const out = new Uint8Array(bytes);
  const view = new DataView(out.buffer);
  out.set([0x43, 0x41, 0x47, 0x31]);
  view.setUint32(4, polygons.length, true);
  let o = 8;
  for (const p of polygons) {
    view.setUint32(o, p.length / 2, true);
    o += 4;
    for (let i = 0; i < p.length; i++, o += 4) view.setInt32(o, Math.round(p[i]! * 100), true);
  }
  return out;
}

export function decodeGeometry(bytes: Uint8Array): Float64Array[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 8 || String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!) !== GEOMETRY_FORMAT) throw new Error("not a geometry asset");
  const n = view.getUint32(4, true);
  const out: Float64Array[] = [];
  let o = 8;
  for (let r = 0; r < n; r++) {
    if (o + 4 > bytes.length) throw new Error("geometry asset is truncated");
    const count = view.getUint32(o, true);
    o += 4;
    if (o + count * 8 > bytes.length) throw new Error("geometry asset is truncated");
    const p = new Float64Array(count * 2);
    for (let i = 0; i < p.length; i++, o += 4) p[i] = view.getInt32(o, true) / 100;
    out.push(p);
  }
  return out;
}

function pushVarint(out: number[], v: number) {
  while (v >= 128) {
    out.push((v & 127) | 128);
    v >>>= 7;
  }
  out.push(v);
}

export function encodeRegionMap(ids: Uint16Array, width: number, height: number): Uint8Array {
  const body: number[] = [];
  for (let i = 0; i < ids.length; ) {
    let j = i + 1;
    while (j < ids.length && ids[j] === ids[i]) j++;
    pushVarint(body, ids[i]!);
    pushVarint(body, j - i);
    i = j;
  }
  const out = new Uint8Array(12 + body.length);
  out.set([0x43, 0x41, 0x4d, 0x31]);
  const view = new DataView(out.buffer);
  view.setUint32(4, width, true);
  view.setUint32(8, height, true);
  out.set(body, 12);
  return out;
}

export function decodeRegionMap(bytes: Uint8Array): { ids: Uint16Array; width: number; height: number } {
  if (bytes.length < 12 || String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!) !== REGION_MAP_FORMAT) throw new Error("not a region map asset");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(4, true);
  const height = view.getUint32(8, true);
  const ids = new Uint16Array(width * height);
  let p = 12;
  let i = 0;
  const varint = () => {
    let v = 0;
    let shift = 0;
    for (;;) {
      if (p >= bytes.length) throw new Error("region map is truncated");
      const b = bytes[p++]!;
      v |= (b & 127) << shift;
      if (b < 128) return v;
      shift += 7;
    }
  };
  while (p < bytes.length) {
    const id = varint();
    const run = varint();
    if (i + run > ids.length) throw new Error("region map is larger than its size says");
    ids.fill(id, i, i + run);
    i += run;
  }
  if (i !== ids.length) throw new Error("region map is smaller than its size says");
  return { ids, width, height };
}

export function assetRef(role: AssetRef["role"], format: string, bytes: Uint8Array): AssetRef {
  return { role, format, byteLength: bytes.length, checksum: checksum(bytes) };
}
