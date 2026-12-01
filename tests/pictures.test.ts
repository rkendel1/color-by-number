import { test } from "node:test";
import assert from "node:assert/strict";
import { RegionIndex } from "../src/engine/geometry.js";
import { ColoringSession } from "../src/engine/session.js";
import { PICTURES, getPicture, loadPage } from "../src/pictures/index.js";

test("there are six distinct starter pictures with unique ids, titles and subjects", () => {
  assert.equal(PICTURES.length, 6);
  for (const key of ["id", "title", "subject"] as const) assert.equal(new Set(PICTURES.map((p) => p[key])).size, 6, key);
  for (const p of PICTURES) assert.equal(p.build().id, p.id, "a picture's id is its page id: projects refer to it");
  assert.equal(getPicture("nope"), undefined);
  assert.equal(loadPage("nope"), undefined);
  assert.equal(loadPage("rosette"), loadPage("rosette"), "built once, shared");
});

for (const picture of PICTURES) {
  test(`${picture.id}: a real page — every region visible and fillable, palette consistent, completable`, () => {
    const page = loadPage(picture.id)!;
    assert.ok(page.regions.length >= 40 && page.regions.length <= 110, `${page.regions.length} regions`);
    assert.ok(page.palette.length >= 6 && page.palette.length <= 18);
    page.regions.forEach((r, i) => assert.equal(r.id, i + 1, "ids are 1..N in painting order"));
    assert.equal(page.palette.reduce((n, c) => n + c.totalRegions, 0), page.regions.length);
    assert.ok(page.palette.every((c) => c.totalRegions > 0), "every palette color is used");
    const index = new RegionIndex(page.regions);
    for (const r of page.regions) {
      assert.equal(index.hitTest(r.labelPosition.x, r.labelPosition.y), r.id, `region ${r.id} is not fully hidden under others`);
      assert.ok(r.clearance >= 1.5, `region ${r.id} has clearance ${r.clearance.toFixed(1)}`);
      // Shapes may run off the edge (the renderer clips to the page); the number and a tappable part must be on it.
      assert.ok(r.labelPosition.x > 0 && r.labelPosition.y > 0 && r.labelPosition.x < page.width && r.labelPosition.y < page.height, `region ${r.id}'s number is on the page`);
    }
    const s = new ColoringSession(page, null, { autoSelect: true });
    for (const r of page.regions) assert.equal(s.tapRegion(index.hitTest(r.labelPosition.x, r.labelPosition.y)).kind, "filled");
    assert.equal(s.isComplete, true);
  });
}

test("the pictures differ in complexity and palette", () => {
  const counts = PICTURES.map((p) => loadPage(p.id)!.regions.length);
  assert.ok(Math.max(...counts) - Math.min(...counts) > 30, counts.join(","));
  assert.ok(new Set(PICTURES.map((p) => loadPage(p.id)!.palette.length)).size >= 4);
});
