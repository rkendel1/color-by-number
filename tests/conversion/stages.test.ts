import { test } from "node:test";
import assert from "node:assert/strict";
import { Context } from "../../src/conversion/context.js";
import { colorName, labToRgb, rgbToLab } from "../../src/conversion/color.js";
import { checkSource, orientedIndex, processingSize, resizeToWorkingCopy } from "../../src/conversion/normalize.js";
import { quantize } from "../../src/conversion/quantize.js";
import { slic } from "../../src/conversion/slic.js";
import { cleanup } from "../../src/conversion/merge.js";
import { boundaryDistance, compact, labelPoints, pieceCounts } from "../../src/conversion/raster.js";
import { gradient } from "../../src/conversion/normalize.js";
import { encodeGeometry, decodeGeometry, encodeRegionMap, decodeRegionMap } from "../../src/conversion/assets.js";
import { fixture } from "../../src/conversion/fixtures/synthetic.js";

const ctx = () => new Context({});

test("colors: sRGB ↔ Lab round-trips, and palette names are readable", () => {
  for (const [r, g, b] of [[0, 0, 0], [255, 255, 255], [200, 30, 40], [20, 160, 90], [90, 120, 220]] as const) {
    const lab = new Float64Array(3);
    rgbToLab(r, g, b, lab, 0);
    const back = labToRgb(lab[0]!, lab[1]!, lab[2]!);
    assert.deepEqual(back, [r, g, b]);
  }
  const lab = new Float64Array(3);
  rgbToLab(255, 255, 255, lab, 0);
  assert.ok(Math.abs(lab[0]! - 100) < 0.1);
  rgbToLab(30, 100, 40, lab, 0);
  assert.equal(colorName(lab[0]!, lab[1]!, lab[2]!), "Dark Green");
});

test("orientation: every EXIF value maps the stored pixels to the upright picture", () => {
  const sw = 3;
  const sh = 2;
  const stored = new Uint8ClampedArray(sw * sh * 4);
  for (let i = 0; i < sw * sh; i++) stored.set([i * 10, 0, 0, 255], i * 4);
  const src = { width: sw, height: sh, data: stored };
  // Independent statement of what each orientation means: where the upright pixel (x, y) comes from.
  const from: Record<number, (x: number, y: number) => [number, number]> = {
    1: (x, y) => [x, y],
    2: (x, y) => [sw - 1 - x, y],
    3: (x, y) => [sw - 1 - x, sh - 1 - y],
    4: (x, y) => [x, sh - 1 - y],
    5: (x, y) => [y, x],
    6: (x, y) => [y, sh - 1 - x],
    7: (x, y) => [sw - 1 - y, sh - 1 - x],
    8: (x, y) => [sw - 1 - y, x],
  };
  for (let o = 1; o <= 8; o++) {
    const W = o >= 5 ? sh : sw;
    const H = o >= 5 ? sw : sh;
    const at = orientedIndex(o, sw, sh);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const [sx, sy] = from[o]!(x, y);
        assert.equal(at(x, y), sy * sw + sx, `orientation ${o} at (${x},${y})`);
      }
    }
  }
  // Orientation 6 ("rotate 90° clockwise to view"): the stored top-left pixel appears at the upright top-right.
  assert.equal(orientedIndex(6, sw, sh)(sh - 1, 0), 0);
  void src;
});

