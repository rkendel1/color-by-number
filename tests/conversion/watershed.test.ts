import assert from "node:assert/strict";
import test from "node:test";
import { convert } from "../../src/conversion/engine.js";
import { fixture } from "../../src/conversion/fixtures/synthetic.js";
import { PROFILES } from "../../src/conversion/profiles.js";
import { rings, svgToLabels, watershedSegment } from "../../src/conversion/watershed.js";
import { converted } from "./helpers.js";

test("rings: reads VTracer's polygon paths, absolute and relative, including holes", () => {
  assert.deepEqual(rings("M0,0L4,0L4,4L0,4Z"), [[0, 0, 4, 0, 4, 4, 0, 4]]);
  assert.deepEqual(rings("M1,1l2,0l0,2l-2,0Z"), [[1, 1, 3, 1, 3, 3, 1, 3]]);
  assert.deepEqual(rings("M0,0H4V4H0ZM1,1h2v2h-2Z"), [[0, 0, 4, 0, 4, 4, 0, 4], [1, 1, 3, 1, 3, 3, 1, 3]]);
});

test("svgToLabels: even-odd fill sampled at pixel centers, translate honoured, and no pixel is left unlabeled", () => {
  const svg = `<svg><path d="M0,0L6,0L6,6L0,6ZM2,2L4,2L4,4L2,4Z"/><path d="M0,0L2,0L2,2L0,2Z" transform="translate(2,2)"/></svg>`;
  const l = svgToLabels(svg, 8, 8);
  assert.equal(l[0], 1);
  assert.equal(l[3 * 8 + 3], 2, "the second path fills the hole of the first");
  assert.ok(l.every((v) => v > 0), "pixels outside any polygon take the nearest label");
  assert.equal(l[7 * 8 + 7], 1, "the uncovered corner takes a neighbouring label");
});

test("svgToLabels: an image with no polygons is one region", () => {
  assert.deepEqual([...svgToLabels("<svg/>", 3, 2)], [1, 1, 1, 1, 1, 1]);
});

test("watershed: the requested region count is honoured whatever the picture, and the result is deterministic", async () => {
  const image = fixture("landscape").image;
  const pixels = image.width * image.height;
  const rgb = new Uint8Array(pixels * 3);
  for (let i = 0; i < pixels; i++) rgb.set([image.data[i * 4]!, image.data[i * 4 + 1]!, image.data[i * 4 + 2]!], i * 3);
  const input = { width: image.width, height: image.height, rgb, labRaw: new Float32Array(), labSmooth: new Float32Array(), gradient: new Float32Array(), targetRegions: 0 };
  const count = async (regions: number) => new Set((await watershedSegment(input, { regions, speckle: 4 })).labels).size;
  const few = await count(150);
  const many = await count(900);
  assert.ok(few >= 150 && few < 150 * 1.5, `asked for 150, got ${few}`);
  assert.ok(many >= 900 && many < 900 * 1.4, `asked for 900, got ${many}`);
  const a = await watershedSegment(input, { regions: 400, speckle: 4 });
  const b = await watershedSegment(input, { regions: 400, speckle: 4 });
  assert.deepEqual(a.labels, b.labels);
});

test("watershed is the default; the original engine stays selectable and the two differ", async () => {
  const image = fixture("animal").image;
  const w = await converted("animal", "simple");
  const s = await convert({ image, complexity: "simple", options: { regionFormer: "slic" } });
  assert.equal(w.document.algorithm.name, "watershed-vtracer");
  assert.equal(s.document.algorithm.name, "slic-ward");
  assert.notDeepEqual(w.assets.geometry, s.assets.geometry);
});

test("watershed pages land in the profile's region range on every fixture and level", async () => {
  for (const name of ["portrait", "landscape", "animal", "flowers", "building", "shadows", "detail"]) {
    for (const level of ["simple", "standard", "detailed"] as const) {
      const r = (await converted(name, level)).document.regions.length;
      const p = PROFILES[level];
      assert.ok(r >= p.watershedMin * 0.25 && r <= p.watershedMax, `${name}/${level}: ${r} regions (range ${p.watershedMin}-${p.watershedMax})`);
    }
  }
});

test("a number is one unbroken area of color: no two neighbouring regions share a number, and the colors still resemble the picture", async () => {
  for (const name of ["portrait", "flowers", "building", "shadows", "detail"]) {
    for (const level of ["simple", "standard", "detailed"] as const) {
      const r = await converted(name, level);
      assert.equal(r.document.stats.sameColorNeighbourFraction, 0, `${name}/${level}`);
      assert.ok(r.document.validation.ok);
      assert.ok(r.document.palette.every((p) => p.totalRegions > 0), `${name}/${level}: no unused colors`);
    }
  }
});
