import assert from "node:assert/strict";
import test from "node:test";
import { readZip } from "../src/backup/zip.js";
import { buildProcreatePsd, buildSwatches } from "../src/export/procreate.js";
import { rasterizeRegions } from "../src/export/raster.js";
import { PICTURES, loadPage } from "../src/pictures/index.js";
import { FIRST_VIEW, shownColors } from "../src/ui/layers.js";
import { numberOf, shades } from "../src/ui/mono.js";

const level = (hex: string) => parseInt(hex.slice(1, 3), 16);

test("in black and white, 1 is the darkest and the numbers climb to the lightest", () => {
  for (const picture of PICTURES) {
    const { palette } = loadPage(picture.id)!;
    const key = shades(palette, true);
    assert.deepEqual(key.map((s) => s.number), palette.map((_, i) => i + 1), picture.id);
    assert.deepEqual(key.map((s) => level(s.hex)), key.map((s) => level(s.hex)).sort((a, b) => a - b), picture.id);
    assert.equal(numberOf(palette, true, key[0]!.id), 1);
    assert.deepEqual(shades(palette, false).map((s) => s.number), palette.map((c) => c.id), "color mode keeps the picture's numbers");
  }
});

test("a view shows one number, or builds up from 1", () => {
  const { palette } = loadPage("cozy-cat")!;
  const key = shades(palette, true);
  assert.deepEqual([...shownColors(palette, true, { ...FIRST_VIEW, step: 2 })], [key[1]!.id]);
  assert.deepEqual([...shownColors(palette, true, { ...FIRST_VIEW, step: 2, build: true })], [key[0]!.id, key[1]!.id]);
  assert.equal(shownColors(palette, true, { ...FIRST_VIEW, step: 99, build: true }).size, palette.length);
});

test("the raster paints every region over the ones before it", () => {
  const page = loadPage("cottage-garden")!;
  const raster = rasterizeRegions(page, 600);
  const seen = new Set(raster.ids);
  const missing = page.regions.filter((r) => !seen.has(r.id));
  assert.equal(missing.length, 0, `regions with no pixels: ${missing.map((r) => r.id)}`);
  assert.ok(!seen.has(0), "no holes");
});

/** Reads back what the writer wrote: layer names, each layer's pixels, and the flattened picture. */
function decodePsd(psd: Uint8Array) {
  const view = new DataView(psd.buffer, psd.byteOffset);
  const text = (at: number, n: number) => new TextDecoder().decode(psd.subarray(at, at + n));
  assert.equal(text(0, 4), "8BPS");
  const height = view.getUint32(14);
  const width = view.getUint32(18);
  let at = 30 + 4 + view.getUint32(30); // past the image resources
  const sectionEnd = at + 4 + view.getUint32(at);
  const count = view.getInt16(at + 8);
  at += 10;
  const records: Array<{ name: string; ids: number[]; lengths: number[] }> = [];
  for (let i = 0; i < count; i++) {
    at += 16;
    const channels = view.getUint16(at);
    at += 2;
    const ids: number[] = [];
    const lengths: number[] = [];
    for (let c = 0; c < channels; c++, at += 6) (ids.push(view.getInt16(at)), lengths.push(view.getUint32(at + 2)));
    assert.equal(text(at, 8), "8BIMnorm");
    at += 12;
    const extra = view.getUint32(at);
    at += 4;
    records.push({ name: text(at + 9, psd[at + 8]!), ids, lengths });
    at += extra;
  }
  /** `rows` rows of PackBits, whose lengths start at `table`; returns the pixels and where they end. */
  const unpack = (table: number, data: number, rows: number) => {
    const out = new Uint8Array(width * rows);
    let to = 0;
    for (let y = 0; y < rows; y++) {
      const end = data + view.getUint16(table + y * 2);
      while (data < end) {
        const n = psd[data++]!;
        if (n < 128) (out.set(psd.subarray(data, data + n + 1), to), (to += n + 1), (data += n + 1));
        else out.fill(psd[data++]!, to, (to += 257 - n));
      }
      assert.equal(to, width * (y + 1), "every row is exactly the width");
    }
    return { out, end: data };
  };
  const layers = records.map((r) => {
    const planes = new Map<number, Uint8Array>();
    r.ids.forEach((id, c) => {
      assert.equal(view.getUint16(at), 1, "RLE");
      planes.set(id, unpack(at + 2, at + 2 + height * 2, height).out);
      at += r.lengths[c]!;
    });
    return { name: r.name, planes };
  });
  assert.equal(view.getUint16(sectionEnd), 1, "the composite starts right after the layers");
  const merged = unpack(sectionEnd + 2, sectionEnd + 2 + height * 3 * 2, height * 3);
  assert.equal(merged.end, psd.length, "nothing left over");
  return { width, height, layers, composite: [0, 1, 2].map((c) => merged.out.subarray(c * width * height, (c + 1) * width * height)) };
}

test("the Procreate file's layers, stacked, are exactly its flat picture", () => {
  for (const [id, mono] of [["rosette", true], ["botanical-vase", false]] as const) {
    const page = loadPage(id)!;
    const { width, height, layers, composite } = decodePsd(buildProcreatePsd(page, mono, 300));
    assert.equal(width, 300);
    const key = shades(page.palette, mono);
    assert.deepEqual(layers.map((l) => l.name), ["Paper", ...[...key].reverse().map((s) => `${s.number} - ${s.name}`.slice(0, 31)), "Line art"]);
    for (let c = 0; c < 3; c++) {
      let worst = 0;
      for (let i = 0; i < width * height; i++) {
        let v = 0;
        for (const l of layers) {
          const a = l.planes.get(-1)![i]! / 255;
          v = l.planes.get(c)![i]! * a + v * (1 - a);
        }
        worst = Math.max(worst, Math.abs(Math.round(v) - composite[c]![i]!));
      }
      assert.ok(worst <= 1, `${id} channel ${c}: off by ${worst}`);
    }
  }
});

test("the Procreate palette lists the shades darkest first", async () => {
  const page = loadPage("rosette")!;
  const files = await readZip(buildSwatches("Rosette", page.palette, true));
  assert.deepEqual([...files.keys()], ["Swatches.json"]);
  const [set] = JSON.parse(new TextDecoder().decode(files.get("Swatches.json")));
  assert.equal(set.swatches.length, Math.min(30, page.palette.length));
  const brightness = set.swatches.map((s: { brightness: number }) => s.brightness);
  assert.deepEqual(brightness, [...brightness].sort((a, b) => a - b));
});
