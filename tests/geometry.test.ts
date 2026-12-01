import { test } from "node:test";
import assert from "node:assert/strict";
import { RegionIndex, pointInPolygon, polygonArea } from "../src/engine/geometry.js";
import { buildPage } from "../src/engine/page.js";
import { buildCottagePage } from "../src/engine/fixtures/cottage.js";
import { poly, rect } from "../src/engine/fixtures/shapes.js";

const palette = [{ id: 1, hex: "#fff", name: "a" }];

test("point in polygon handles concave shapes", () => {
  const u = poly([0, 0], [30, 0], [30, 30], [20, 30], [20, 10], [10, 10], [10, 30], [0, 30]);
  assert.equal(pointInPolygon(5, 20, u), true);
  assert.equal(pointInPolygon(25, 20, u), true);
  assert.equal(pointInPolygon(15, 20, u), false, "the notch of the U is outside");
  assert.equal(pointInPolygon(15, 5, u), true);
  assert.equal(polygonArea(rect(0, 0, 4, 5)), 20);
});

test("hit testing returns the topmost visible region, null outside, and labels land in visible parts", () => {
  const page = buildPage({
    id: "t",
    title: "t",
    width: 100,
    height: 100,
    palette,
    shapes: [
      { paletteId: 1, polygon: rect(0, 0, 100, 100) },
      { paletteId: 1, polygon: rect(20, 20, 60, 60) },
      { paletteId: 1, polygon: rect(48, 20, 4, 60) },
    ],
  });
  const index = new RegionIndex(page.regions);
  assert.equal(index.hitTest(5, 5), 1);
  assert.equal(index.hitTest(30, 50), 2);
  assert.equal(index.hitTest(50, 50), 3, "the narrow strip is painted over the square");
  assert.equal(index.hitTest(-1, 50), null);
  assert.equal(index.hitTest(100.5, 50), null);
  for (const r of page.regions) assert.equal(index.hitTest(r.labelPosition.x, r.labelPosition.y), r.id);
  const strip = page.regions[2]!;
  assert.ok(strip.clearance > 1.5 && strip.clearance <= 2.01, `narrow strip clearance ${strip.clearance}`);
  assert.ok(page.regions[0]!.clearance > 8 && page.regions[0]!.clearance <= 11.2, "the visible band around a covered middle still gets a label in its widest part");
});

test("buildPage rejects shapes with an unknown palette color", () => {
  assert.throws(() => buildPage({ id: "x", title: "x", width: 1, height: 1, palette, shapes: [{ paletteId: 9, polygon: rect(0, 0, 1, 1) }] }), /unknown palette/);
});

test("the cottage fixture is a real page: 30-100 regions, every one visible and fillable, with tiny and narrow ones", () => {
  const page = buildCottagePage();
  assert.ok(page.regions.length >= 30 && page.regions.length <= 100, `${page.regions.length} regions`);
  assert.equal(page.palette.reduce((n, c) => n + c.totalRegions, 0), page.regions.length);
  assert.ok(page.palette.every((c) => c.totalRegions > 0), "every palette color is used");
  assert.equal(new Set(page.regions.map((r) => r.id)).size, page.regions.length, "unique region ids");
  const index = new RegionIndex(page.regions);
  for (const r of page.regions) {
    assert.equal(index.hitTest(r.labelPosition.x, r.labelPosition.y), r.id, `region ${r.id} label is inside its visible area`);
    assert.ok(r.clearance >= 2, `region ${r.id} has clearance ${r.clearance.toFixed(2)}`);
  }
  const clearances = page.regions.map((r) => r.clearance).sort((a, b) => a - b);
  assert.ok(clearances[0]! < 6, "has tiny regions (door knob, flower box)");
  assert.ok(clearances.at(-1)! > 100, "has large regions (sky, meadow)");
  assert.ok(page.regions.filter((r) => r.clearance < 8).length >= 8, "several narrow or tiny regions");
});

test("the fixture is deterministic", () => {
  assert.deepEqual(buildCottagePage(), buildCottagePage());
});
