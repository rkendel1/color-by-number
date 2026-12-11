import { test } from "node:test";
import assert from "node:assert/strict";
import { GestureRecognizer, TouchFeed } from "../src/engine/gestures.js";
import { RegionIndex } from "../src/engine/geometry.js";
import { ColoringSession } from "../src/engine/session.js";
import { buildCottagePage } from "../src/engine/fixtures/cottage.js";
import { applyPinch, fitViewport, pan, screenToImage, zoomAt, zoomPreset, type Viewport } from "../src/engine/viewport.js";

function rig() {
  const log: string[] = [];
  const g = new GestureRecognizer({
    onTap: (x, y) => log.push(`tap ${x},${y}`),
    onDoubleTap: (x, y) => log.push(`double ${x},${y}`),
    onPan: (dx, dy) => log.push(`pan ${dx},${dy}`),
    onPinch: (a, b) => log.push(`pinch ${(b.dist / a.dist).toFixed(2)}`),
  });
  return { g, log };
}

test("a quick press without movement is a tap, on release", () => {
  const { g, log } = rig();
  g.pointerDown(1, 100, 100, 0);
  assert.deepEqual(log, [], "nothing happens on press");
  g.pointerUp(1, 100, 100, 80);
  assert.deepEqual(log, ["tap 100,100"]);
});

test("small finger wobble is still a tap; real movement is a pan and never a tap", () => {
  const a = rig();
  a.g.pointerDown(1, 100, 100, 0);
  a.g.pointerMove(1, 104, 103, 20);
  a.g.pointerUp(1, 104, 103, 60);
  assert.deepEqual(a.log, ["tap 104,103"]);

  const b = rig();
  b.g.pointerDown(1, 100, 100, 0);
  b.g.pointerMove(1, 130, 100, 20);
  b.g.pointerMove(1, 150, 110, 40);
  b.g.pointerUp(1, 150, 110, 60);
  assert.deepEqual(b.log, ["pan 30,0", "pan 20,10"], "the first pan carries the distance already travelled");
  assert.equal(b.log.some((l) => l.startsWith("tap")), false);
});

test("returning to the start point after panning is not a tap", () => {
  const { g, log } = rig();
  g.pointerDown(1, 100, 100, 0);
  g.pointerMove(1, 160, 100, 20);
  g.pointerMove(1, 100, 100, 40);
  g.pointerUp(1, 100, 100, 60);
  assert.equal(log.some((l) => l.startsWith("tap")), false);
});

test("a long press is not a tap", () => {
  const { g, log } = rig();
  g.pointerDown(1, 5, 5, 0);
  g.pointerUp(1, 5, 5, 900);
  assert.deepEqual(log, []);
});

test("two fingers pinch; lifting them never taps, even if one finger stays down and lifts last", () => {
  const { g, log } = rig();
  g.pointerDown(1, 100, 200, 0);
  g.pointerDown(2, 200, 200, 10);
  g.pointerMove(2, 300, 200, 30);
  g.pointerUp(2, 300, 200, 40);
  g.pointerUp(1, 100, 200, 50);
  assert.deepEqual(log, ["pinch 2.00"]);
  assert.equal(g.active, false);
  g.pointerDown(3, 50, 50, 1000);
  g.pointerUp(3, 50, 50, 1050);
  assert.deepEqual(log.slice(-1), ["tap 50,50"], "the next single tap works again");
});

test("after a pinch, the remaining finger pans without a jump and without tapping", () => {
  const { g, log } = rig();
  g.pointerDown(1, 100, 200, 0);
  g.pointerDown(2, 200, 200, 5);
  g.pointerUp(2, 200, 200, 20);
  g.pointerMove(1, 110, 200, 30);
  g.pointerMove(1, 125, 200, 40);
  g.pointerUp(1, 125, 200, 50);
  assert.deepEqual(log, ["pan 10,0", "pan 15,0"]);
});

test("double tap fires once instead of a second tap; slow or distant second taps are two taps", () => {
  const { g, log } = rig();
  g.pointerDown(1, 100, 100, 0);
  g.pointerUp(1, 100, 100, 50);
  g.pointerDown(1, 102, 101, 150);
  g.pointerUp(1, 102, 101, 200);
  assert.deepEqual(log, ["tap 100,100", "double 102,101"]);

  const slow = rig();
  slow.g.pointerDown(1, 100, 100, 0);
  slow.g.pointerUp(1, 100, 100, 50);
  slow.g.pointerDown(1, 100, 100, 900);
  slow.g.pointerUp(1, 100, 100, 950);
  assert.deepEqual(slow.log, ["tap 100,100", "tap 100,100"]);

  const far = rig();
  far.g.pointerDown(1, 100, 100, 0);
  far.g.pointerUp(1, 100, 100, 50);
  far.g.pointerDown(1, 300, 300, 120);
  far.g.pointerUp(1, 300, 300, 170);
  assert.deepEqual(far.log, ["tap 100,100", "tap 300,300"]);
});

