import { test } from "node:test";
import assert from "node:assert/strict";
import { toColoringPage } from "../../src/conversion/adapter.js";
import { decodeRegionMap } from "../../src/conversion/assets.js";
import { convert } from "../../src/conversion/engine.js";
import { STAGES, type Complexity, type ConversionError, type StageEvent } from "../../src/conversion/types.js";
import { RegionIndex } from "../../src/engine/geometry.js";
import { ColoringSession } from "../../src/engine/session.js";
import { fixture, fixtures, flatImage, largeImage } from "../../src/conversion/fixtures/synthetic.js";
import { FIXTURES, converted } from "./helpers.js";

test("deterministic: identical input and settings give byte-identical output, however the work is scheduled", async () => {
  const image = fixture("animal").image;
  const a = await convert({ image, complexity: "standard" });
  const b = await convert({ image, complexity: "standard" }, { yieldToEventLoop: false });
  const c = await convert({ image: { ...image, data: Uint8ClampedArray.from(image.data) }, complexity: "standard" });
  assert.equal(JSON.stringify(a.document), JSON.stringify(b.document));
  assert.equal(JSON.stringify(a.document), JSON.stringify(c.document));
  assert.deepEqual(a.assets.geometry, b.assets.geometry);
  assert.deepEqual(a.assets.regionMap, c.assets.regionMap);
  const other = await convert({ image: fixture("flowers").image, complexity: "standard" });
  assert.notEqual(other.document.source.fingerprint, a.document.source.fingerprint);
  assert.notDeepEqual(other.assets.geometry, a.assets.geometry);
});

test("the document is versioned, serializable, and small; big arrays live in assets", async () => {
  const { document: d, assets } = await converted("landscape", "standard");
  assert.equal(d.format, "color-anything.conversion");
  assert.equal(d.version, 1);
  assert.deepEqual(d.algorithm, { name: "watershed-vtracer", version: "2.1.0" });
  assert.deepEqual(JSON.parse(JSON.stringify(d)), d, "survives a JSON round trip unchanged");
  assert.equal(d.assets.geometry.byteLength, assets.geometry.length);
  assert.equal(d.assets.regionMap.byteLength, assets.regionMap.length);
  assert.ok(JSON.stringify(d).length < 250_000, `document is ${JSON.stringify(d).length} bytes`);
  assert.equal(d.source.width, 480);
  assert.equal(d.processing.width * d.page.scale, d.page.width, "page units = working pixels × scale");
  assert.ok(d.settings.complexity === "standard" && d.settings.paletteSize === 24);
});

test("stage reporting: every stage starts and finishes in order, with real counts and no invented percentages", async () => {
  const events: StageEvent[] = [];
  await convert({ image: fixture("building").image, complexity: "simple", options: { regionFormer: "slic" } }, { onStage: (e) => events.push(e) });
  const finished = events.filter((e) => e.phase === "done").map((e) => e.stage);
  assert.deepEqual(finished, [...STAGES]);
  for (const stage of STAGES) {
    const i = events.findIndex((e) => e.stage === stage && e.phase === "start" && !e.detail);
    const j = events.findIndex((e) => e.stage === stage && e.phase === "done");
    assert.ok(i >= 0 && i < j, `${stage} starts before it finishes`);
  }
  const seg = events.filter((e) => e.stage === "segment" && e.detail && "iteration" in e.detail);
  assert.ok(seg.length >= 5, "segmentation reports each real iteration");
  assert.deepEqual(seg.map((e) => e.detail!.iteration), seg.map((_, i) => i + 1));
  for (const e of events) for (const key of Object.keys(e.detail ?? {})) assert.ok(!/percent|progress/i.test(key), `invented progress field ${key}`);
  assert.ok(events.find((e) => e.stage === "merge" && e.phase === "done")!.detail!.regions);
});