test("normalize rejects what cannot be a picture, naming the stage and the reason", () => {
  const ok = fixture("portrait").image;
  const cases: Array<[string, unknown, RegExp, string]> = [
    ["no image", undefined, /no image/, "invalid-image"],
    ["zero width", { width: 0, height: 10, data: new Uint8Array(0) }, /not valid/, "invalid-image"],
    ["fractional size", { width: 10.5, height: 10, data: new Uint8Array(420) }, /not valid/, "invalid-image"],
    ["NaN", { width: NaN, height: 10, data: new Uint8Array(0) }, /not valid/, "invalid-image"],
    ["data too short", { width: 20, height: 20, data: new Uint8Array(10) }, /8-bit RGBA/, "invalid-image"],
    ["wrong array type", { width: 10, height: 10, data: new Float32Array(400) }, /8-bit RGBA/, "invalid-image"],
    ["tiny", { width: 4, height: 4, data: new Uint8Array(64) }, /at least 8/, "too-small"],
    ["huge (declared)", { width: 20000, height: 20000, data: new Uint8Array(4) }, /megapixels/, "too-large"],
    ["bad orientation", { ...ok, orientation: 9 }, /EXIF/, "invalid-image"],
  ];
  for (const [name, input, message, code] of cases) {
    assert.throws(
      () => checkSource(input as never),
      (e: any) => e.name === "ConversionError" && e.stage === "normalize" && e.code === code && message.test(e.message),
      name,
    );
  }
  assert.doesNotThrow(() => checkSource(ok));
});

test("resize: reads through orientation, composites transparency over white, never touches the source", async () => {
  const w = 16;
  const h = 8;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set(i < 64 ? [255, 0, 0, 255] : [0, 0, 255, 0], i * 4); // top half red, bottom half transparent
  const before = Uint8ClampedArray.from(data);
  const checked = checkSource({ width: w, height: h, data });
  const rgb = await resizeToWorkingCopy({ width: w, height: h, data }, checked, 8, 4, ctx());
  assert.deepEqual([...rgb.slice(0, 3)], [255, 0, 0]);
  assert.deepEqual([...rgb.slice((3 * 8) * 3, (3 * 8) * 3 + 3)], [255, 255, 255], "transparent pixels become white paper");
  assert.deepEqual(data, before, "the source pixels are untouched");
  assert.deepEqual(processingSize(4000, 3000, 360), { width: 360, height: 270 });
  assert.deepEqual(processingSize(100, 80, 360), { width: 100, height: 80 }, "never upscales");
});

test("quantize keeps a rare but distinct color (the eyes-vanish regression)", async () => {
  // 98.5% skin tones in a gradient, 1.5% saturated blue: median cut alone drops the blue.
  const n = 20000;
  const lab = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const blue = i % 67 === 0;
    const t = i / n;
    const px = blue ? [52, -3, -22] : [78 + t * 6, 8 + t * 3, 16 + t * 3];
    lab.set(px, i * 3);
  }
  const centers = await quantize(lab, n, 6, 5, ctx());
  let hasBlue = false;
  for (let c = 0; c < centers.length / 3; c++) if (Math.abs(centers[c * 3 + 2]! + 22) < 6 && Math.abs(centers[c * 3]! - 52) < 8) hasBlue = true;
  assert.ok(hasBlue, `no blue in ${Array.from({ length: centers.length / 3 }, (_, c) => [...centers.slice(c * 3, c * 3 + 3)].map(Math.round).join(",")).join(" | ")}`);
  const none = await quantize(new Float32Array(1000 * 3).fill(50), 1000, 8, 5, ctx());
  assert.equal(none.length / 3, 1, "a flat image has one color, not eight");
});

test("segmentation: every superpixel is connected, and the count is near the request", async () => {
  const f = fixture("flowers").image;
  const w = 160;
  const h = 120;
  const lab = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgbToLab(f.data[((y * 3) * f.width + x * 3) * 4]!, f.data[((y * 3) * f.width + x * 3) * 4 + 1]!, f.data[((y * 3) * f.width + x * 3) * 4 + 2]!, lab, (y * w + x) * 3);
  const sp = await slic(lab, gradient(lab, w, h), w, h, 300, 9, 6, ctx());
  const pieces = pieceCounts(sp.labels, w, h, sp.count);
  assert.ok(pieces.every((c) => c === 1), "each superpixel is a single 4-connected piece");
  // Busy images split some superpixels into several connected pieces, so the count can exceed the request.
  assert.ok(sp.count > 200 && sp.count < 1000, `${sp.count} superpixels for a request of 300`);
  assert.ok(sp.labels.every((l) => l >= 0 && l < sp.count));
});