test("a cancelled gesture (the browser took the touch) never taps", () => {
  const { g, log } = rig();
  g.pointerDown(1, 10, 10, 0);
  g.pointerCancel(1);
  g.pointerUp(1, 10, 10, 30);
  assert.deepEqual(log, []);
});

test("mice use a tighter slop than fingers", () => {
  const touch = rig();
  touch.g.pointerDown(1, 0, 0, 0, "touch");
  touch.g.pointerMove(1, 7, 0, 5);
  touch.g.pointerUp(1, 7, 0, 10);
  assert.deepEqual(touch.log, ["tap 7,0"]);
  const mouse = rig();
  mouse.g.pointerDown(1, 0, 0, 0, "mouse");
  mouse.g.pointerMove(1, 7, 0, 5);
  mouse.g.pointerUp(1, 7, 0, 10);
  assert.deepEqual(mouse.log, ["pan 7,0"]);
});

// ---- the whole chain: gestures → viewport → hit test → session

test("through the real chain: panning and pinching over the page never fills, a tap does, on the right region", () => {
  const page = buildCottagePage();
  const index = new RegionIndex(page.regions);
  const session = new ColoringSession(page, null, { autoSelect: true });
  const view = { width: 390, height: 640 };
  const content = { width: page.width, height: page.height };
  let vp: Viewport = fitViewport(view, content);
  const g = new GestureRecognizer({
    onTap: (x, y) => {
      const p = screenToImage(vp, x, y);
      session.tapRegion(index.hitTest(p.x, p.y));
    },
    onDoubleTap: (x, y) => (vp = zoomPreset(vp, x, y, view, content)),
    onPan: (dx, dy) => (vp = pan(vp, dx, dy, view, content)),
    onPinch: (a, b) => (vp = applyPinch(vp, a, b, view, content)),
  });

  // pinch out over the sky, pan around: zero fills
  g.pointerDown(1, 150, 200, 0);
  g.pointerDown(2, 250, 200, 5);
  for (let i = 1; i <= 8; i++) {
    g.pointerMove(1, 150 - i * 8, 200 - i * 3, 10 + i * 8);
    g.pointerMove(2, 250 + i * 8, 200 + i * 3, 10 + i * 8);
  }
  g.pointerUp(2, 314, 224, 100);
  g.pointerUp(1, 86, 176, 105);
  const zoomed = vp.scale;
  assert.ok(zoomed > fitViewport(view, content).scale * 1.5);
  g.pointerDown(3, 200, 300, 1000);
  g.pointerMove(3, 230, 340, 1030);
  g.pointerMove(3, 260, 380, 1060);
  g.pointerUp(3, 260, 380, 1090);
  assert.equal(session.progress().done, 0, "pan and pinch filled nothing");

  // now a tap fills exactly the region under the finger
  const target = screenToImagePoint(vp, 200, 300);
  const expected = index.hitTest(target.x, target.y);
  assert.ok(expected);
  g.pointerDown(4, 200, 300, 3000);
  g.pointerUp(4, 200, 300, 3060);
  assert.equal(session.isFilled(expected!), true);
  assert.equal(session.progress().done, 1);
  void zoomAt;
});

function screenToImagePoint(vp: Viewport, x: number, y: number) {
  return screenToImage(vp, x, y);
}

const finger = (id: number, x: number, y: number) => ({ id, x, y });

test("touch lists: after a pinch whose fingers lift one at a time, the next press is still a tap", () => {
  const { g, log } = rig();
  const t = new TouchFeed(g);
  t.start([finger(1, 100, 100)], 0);
  t.start([finger(2, 200, 100)], 10);
  t.move([finger(1, 50, 100), finger(2, 250, 100)], 20);
  t.end([finger(1, 50, 100)], 30);
  t.move([finger(2, 250, 100)], 40);
  t.end([finger(2, 250, 100)], 50);
  log.length = 0;
  t.start([finger(3, 10, 10)], 1000);
  t.end([finger(3, 10, 10)], 1050);
  assert.deepEqual(log, ["tap 10,10"]);
});

test("touch lists: a finger that vanishes without lifting is forgotten, and fingers elsewhere are ignored", () => {
  const { g, log } = rig();
  const t = new TouchFeed(g);
  t.start([finger(1, 100, 100)], 0);
  t.move([finger(9, 5, 5)], 10); // 1 is gone; 9 never landed here
  assert.deepEqual(log, []);
  t.start([finger(2, 10, 10)], 1000);
  t.end([finger(2, 10, 10)], 1050);
  assert.deepEqual(log, ["tap 10,10"]);
});