test("cancellation: aborting mid-pipeline rejects with the stage it stopped in, and nothing is left running", async () => {
  const image = fixture("portrait").image;
  for (const stage of ["resize", "segment", "cleanup", "boundaries"] as const) {
    const ac = new AbortController();
    const started: string[] = [];
    await assert.rejects(
      convert({ image, complexity: "standard" }, { signal: ac.signal, onStage: (e) => (started.push(e.stage), e.stage === stage && e.phase === "start" && !e.detail && ac.abort()) }),
      (e: ConversionError) => e.code === "cancelled" && e.stage === stage,
      stage,
    );
    assert.equal(started.at(-1), stage, "no later stage began after the abort");
  }
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(convert({ image, complexity: "simple" }, { signal: pre.signal }), (e: ConversionError) => e.code === "cancelled" && e.stage === "normalize");
  // And a cancelled run does not poison the next one.
  const again = await convert({ image, complexity: "simple" });
  assert.ok(again.document.regions.length > 15);
});

test("failures are recoverable: they name the stage and suggest a lower setting", async () => {
  await assert.rejects(
    convert({ image: flatImage(), complexity: "detailed" }),
    (e: ConversionError) => e.code === "validation-failed" && e.stage === "validate" && e.retryWith === "standard" && /distinct shapes/.test(e.message) && e.report!.issues.some((i) => i.code === "empty"),
  );
  await assert.rejects(convert({ image: fixture("portrait").image, complexity: "ultra" as Complexity }), (e: ConversionError) => e.stage === "normalize" && /complexity/.test(e.message));
  await assert.rejects(convert({ image: { width: 40, height: 40, data: new Uint8Array(10) }, complexity: "simple" }), (e: ConversionError) => e.code === "invalid-image" && e.stage === "normalize");
  await assert.rejects(convert({ image: { width: 30000, height: 30000, data: new Uint8Array(4) }, complexity: "simple" }), (e: ConversionError) => e.code === "too-large");
});

test("the source image is never modified", async () => {
  const image = fixture("shadows").image;
  const copy = Uint8ClampedArray.from(image.data);
  await convert({ image, complexity: "simple" });
  assert.deepEqual(image.data, copy);
});

test("orientation: a rotated photo with its EXIF tag converts exactly like the upright one", async () => {
  const up = fixture("portrait").image;
  const { width: W, height: H } = up;
  // Store the picture rotated 90° counter-clockwise; orientation 6 says "rotate 90° clockwise to view it".
  const stored = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) stored.set(up.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4), ((W - 1 - x) * H + y) * 4);
  const a = await convert({ image: up, complexity: "simple" });
  const b = await convert({ image: { width: H, height: W, data: stored, orientation: 6 }, complexity: "simple" });
  assert.equal(b.document.source.width, W);
  assert.equal(b.document.source.orientationApplied, 6);
  assert.deepEqual(b.assets.regionMap, a.assets.regionMap);
  assert.deepEqual(b.assets.geometry, a.assets.geometry);
});

test("options: palette size, minimum region area and edge preservation change the result in the stated direction", async () => {
  const image = fixture("flowers").image;
  const base = await convert({ image, complexity: "standard", options: { regionFormer: "slic" } });
  const fewer = await convert({ image, complexity: "standard", options: { regionFormer: "slic", paletteSize: 6 } });
  assert.ok(fewer.document.palette.length <= 6 && fewer.document.palette.length < base.document.palette.length);
  const bigger = await convert({ image, complexity: "standard", options: { regionFormer: "slic", minimumRegionArea: 4000 } });
  assert.ok(bigger.document.regions.length < base.document.regions.length);
  assert.ok(Math.min(...bigger.document.regions.map((r) => r.area)) >= 4000 * 0.9, "no region below the stated minimum (page units²)");
  const soft = await convert({ image, complexity: "standard", options: { regionFormer: "slic", preserveEdges: false } });
  assert.notDeepEqual(soft.assets.geometry, base.assets.geometry);
  assert.equal(soft.document.settings.preserveEdges, false);
});

