import { test } from "node:test";
import assert from "node:assert/strict";
import { RegionIndex } from "../src/engine/geometry.js";
import { buildCottagePage } from "../src/engine/fixtures/cottage.js";
import {
  MAX_ZOOM,
  applyPinch,
  clampViewport,
  fitScale,
  fitViewport,
  focusOn,
  imageToScreen,
  pan,
  screenToImage,
  zoomAt,
  zoomLimits,
  zoomPreset,
} from "../src/engine/viewport.js";

const view = { width: 390, height: 600 };
const content = { width: 1000, height: 1250 };
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

test("fit shows the whole page, centred, with the fit scale as the minimum zoom", () => {
  const vp = fitViewport(view, content);
  near(vp.scale, fitScale(view, content));
  assert.ok(content.width * vp.scale <= view.width && content.height * vp.scale <= view.height);
  near(vp.tx, (view.width - content.width * vp.scale) / 2);
  near(vp.ty, (view.height - content.height * vp.scale) / 2);
});

test("screen and image coordinates round-trip", () => {
  const vp = { scale: 2.5, tx: -120, ty: 33 };
  const p = screenToImage(vp, 200, 300);
  const back = imageToScreen(vp, p.x, p.y);
  near(back.x, 200);
  near(back.y, 300);
});

test("zoom limits: at least 8x, here 12x of fit", () => {
  const { min, max } = zoomLimits(view, content);
  assert.ok(max / min >= 8);
  near(max / min, MAX_ZOOM);
  near(clampViewport({ scale: 100, tx: 0, ty: 0 }, view, content).scale, max);
  near(clampViewport({ scale: 0.0001, tx: 0, ty: 0 }, view, content).scale, min);
});

test("pan cannot drag the page away, and a page smaller than the view stays centred", () => {
  const zoomed = zoomAt(fitViewport(view, content), 195, 300, 6, view, content);
  const far = pan(zoomed, 99999, 99999, view, content);
  assert.ok(far.tx <= 16 && far.ty <= 16, "left and top edges stop at the padding");
  const farBack = pan(zoomed, -99999, -99999, view, content);
  assert.ok(content.width * farBack.scale + farBack.tx >= view.width - 16 - 1e-6, "right edge stops at the padding");
  assert.ok(content.height * farBack.scale + farBack.ty >= view.height - 16 - 1e-6);
  const fit = fitViewport(view, content);
  assert.deepEqual(pan(fit, 80, -80, view, content).tx, fit.tx, "at fit the width axis is centred and cannot move");
});

test("zoomAt keeps the image point under the finger fixed", () => {
  const vp = fitViewport(view, content);
  const before = screenToImage(vp, 250, 200);
  const next = zoomAt(vp, 250, 200, 5, view, content);
  const after = screenToImage(next, 250, 200);
  near(after.x, before.x, 1e-4);
  near(after.y, before.y, 1e-4);
  assert.ok(next.scale > vp.scale * 4.9);
});

test("pinch zooms about the fingers and follows their midpoint (pinch and pan together)", () => {
  const vp = zoomAt(fitViewport(view, content), 195, 300, 3, view, content);
  const anchor = screenToImage(vp, 150, 250);
  const next = applyPinch(vp, { cx: 150, cy: 250, dist: 100 }, { cx: 170, cy: 270, dist: 200 }, view, content);
  near(next.scale, vp.scale * 2, 1e-6);
  const where = screenToImage(next, 170, 270);
  near(where.x, anchor.x, 1e-4);
  near(where.y, anchor.y, 1e-4);
  const limited = applyPinch(vp, { cx: 150, cy: 250, dist: 1 }, { cx: 150, cy: 250, dist: 10000 }, view, content);
  near(limited.scale, zoomLimits(view, content).max);
});

test("double-tap preset zooms in, then returns to fit", () => {
  const fit = fitViewport(view, content);
  const zoomed = zoomPreset(fit, 200, 250, view, content);
  assert.ok(zoomed.scale > fit.scale * 3);
  assert.deepEqual(zoomPreset(zoomed, 200, 250, view, content), fit);
});

test("focusOn centres a region on screen", () => {
  const rect = { x: 480, y: 600, width: 20, height: 20 };
  const vp = focusOn(rect, view, content, 0.3);
  const c = imageToScreen(vp, 490, 610);
  near(c.x, view.width / 2, 1e-4);
  near(c.y, view.height / 2, 1e-4);
  assert.ok(vp.scale > fitScale(view, content));
});

test("hit testing stays aligned with the rendered geometry at any zoom and pan", () => {
  const page = buildCottagePage();
  const index = new RegionIndex(page.regions);
  const knob = page.regions.find((r) => r.clearance < 6.5 && r.paletteId === 3 && r.area < 120)!;
  assert.ok(knob, "found the door knob");
  for (const zoom of [1, 3, 8, 12]) {
    let vp = focusOn(knob.bbox, view, content, 0.3);
    vp = zoomAt(vp, view.width / 2, view.height / 2, (zoomLimits(view, content).min * zoom) / vp.scale, view, content);
    const s = imageToScreen(vp, knob.labelPosition.x, knob.labelPosition.y);
    const p = screenToImage(vp, s.x, s.y);
    assert.equal(index.hitTest(p.x, p.y), knob.id, `at ${zoom}x`);
  }
  // A 1-unit nudge in image space is several pixels at 12x, so a fingertip can land on the small region deliberately.
  const vp = zoomAt(fitViewport(view, content), 195, 300, 12, view, content);
  assert.ok(vp.scale >= 4);
});
