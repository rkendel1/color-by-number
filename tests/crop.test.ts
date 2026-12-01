import assert from "node:assert/strict";
import test from "node:test";
import { MAX_ZOOM, aspectOf, centeredView, clampView, cropRect, panBy, workingSize, zoomBy } from "../src/app/crop.js";

const W = 4000;
const H = 3000;

test("shapes: the whole photo keeps its own shape, the presets are fixed", () => {
  assert.equal(aspectOf("whole", W, H), 4 / 3);
  assert.equal(aspectOf("square", W, H), 1);
  assert.equal(aspectOf("portrait", W, H), 3 / 4);
  assert.equal(aspectOf("wide", W, H), 16 / 9);
});

test("the starting crop is the largest one of that shape, centered", () => {
  assert.deepEqual(cropRect(W, H, 1, centeredView(W, H)), { x: 500, y: 0, width: 3000, height: 3000 });
  assert.deepEqual(cropRect(W, H, aspectOf("whole", W, H), centeredView(W, H)), { x: 0, y: 0, width: W, height: H });
  const p = cropRect(W, H, 3 / 4, centeredView(W, H));
  assert.equal(p.height, 3000);
  assert.equal(p.width, 2250);
});

test("zooming in shows less of the photo, never outside it, and never beyond the limit", () => {
  const a = 1;
  let v = centeredView(W, H);
  v = zoomBy(W, H, a, v, 2);
  assert.deepEqual(cropRect(W, H, a, v), { x: 1250, y: 750, width: 1500, height: 1500 });
  v = zoomBy(W, H, a, v, 1000);
  assert.equal(v.zoom, MAX_ZOOM);
  assert.equal(zoomBy(W, H, a, centeredView(W, H), 0.1).zoom, 1, "cannot zoom out past the whole shape");
});

test("zooming keeps the point under the finger in place", () => {
  const a = 1;
  const v0 = centeredView(W, H);
  const before = cropRect(W, H, a, v0);
  const pointBefore = { x: before.x + 0.25 * before.width, y: before.y + 0.75 * before.height };
  const v1 = zoomBy(W, H, a, v0, 2, 0.25, 0.75);
  const after = cropRect(W, H, a, v1);
  const pointAfter = { x: after.x + 0.25 * after.width, y: after.y + 0.75 * after.height };
  assert.ok(Math.abs(pointAfter.x - pointBefore.x) <= 2 && Math.abs(pointAfter.y - pointBefore.y) <= 2);
});

test("dragging moves the photo with the finger and stops at its edges", () => {
  const a = 1;
  let v = zoomBy(W, H, a, centeredView(W, H), 2);
  const start = cropRect(W, H, a, v);
  v = panBy(W, H, a, v, 100, 0, 300); // drag right by 100 px of a 300 px frame => see more to the left
  assert.ok(cropRect(W, H, a, v).x < start.x);
  v = panBy(W, H, a, v, 1e6, 1e6, 300);
  const corner = cropRect(W, H, a, v);
  assert.equal(corner.x, 0);
  assert.equal(corner.y, 0);
  v = panBy(W, H, a, v, -1e6, -1e6, 300);
  const far = cropRect(W, H, a, v);
  assert.equal(far.x + far.width, W);
  assert.equal(far.y + far.height, H);
});

test("bad numbers never produce a crop outside the photo", () => {
  for (const view of [{ zoom: NaN, cx: NaN, cy: NaN }, { zoom: -3, cx: -1e9, cy: 1e9 }, { zoom: 99, cx: 0, cy: 0 }]) {
    const r = cropRect(W, H, 4 / 3, view);
    assert.ok(r.x >= 0 && r.y >= 0 && r.width >= 1 && r.height >= 1 && r.x + r.width <= W && r.y + r.height <= H, JSON.stringify(r));
    const c = clampView(W, H, 4 / 3, view);
    assert.ok(Number.isFinite(c.zoom) && Number.isFinite(c.cx) && Number.isFinite(c.cy));
  }
});

test("the picture handed to the engine is the crop scaled down, never up", () => {
  assert.deepEqual(workingSize({ x: 0, y: 0, width: 4000, height: 3000 }), { width: 1280, height: 960 });
  assert.deepEqual(workingSize({ x: 0, y: 0, width: 600, height: 400 }), { width: 600, height: 400 });
});
