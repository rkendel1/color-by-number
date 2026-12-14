/**
 * Print files: presigned storage URLs, photo preparation (orientation, crop, color profile, transparency) and the
 * finished-picture renderer, checked on real bytes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { presign } from "../../feltkit/print/storage.js";
import { exifOrientation, inspectPhoto, orientAndCrop, preparePhoto } from "../../feltkit/print/photo.js";
import { BUNDLE_MAX_BYTES, openBundle, pageCrop, renderPng, type ArtworkBundle } from "../../feltkit/print/render.js";
import { assess } from "../../shared/print/quality.js";
import { buildUserRecord } from "../../src/pictures/userPictures.js";
import type { ColoringPage } from "../../src/engine/types.js";
import { converted } from "../conversion/helpers.js";

test("presigned URLs: AWS's published SigV4 query-auth example signs to the published signature", () => {
  // https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html (example: GET /test.txt)
  const url = presign(
    { endpoint: "https://s3.amazonaws.com", bucket: "examplebucket", region: "us-east-1", accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" },
    "GET",
    "test.txt",
    86400,
    new Date("2013-05-24T00:00:00Z"),
    {},
    { virtualHost: true },
  );
  assert.equal(new URL(url).host, "examplebucket.s3.amazonaws.com");
  assert.equal(new URL(url).searchParams.get("X-Amz-Signature"), "aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404");
});

test("presigned URLs: path-style, one object, content type bound into an upload's signature, 7 days at most", () => {
  const cfg = { endpoint: "https://fly.storage.tigris.dev", bucket: "ca-prints", region: "auto", accessKeyId: "tid_x", secretAccessKey: "tsec_y" };
  const at = new Date("2026-12-14T12:00:00Z");
  const put = new URL(presign(cfg, "PUT", "orders/po_1/source", 900, at, { "Content-Type": "image/jpeg" }));
  assert.equal(put.pathname, "/ca-prints/orders/po_1/source");
  assert.equal(put.searchParams.get("X-Amz-SignedHeaders"), "content-type;host");
  assert.equal(put.searchParams.get("X-Amz-Expires"), "900");
  const png = new URL(presign(cfg, "PUT", "orders/po_1/source", 900, at, { "Content-Type": "image/png" }));
  assert.notEqual(put.searchParams.get("X-Amz-Signature"), png.searchParams.get("X-Amz-Signature"), "another content type needs another signature");
  assert.doesNotMatch(put.toString(), /tsec_y/, "the secret never appears in a URL");
  assert.throws(() => presign(cfg, "GET", "k", 604_801), /7 days/);
});

/** A JPEG whose stored pixels are left half red, right half blue, with an Exif orientation and an ICC segment. */
function photo(width: number, height: number, orientation: number, icc = true): Buffer {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const left = x < width / 2;
      data[o] = left ? 230 : 20;
      data[o + 1] = 20;
      data[o + 2] = left ? 20 : 230;
      data[o + 3] = 255;
    }
  const plain = jpeg.encode({ width, height, data }, 95).data as Buffer;
  // Exif APP1: "Exif\0\0" + big-endian TIFF with one IFD entry, Orientation (0x0112) SHORT 1 = value
  const tiff = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0, 0, 0]);
  const exifPayload = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), u16(exifPayload.length + 2), exifPayload]);
  const iccPayload = Buffer.concat([Buffer.from("ICC_PROFILE\0", "latin1"), Buffer.from([1, 1]), Buffer.from("FAKE-DISPLAY-P3-PROFILE", "latin1")]);
  const app2 = Buffer.concat([Buffer.from([0xff, 0xe2]), u16(iccPayload.length + 2), iccPayload]);
  return Buffer.concat([plain.subarray(0, 2), app1, ...(icc ? [app2] : []), plain.subarray(2)]);
}
const u16 = (n: number) => Buffer.from([n >> 8, n & 255]);

test("photo: size and orientation are read from the file itself", () => {
  const info = inspectPhoto(photo(64, 48, 6));
  assert.equal(info.type, "image/jpeg");
  assert.deepEqual(info.stored, { width: 64, height: 48 });
  assert.equal(info.orientation, 6);
  assert.deepEqual(info.upright, { width: 48, height: 64 }, "orientation 6 is a quarter turn: upright is portrait");
  assert.equal(exifOrientation(Buffer.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 8, 0, 0, 0, 0, 0])), 8, "little-endian Exif too");
  assert.throws(() => inspectPhoto(Buffer.from("GIF89a....")), /only JPEG and PNG/);
});

test("photo: an upright photo already the print's shape is sent byte for byte as the original", () => {
  const original = photo(60, 40, 1);
  const p = preparePhoto(original, { width: 1500, height: 1000 });
  assert.equal(p.original, true);
  assert.ok(Buffer.compare(p.bytes, original) === 0);
});