test("complexity profiles: more detail means more regions and colors, in the spec's neighbourhood", async () => {
  const stats: Record<string, { regions: number; colors: number }> = {};
  for (const level of ["simple", "standard", "detailed"] as const) {
    const r = await converted("building", level);
    stats[level] = { regions: r.document.regions.length, colors: r.document.palette.length };
  }
  assert.ok(stats.simple!.regions < stats.standard!.regions && stats.standard!.regions < stats.detailed!.regions, JSON.stringify(stats));
  assert.ok(stats.simple!.colors <= stats.standard!.colors && stats.standard!.colors <= stats.detailed!.colors, JSON.stringify(stats));
  // The watershed pages' own targets (profiles.ts): neighbouring regions never share a number, so pages have fewer, larger
  // regions than the original engine's 100-350 / 350-1,200 / 1,000-3,000.
  assert.ok(stats.simple!.regions >= 30 && stats.simple!.regions <= 250 && stats.simple!.colors <= 12, JSON.stringify(stats.simple));
  assert.ok(stats.standard!.regions >= 120 && stats.standard!.regions <= 800 && stats.standard!.colors >= 12 && stats.standard!.colors <= 24, JSON.stringify(stats.standard));
  assert.ok(stats.detailed!.regions >= 200 && stats.detailed!.regions <= 2000 && stats.detailed!.colors >= 20 && stats.detailed!.colors <= 32, JSON.stringify(stats.detailed));
});

test("every fixture at every complexity yields a valid, fillable, well-formed coloring page", async () => {
  for (const name of FIXTURES) {
    for (const level of ["simple", "standard", "detailed"] as const) {
      const r = await converted(name, level);
      const d = r.document;
      const label = `${name}/${level}`;
      assert.ok(d.validation.ok, label);
      assert.equal(d.validation.issues.filter((i) => i.severity === "error").length, 0, label);
      assert.deepEqual(d.regions.map((x) => x.id), d.regions.map((_, i) => i + 1), `${label}: ids are 1..N`);
      const paletteIds = new Set(d.palette.map((p) => p.id));
      for (const reg of d.regions) assert.ok(paletteIds.has(reg.paletteId), `${label}: region ${reg.id} has exactly one valid palette id`);
      assert.equal(d.palette.reduce((n, p) => n + p.totalRegions, 0), d.regions.length, label);
      assert.ok(d.palette.every((p) => p.totalRegions > 0), `${label}: no unused colors`);
      assert.ok(d.validation.metrics.hitAgreement! >= 0.94, `${label}: hit agreement ${d.validation.metrics.hitAgreement}`);
      assert.equal(d.validation.metrics.tinyRegions, 0, label);
      assert.equal(d.stats.sameColorNeighbourFraction, 0, `${label}: a number is one unbroken area of color`);
      assert.equal(d.validation.metrics.disconnectedRegions, 0, label);
      assert.ok(d.regions.every((x) => x.clearance > 0 && x.area >= d.settings.minimumRegionArea * 0.5), `${label}: no sliver or speck`);
    }
  }
});

