import assert from "node:assert/strict";
import { test } from "node:test";
import { toColoringPage } from "../../src/conversion/adapter";
import { convert } from "../../src/conversion/engine";
import { fixture } from "../../src/conversion/fixtures/synthetic";
import type { ImageSource, ShadeChoice } from "../../src/conversion/types";
import { looksLikeLineArt } from "../../src/conversion/values";
import { RegionIndex } from "../../src/engine/geometry";

const greyness = (hex: string) => parseInt(hex.slice(1, 3), 16);

/** Black strokes on white: concentric circles (shapes nested several deep) and a stem. */
function drawing(): ImageSource {
  const width = 900;
  const height = 1200;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const r = Math.hypot(x - 450, y - 500);
      if (Math.abs(r - 300) < 5 || Math.abs(r - 180) < 3 || Math.abs(r - 80) < 2 || (Math.abs(x - 450) < 3 && y > 800 && y < 1100)) data.set([20, 20, 20, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

async function study(image: ImageSource, values: ShadeChoice) {
  const result = await convert({ image, complexity: "standard", options: { values } });
  return { result, page: toColoringPage(result.document, result.assets.geometry, { id: "t", title: "t" }) };
}

for (const values of [3, 5, 7] as const) {
  test(`a ${values}-shade study has at most ${values} greys, numbered from the darkest`, async () => {
    for (const name of ["shadows", "portrait", "flowers"]) {
      const { result, page } = await study(fixture(name).image, values);
      const levels = page.palette.map((c) => greyness(c.hex));
      assert.ok(page.palette.length >= 2 && page.palette.length <= values, `${name}: ${page.palette.length}`);
      assert.deepEqual(levels, [...levels].sort((a, b) => a - b), `${name}: 1 is darkest`);
      assert.ok(page.palette.every((c) => /^#([0-9a-f]{2})\1\1$/.test(c.hex)), `${name}: greys only`);
      assert.equal(result.document.algorithm.name, "value-study");
      assert.equal(result.document.validation.ok, true);
    }
  });
}

test("a study is the same every time", async () => {
  const image = fixture("shadows").image;
  const [a, b] = [await study(image, 5), await study(image, 5)];
  assert.deepEqual(a.result.assets.geometry, b.result.assets.geometry);
  assert.deepEqual(a.page.regions.map((r) => r.paletteId), b.page.regions.map((r) => r.paletteId));
});

test("line work keeps every stroke, and nested shapes can each be tapped", async () => {
  const { page } = await study(drawing(), "lines");
  assert.equal(page.palette.length, 2);
  const index = new RegionIndex(page.regions);
  const s = page.width / 900;
  const numberAt = (x: number, y: number) => page.regions[index.hitTest(x * s, y * s)! - 1]!.paletteId;
  for (const radius of [300, 180, 80]) assert.equal(numberAt(450, 500 - radius), 1, `the circle of radius ${radius} is ink`);
  assert.equal(numberAt(450, 950), 1, "the stem is ink");
  for (const dy of [0, 130, 240]) assert.equal(numberAt(450, 500 - dy), 2, `paper ${dy} from the middle`);
});

test("drawings are told apart from photos", () => {
  assert.equal(looksLikeLineArt(drawing()), true);
  for (const name of ["shadows", "portrait", "flowers", "landscape", "animal"]) assert.equal(looksLikeLineArt(fixture(name).image), false, name);
});
