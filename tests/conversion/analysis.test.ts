import { test } from "node:test";
import assert from "node:assert/strict";
import { blobSurvives, boundaryJustification, findBlobs, regionBudget, regionShapes, subjectProxy } from "../../src/conversion/analysis.js";

const grid = (w: number, h: number, f: (x: number, y: number) => number) => {
  const a = new Int32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[y * w + x] = f(x, y);
  return a;
};

test("region shapes: a blob is ~1, a thin strip is large, areas and centroids are right", () => {
  const w = 60, h = 40;
  const labels = grid(w, h, (x, y) => (y === 5 && x >= 5 && x < 55 ? 1 : x >= 20 && x < 30 && y >= 20 && y < 30 ? 2 : 0));
  const s = regionShapes(labels, w, h, 3);
  assert.equal(s.area[2], 100);
  assert.ok(Math.abs(s.cx[2]! - 24.5) < 1e-9 && Math.abs(s.cy[2]! - 24.5) < 1e-9);
  assert.ok(s.elongation[2]! < 1.2, `square ${s.elongation[2]}`);
  assert.ok(s.elongation[1]! > 10, `strip ${s.elongation[1]}`);
});

test("boundary justification: a boundary on a strong edge is 'strong', one through a smooth area is 'weak'", () => {
  const w = 20, h = 10;
  const labels = grid(w, h, (x) => (x < 10 ? 0 : 1));
  const smooth = new Float32Array(w * h).fill(0.2);
  const edge = new Float32Array(w * h).fill(0.2);
  for (let y = 0; y < h; y++) (edge[y * w + 9] = 9), (edge[y * w + 10] = 9);
  const a = boundaryJustification(labels, smooth, w, h);
  const b = boundaryJustification(labels, edge, w, h);
  assert.equal(a.length, 10);
  assert.equal(a.weakFraction, 1);
  assert.equal(b.strongFraction, 1);
  assert.equal(b.weakFraction, 0);
});

test("subject proxy: a bright disc on a dull background becomes the subject, and the budget compares density", () => {
  const w = 80, h = 80;
  const lab = new Float32Array(w * h * 3);
  const grad = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const inside = Math.hypot(x - 40, y - 40) < 14;
    lab.set(inside ? [80, 40, 30] : [40, 0, 0], (y * w + x) * 3);
    grad[y * w + x] = Math.abs(Math.hypot(x - 40, y - 40) - 14) < 1.5 ? 8 : 0.1;
  }
  const mask = subjectProxy(lab, grad, w, h, 0.2);
  assert.equal(mask.data[40 * w + 40], 1, "the disc centre is subject");
  assert.equal(mask.data[2 * w + 2], 0, "the corner is background");
  assert.ok(Math.abs(mask.fraction - 0.2) < 0.1);
  // 12 regions packed into the disc, 2 in the rest: the subject gets far more detail.
  const labels = grid(w, h, (x, y) => (Math.hypot(x - 40, y - 40) < 14 ? 2 + (Math.floor(x / 10) + 3 * Math.floor(y / 10)) % 12 : x < 40 ? 0 : 1));
  const n = 14;
  const budget = regionBudget(regionShapes(labels, w, h, n), mask, n);
  assert.ok(budget.densityRatio > 3, `ratio ${budget.densityRatio}`);
});

test("small structures: a dark spot on a light field is found, and 'survives' only if it has its own region", () => {
  const w = 60, h = 60;
  const lab = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) lab.set([80, 0, 0], i * 3);
  for (let y = 27; y <= 33; y++) for (let x = 27; x <= 33; x++) lab.set([20, 0, 0], (y * w + x) * 3);
  const blobs = findBlobs(lab, w, h);
  assert.ok(blobs.length >= 1 && Math.hypot(blobs[0]!.x - 30, blobs[0]!.y - 30) < 3, JSON.stringify(blobs[0]));
  const mean = (spot: number) => Float64Array.from([80, 0, 0, spot, 0, 0]);
  const kept = grid(w, h, (x, y) => (x >= 27 && x <= 33 && y >= 27 && y <= 33 ? 1 : 0));
  assert.equal(blobSurvives(blobs[0]!, kept, mean(20), w, h), true);
  assert.equal(blobSurvives(blobs[0]!, new Int32Array(w * h), Float64Array.from([80, 0, 0]), w, h), false, "swallowed into the background");
});