function grid(w: number, h: number, f: (x: number, y: number) => number): Int32Array {
  const a = new Int32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[y * w + x] = f(x, y);
  return compact(a).labels;
}

test("cleanup absorbs specks and slivers but not fragments that together form a real region", async () => {
  const w = 60;
  const h = 40;
  const lab = new Float32Array(w * h * 3);
  const regionOf = (x: number, y: number) => {
    if (x >= 20 && x < 40 && y >= 15 && y < 25) return 2 + Math.floor((x - 20) / 5); // an "eye": four 5×10 pieces side by side
    if (x === 5 && y < 30) return 7; // a 1-pixel-wide line
    if (x === 50 && y === 30) return 8; // a single-pixel speck
    return 1;
  };
  const labels = grid(w, h, regionOf);
  for (let p = 0; p < w * h; p++) {
    const x = p % w;
    const y = (p - x) / w;
    const r = regionOf(x, y);
    lab.set(r >= 2 && r <= 5 ? [95, 0, 2] : r === 7 ? [20, 0, 0] : [80, 9, 17], p * 3);
  }
  const before = Math.max(...labels) + 1;
  const result = await cleanup(labels, w, h, lab, gradient(lab, w, h), before, { minArea: 80, minRadius: 1.2 }, ctx());
  const eyeLabel = result.labels[17 * w + 30]!;
  let eye = 0;
  for (const l of result.labels) if (l === eyeLabel) eye++;
  assert.equal(eye, 20 * 10, "the four pieces joined into one eye and stayed");
  assert.notEqual(eyeLabel, result.labels[2 * w + 2], "the eye is not swallowed by the skin");
  assert.equal(result.labels[30 * w + 50], result.labels[30 * w + 49], "the speck was absorbed");
  assert.equal(result.labels[10 * w + 5], result.labels[10 * w + 4], "the 1-pixel line was absorbed");
  assert.equal(result.count, 2, "skin and eye remain");
});

test("label points: the pole of inaccessibility, inside the region, in the roomiest part", () => {
  const w = 30;
  const h = 30;
  // An L shape: a centroid would fall in the notch; the roomiest point is in the thick arm.
  const labels = grid(w, h, (x, y) => (y >= 20 || x < 10 ? 1 : 0));
  const dist = boundaryDistance(labels, w, h);
  const pts = labelPoints(labels, dist, w, h, 2);
  const L = pts[labels[25 * w + 3]!]!;
  assert.equal(labels[Math.floor(L.y) * w + Math.floor(L.x)], labels[25 * w + 3]);
  assert.ok(L.radius >= 4.5, `radius ${L.radius}`);
  const sq = labels[5 * w + 20]!;
  assert.ok(pts[sq]!.x > 10 && pts[sq]!.y < 20, "the other region's point lies in that region");
});

test("assets round-trip exactly, and truncation is detected", () => {
  const polys = [Float64Array.from([0, 0, 10.25, 0, 10.25, 7.5]), Float64Array.from([1, 1, 2, 1, 2, 2, 1, 2])];
  assert.deepEqual(decodeGeometry(encodeGeometry(polys)), polys);
  const ids = new Uint16Array(50 * 20);
  for (let i = 0; i < ids.length; i++) ids[i] = 1 + ((i * 7) % 300 > 150 ? 299 : 0) + (i % 50 > 25 ? 1 : 0);
  const map = decodeRegionMap(encodeRegionMap(ids, 50, 20));
  assert.deepEqual([map.width, map.height], [50, 20]);
  assert.deepEqual(map.ids, ids);
  assert.throws(() => decodeGeometry(encodeGeometry(polys).slice(0, 20)), /truncated/);
  assert.throws(() => decodeRegionMap(encodeRegionMap(ids, 50, 20).slice(0, 14)), /smaller|truncated/);
  assert.throws(() => decodeGeometry(new Uint8Array([1, 2, 3])), /not a geometry/);
});