test("photo: a rotated photo is turned upright and cropped, and keeps its color profile", () => {
  const original = photo(80, 40, 6); // stored landscape, red left / blue right; upright it is portrait 40×80, red on top
  const p = preparePhoto(original, { width: 1, height: 1 }); // a square print
  assert.equal(p.original, false);
  assert.deepEqual(p.size, { width: 40, height: 40 }, "centred square of the upright 40×80, never enlarged");
  const out = jpeg.decode(p.bytes, { useTArray: true });
  assert.equal(out.width, 40);
  // orientation 6: stored left half (red) ends up at the top; the centred square straddles the middle
  const at = (x: number, y: number) => [out.data[(y * 40 + x) * 4]!, out.data[(y * 40 + x) * 4 + 2]!];
  const [r1, b1] = at(20, 2);
  const [r2, b2] = at(20, 37);
  assert.ok(r1 > 150 && b1 < 100, `top is red, got ${r1},${b1}`);
  assert.ok(b2 > 150 && r2 < 100, `bottom is blue, got ${r2},${b2}`);
  assert.ok(p.bytes.includes(Buffer.from("FAKE-DISPLAY-P3-PROFILE", "latin1")), "ICC profile carried over");
});

test("photo: every EXIF orientation maps the stored pixels to the upright image correctly", () => {
  // 3×2 stored image with distinct pixel values 0..5 (R channel)
  const img = { width: 3, height: 2, data: new Uint8Array(3 * 2 * 4) };
  for (let i = 0; i < 6; i++) img.data[i * 4] = i;
  const upright = (o: number) => {
    const swap = o >= 5;
    const w = swap ? 2 : 3;
    const h = swap ? 3 : 2;
    const out = orientAndCrop({ ...img, data: img.data.map((v, i) => (i % 4 === 3 ? 255 : v)) }, o, { x: 0, y: 0, width: w, height: h });
    return Array.from({ length: w * h }, (_, i) => out[i * 4]);
  };
  // stored:  0 1 2 / 3 4 5
  assert.deepEqual(upright(1), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(upright(2), [2, 1, 0, 5, 4, 3]); // mirrored
  assert.deepEqual(upright(3), [5, 4, 3, 2, 1, 0]); // half turn
  assert.deepEqual(upright(4), [3, 4, 5, 0, 1, 2]); // flipped
  assert.deepEqual(upright(5), [0, 3, 1, 4, 2, 5]); // transposed
  assert.deepEqual(upright(6), [3, 0, 4, 1, 5, 2]); // quarter turn clockwise
  assert.deepEqual(upright(7), [5, 2, 4, 1, 3, 0]); // transverse
  assert.deepEqual(upright(8), [2, 5, 1, 4, 0, 3]); // quarter turn anticlockwise
});

test("photo: a PNG's transparency prints as white paper, not as the color it hides", () => {
  const png = new PNG({ width: 4, height: 4 });
  for (let i = 0; i < 16; i++) png.data.set(i < 8 ? [0, 0, 0, 0] : [10, 200, 10, 255], i * 4); // top half fully transparent black
  const p = preparePhoto(PNG.sync.write(png), { width: 1, height: 1 });
  assert.equal(p.type, "image/png");
  const out = PNG.sync.read(p.bytes);
  assert.deepEqual([...out.data.subarray(0, 4)], [255, 255, 255, 255]);
  assert.deepEqual([...out.data.subarray(12 * 4, 12 * 4 + 4)], [10, 200, 10, 255]);
});

test("render: shapes drawn at the exact output size, painted in order, uncovered paper white, tagged sRGB with its ppi", async () => {
  const page: ColoringPage = {
    id: "t",
    title: "t",
    width: 100,
    height: 50,
    palette: [
      { id: 1, hex: "#ff0000", name: "Red", totalRegions: 1 },
      { id: 2, hex: "#0000ff", name: "Blue", totalRegions: 1 },
    ],
    regions: [
      { id: 1, paletteId: 1, area: 0, labelPosition: { x: 0, y: 0 }, clearance: 1, polygon: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }], bbox: { x: 0, y: 0, width: 100, height: 50 } },
      { id: 2, paletteId: 2, area: 0, labelPosition: { x: 0, y: 0 }, clearance: 1, polygon: [{ x: 50, y: 0 }, { x: 90, y: 0 }, { x: 90, y: 40 }, { x: 50, y: 40 }], bbox: { x: 50, y: 0, width: 40, height: 40 } },
    ],
  };
  const bytes = await renderPng(page, false, { width: 400, height: 200 }, { x: 0, y: 0, width: 100, height: 50 }, 300, 37 /* odd band size */);
  const out = PNG.sync.read(bytes);
  assert.equal(out.width, 400);
  assert.equal(out.height, 200);
  const px = (x: number, y: number) => [...out.data.subarray((y * 400 + x) * 4, (y * 400 + x) * 4 + 3)];
  assert.deepEqual(px(10, 10), [255, 0, 0]);
  assert.deepEqual(px(280, 80), [0, 0, 255], "the later shape covers the earlier one");
  assert.deepEqual(px(280, 190), [255, 0, 0]);
  assert.ok(bytes.includes(Buffer.from("sRGB")) && bytes.includes(Buffer.from("pHYs")));
  const mono = PNG.sync.read(await renderPng(page, true, { width: 40, height: 20 }, { x: 0, y: 0, width: 100, height: 50 }, 300));
  const [r, g, b] = [...mono.data.subarray(0, 3)];
  assert.ok(r === g && g === b, "black and white prints in greys");
});