test("compatible with the Slice 1A canvas: the adapter output drives the real session and hit test", async () => {
  for (const [name, level] of [["portrait", "standard"], ["building", "detailed"], ["illustration", "simple"]] as const) {
    const { document: d, assets } = await converted(name, level);
    const page = toColoringPage(JSON.parse(JSON.stringify(d)), assets.geometry, { id: `${name}-${level}`, title: name });
    assert.equal(page.regions.length, d.regions.length);
    page.regions.forEach((r, i) => assert.equal(page.regions[r.id - 1], r, `region ${i + 1}: the renderer indexes regions[id - 1]`));
    for (const r of page.regions) {
      assert.ok(r.polygon.length >= 3 && r.bbox.width > 0 && r.bbox.height > 0);
      assert.ok(r.polygon.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
    }
    const index = new RegionIndex(page.regions);
    const session = new ColoringSession(page, null, { autoSelect: true });
    for (const r of page.regions) {
      assert.equal(index.hitTest(r.labelPosition.x, r.labelPosition.y), r.id, `${name}: label of ${r.id} hit-tests to itself`);
      const tap = session.tapRegion(index.hitTest(r.labelPosition.x, r.labelPosition.y));
      assert.equal(tap.kind, "filled");
    }
    assert.equal(session.isComplete, true, `${name}: every region can be filled by tapping its number`);
    session.undo();
    assert.equal(session.isComplete, false);
    session.redo();
    assert.equal(session.isComplete, true);
    assert.ok(page.palette.every((c) => session.remaining(c.id) === 0));
  }
});

test("the adapter refuses a damaged or mismatched geometry asset, and unknown formats", async () => {
  const { document: d, assets } = await converted("illustration", "simple");
  const meta = { id: "x", title: "x" };
  const bad = Uint8Array.from(assets.geometry);
  bad[bad.length - 5] ^= 0xff;
  assert.throws(() => toColoringPage(d, bad, meta), /does not match its document/);
  assert.throws(() => toColoringPage(d, assets.geometry.slice(0, 100), meta), /does not match/);
  assert.throws(() => toColoringPage({ ...d, version: 2 } as never, assets.geometry, meta), /unsupported conversion document/);
});

test("the region map asset reproduces the page: every pixel's region is the one whose polygon covers it", async () => {
  const { document: d, assets } = await converted("flowers", "standard");
  const map = decodeRegionMap(assets.regionMap);
  assert.equal(map.width, d.processing.width);
  assert.equal(map.height, d.processing.height);
  const page = toColoringPage(d, assets.geometry, { id: "f", title: "f" });
  const index = new RegionIndex(page.regions);
  let agree = 0;
  let total = 0;
  for (let y = 0; y < map.height; y += 3) {
    for (let x = 0; x < map.width; x += 3) {
      total++;
      if (index.hitTest((x + 0.5) * d.page.scale, (y + 0.5) * d.page.scale) === map.ids[y * map.width + x]) agree++;
    }
  }
  assert.ok(agree / total > 0.94, `${((agree / total) * 100).toFixed(1)}% agreement`);
});

test("nested regions: a region inside another's hole is painted after it, so taps reach the inner one", async () => {
  const { document: d, assets } = await converted("illustration", "standard");
  assert.ok(d.stats.holes! > 0, "the illustration has outlined shapes that sit inside others");
  const page = toColoringPage(d, assets.geometry, { id: "i", title: "i" });
  const index = new RegionIndex(page.regions);
  let checked = 0;
  for (const outer of page.regions) {
    for (const inner of page.regions) {
      if (inner.id <= outer.id || inner.bbox.width >= outer.bbox.width || inner.bbox.height >= outer.bbox.height) continue;
      const hit = index.hitTest(inner.labelPosition.x, inner.labelPosition.y);
      assert.equal(hit, inner.id);
      checked++;
    }
  }
  assert.ok(checked > 0);
});

test("fixtures are real variety: distinct images, none flat", () => {
  const all = fixtures();
  assert.equal(all.length, 8);
  assert.equal(new Set(all.map((f) => f.name)).size, 8);
  for (const f of all) {
    const colors = new Set<number>();
    for (let i = 0; i < f.image.data.length; i += 4 * 97) colors.add((f.image.data[i]! >> 3) * 1024 + (f.image.data[i + 1]! >> 3) * 32 + (f.image.data[i + 2]! >> 3));
    // Photos have hundreds; a flat-color illustration legitimately has few.
    assert.ok(colors.size > (f.name === "illustration" ? 25 : 60), `${f.name} has ${colors.size} distinct colors`);
  }
});

test("the portrait keeps its eyes: a light sclera and a blue iris survive as their own colored regions", async () => {
  const { document: d, assets } = await converted("portrait", "standard");
  const map = decodeRegionMap(assets.regionMap);
  const k = d.processing.width / 360;
  const at = (x: number, y: number) => d.regions[map.ids[Math.round(y * k) * map.width + Math.round(x * k)]! - 1]!;
  const lum = (hex: string) => (0.299 * parseInt(hex.slice(1, 3), 16) + 0.587 * parseInt(hex.slice(3, 5), 16) + 0.114 * parseInt(hex.slice(5, 7), 16)) / 255;
  const skin = d.palette[at(180, 300).paletteId - 1]!.hex;
  const sclera = d.palette[at(124, 236).paletteId - 1]!.hex;
  const iris = d.palette[at(142, 238).paletteId - 1]!.hex;
  assert.ok(lum(sclera) > lum(skin) + 0.04 || at(124, 236).id !== at(180, 300).id, `sclera ${sclera} vs skin ${skin}`);
  assert.notEqual(at(124, 236).id, at(180, 300).id, "the eye white is not part of the cheek");
  assert.notEqual(iris, sclera, "iris and sclera differ");
  assert.notEqual(at(142, 238).id, at(124, 236).id, "iris is its own region");
  assert.ok(parseInt(iris.slice(5, 7), 16) > parseInt(iris.slice(1, 3), 16), `iris ${iris} is bluish`);
});

test("large images: a 12-megapixel photo is processed from a working copy, without copying the full-size image", async () => {
  const image = largeImage(4000, 3000);
  const baseline = process.memoryUsage().arrayBuffers;
  let peak = baseline;
  const t0 = performance.now();
  const r = await convert({ image, complexity: "standard" }, { onStage: () => (peak = Math.max(peak, process.memoryUsage().arrayBuffers)) });
  const ms = performance.now() - t0;
  const extraMB = (peak - baseline) / 1e6;
  assert.ok(extraMB < 40, `peak extra ArrayBuffer memory ${extraMB.toFixed(1)} MB for a ${(image.data.length / 1e6).toFixed(0)} MB source`);
  assert.equal(r.document.source.width, 4000);
  assert.ok(r.document.processing.width <= 360 && r.document.processing.height <= 360);
  assert.ok(r.document.validation.ok);
  assert.ok(ms < 30000, `${ms.toFixed(0)} ms`);
});

test("algorithm pin (watershed-vtracer 2.1.0, the default): these outputs are the contract", async () => {
  // If this fails you changed what the engine produces. That is allowed, but it is a new algorithm: bump its version in
  // ALGORITHMS (src/conversion/types.ts), then update these values. (Also fails if a different JavaScript engine rounds
  // a Math function differently, or the vendored VTracer build changes: output is identical between Node and Chrome.)
  const a = await converted("portrait", "simple");
  assert.deepEqual(a.document.algorithm, { name: "watershed-vtracer", version: "2.1.0" });
  assert.equal(a.document.source.fingerprint, "360x480:dc11950d3c110f86");
  assert.equal(a.document.assets.geometry.checksum, "25b6f6507b8ce867");
  assert.equal(a.document.assets.regionMap.checksum, "5101ea75a87c5e71");
  assert.equal(a.document.regions.length, 25);
  const b = await converted("building", "standard");
  assert.equal(b.document.assets.geometry.checksum, "514dcfcb8c3d96fe");
  assert.equal(b.document.regions.length, 495);
});

test("algorithm pin (slic-ward 1.0.0, still selectable): these outputs are the contract", async () => {
  const a = await convert({ image: fixture("portrait").image, complexity: "simple", options: { regionFormer: "slic" } });
  assert.deepEqual(a.document.algorithm, { name: "slic-ward", version: "1.0.0" });
  assert.equal(a.document.assets.geometry.checksum, "52c69d7d70192b62");
  assert.equal(a.document.assets.regionMap.checksum, "c0f4264ae20c1a67");
  assert.equal(a.document.regions.length, 217);
  const b = await convert({ image: fixture("building").image, complexity: "standard", options: { regionFormer: "slic" } });
  assert.equal(b.document.assets.geometry.checksum, "857be4eff80d0542");
  assert.equal(b.document.regions.length, 635);
});