test("render: a real finished picture from the conversion engine, at a print size, from its stored form", async () => {
  const result = await converted("flowers", "simple");
  const record = buildUserRecord({ id: "u_test", title: "Flowers", result, original: null, crop: { preset: "whole", zoom: 1, cx: 0.5, cy: 0.5, x: 0, y: 0, width: 1, height: 1 }, createdAt: "2026-12-14T00:00:00Z" });
  const ids = result.document.regions.map((r) => r.id);
  const bundle: ArtworkBundle = { v: 1, kind: "artwork", title: "Flowers", document: record.document, geometry: record.geometry, filled: ids, mono: false };
  const bytes = Buffer.from(JSON.stringify(bundle));
  assert.ok(bytes.length < BUNDLE_MAX_BYTES);
  const { page } = openBundle(bytes);
  const a = assess("artwork", { width: page.width, height: page.height }, { area: { width: 1500, height: 2100 }, inches: { width: 5, height: 7 } });
  const png = PNG.sync.read(await renderPng(page, false, a.output, pageCrop(page, a.output), a.ppi));
  assert.deepEqual([png.width, png.height], [a.output.width, a.output.height]);
  const palette = new Set(page.palette.map((c) => c.hex.toLowerCase()));
  let white = 0;
  const seen = new Set<string>();
  for (let i = 0; i < png.width * png.height; i += 97) {
    const hex = `#${[0, 1, 2].map((k) => png.data[i * 4 + k]!.toString(16).padStart(2, "0")).join("")}`;
    if (hex === "#ffffff") white++;
    else seen.add(hex);
  }
  for (const hex of seen) assert.ok(palette.has(hex), `${hex} is one of the picture's colors`);
  assert.ok(white / ((png.width * png.height) / 97) < 0.02, "the shapes cover the page");

  const unfinished = { ...bundle, filled: ids.slice(1) };
  assert.throws(() => openBundle(Buffer.from(JSON.stringify(unfinished))), /isn't finished yet \(1 shapes left/);
  assert.throws(() => openBundle(Buffer.from(JSON.stringify({ ...bundle, geometry: record.geometry.slice(0, -8) + "AAAAAAAA" }))), /does not match|truncated|geometry/);
  assert.throws(() => openBundle(Buffer.from("not json")), /not readable/);
});

test("both sides: the artwork is drawn twice, side by side, identical halves", async () => {
  const page: ColoringPage = {
    id: "t", title: "t", width: 100, height: 100,
    palette: [{ id: 1, hex: "#ff0000", name: "Red", totalRegions: 1 }],
    regions: [{ id: 1, paletteId: 1, area: 0, labelPosition: { x: 0, y: 0 }, clearance: 1, polygon: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 100 }, { x: 0, y: 100 }], bbox: { x: 0, y: 0, width: 30, height: 100 } }],
  };
  const out = PNG.sync.read(await renderPng(page, false, { width: 50, height: 50 }, { x: 0, y: 0, width: 100, height: 100 }, 300, 16, 2));
  assert.deepEqual([out.width, out.height], [100, 50]);
  const px = (x: number, y: number) => [...out.data.subarray((y * 100 + x) * 4, (y * 100 + x) * 4 + 3)];
  for (const y of [0, 25, 49]) for (let x = 0; x < 50; x++) assert.deepEqual(px(x, y), px(x + 50, y), `column ${x} row ${y}`);
  assert.deepEqual(px(5, 5), [255, 0, 0]);
  assert.deepEqual(px(55, 5), [255, 0, 0], "the second copy starts with the picture's left edge");
  assert.deepEqual(px(40, 5), [255, 255, 255]);
});

test("both sides: a photo is cropped once and repeated, never enlarged", () => {
  const original = photo(80, 40, 6); // upright 40×80
  const p = preparePhoto(original, { width: 1, height: 1 }, 2);
  assert.equal(p.original, false);
  assert.deepEqual(p.size, { width: 80, height: 40 }, "two 40×40 squares");
  const out = jpeg.decode(p.bytes, { useTArray: true });
  const red = (x: number, y: number) => out.data[(y * 80 + x) * 4]!;
  assert.ok(Math.abs(red(20, 2) - red(60, 2)) < 12 && Math.abs(red(20, 37) - red(60, 37)) < 12, "halves match");
  assert.ok(p.bytes.includes(Buffer.from("FAKE-DISPLAY-P3-PROFILE", "latin1")), "ICC profile carried over");
});
