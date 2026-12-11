import { test } from "node:test";
import assert from "node:assert/strict";
import { HISTORY_LIMIT, ColoringSession } from "../src/engine/session.js";
import { buildPage } from "../src/engine/page.js";
import { buildCottagePage } from "../src/engine/fixtures/cottage.js";
import { rect } from "../src/engine/fixtures/shapes.js";
import { shades } from "../src/ui/mono.js";

// 3 colors; color 1 has two regions, 2 and 3 have one each.
const tiny = () =>
  buildPage({
    id: "tiny",
    title: "tiny",
    width: 100,
    height: 100,
    palette: [
      { id: 1, hex: "#111", name: "one" },
      { id: 2, hex: "#222", name: "two" },
      { id: 3, hex: "#333", name: "three" },
    ],
    shapes: [
      { paletteId: 1, polygon: rect(0, 0, 10, 10) },
      { paletteId: 2, polygon: rect(20, 0, 10, 10) },
      { paletteId: 1, polygon: rect(40, 0, 10, 10) },
      { paletteId: 3, polygon: rect(60, 0, 10, 10) },
    ],
  });

test("starts on the first color; correct color fills, remaining counts update at once", () => {
  const s = new ColoringSession(tiny());
  assert.equal(s.selectedColorId, 1);
  assert.deepEqual([1, 2, 3].map((c) => s.remaining(c)), [2, 1, 1]);
  const r = s.tapRegion(1);
  assert.deepEqual(r, { kind: "filled", regionId: 1, colorId: 1, autoSelected: false, completedColor: false, completedPage: false });
  assert.equal(s.isFilled(1), true);
  assert.equal(s.remaining(1), 1);
  assert.deepEqual(s.progress(), { done: 1, total: 4, fraction: 0.25 });
});

test("wrong color changes nothing and says which color it needs; taps outside do nothing", () => {
  const s = new ColoringSession(tiny());
  const v = s.version;
  assert.deepEqual(s.tapRegion(2), { kind: "wrong", regionId: 2, correctColorId: 2 });
  assert.equal(s.isFilled(2), false);
  assert.equal(s.selectedColorId, 1, "keeps the selected color");
  assert.deepEqual(s.tapRegion(null), { kind: "none" });
  assert.deepEqual(s.tapRegion(999), { kind: "none" });
  assert.equal(s.version, v, "no observable change");
  assert.equal(s.canUndo, false);
});

test("repeated taps are safe", () => {
  const s = new ColoringSession(tiny());
  s.tapRegion(1);
  const v = s.version;
  assert.deepEqual(s.tapRegion(1), { kind: "already", regionId: 1 });
  assert.equal(s.remaining(1), 1, "not double counted");
  assert.equal(s.version, v);
  s.undo();
  assert.equal(s.canUndo, false, "only one fill was ever recorded");
});

test("auto-select: tapping any region picks its color and fills it", () => {
  const s = new ColoringSession(tiny(), null, { autoSelect: true });
  const r = s.tapRegion(4);
  assert.equal(r.kind, "filled");
  assert.equal(r.kind === "filled" && r.autoSelected, true);
  assert.equal(s.isFilled(4), true);
});

test("auto-advance moves to the next color with regions left; off keeps the color", () => {
  const on = new ColoringSession(tiny());
  on.tapRegion(1);
  on.tapRegion(3);
  assert.equal(on.selectedColorId, 2, "color 1 done, advance to 2");
  const off = new ColoringSession(tiny(), null, { autoAdvance: false });
  off.tapRegion(1);
  off.tapRegion(3);
  assert.equal(off.selectedColorId, 1);
});

test("undo and redo restore fills, counts and the selected color", () => {
  const s = new ColoringSession(tiny());
  s.tapRegion(1);
  s.tapRegion(3);
  assert.equal(s.selectedColorId, 2);
  assert.equal(s.undo(), 3);
  assert.equal(s.isFilled(3), false);
  assert.equal(s.remaining(1), 1);
  assert.equal(s.selectedColorId, 1, "selects the undone region's color");
  assert.equal(s.canRedo, true);
  assert.equal(s.redo(), 3);
  assert.equal(s.isFilled(3), true);
  assert.equal(s.remaining(1), 0);
  assert.equal(s.redo(), null);
  s.undo();
  s.tapRegion(1 + 0 === 1 ? 3 : 3);
  assert.equal(s.canRedo, false, "a new fill clears redo");
  const empty = new ColoringSession(tiny());
  assert.equal(empty.undo(), null);
});

test("completion: the last fill completes the page and undo reopens it", () => {
  let clock = 0;
  const s = new ColoringSession(tiny(), null, {}, () => `t${++clock}`);
  s.tapRegion(1);
  s.tapRegion(3);
  s.selectColor(2);
  s.tapRegion(2);
  s.selectColor(3);
  assert.equal(s.isComplete, false);
  const last = s.tapRegion(4);
  assert.equal(last.kind === "filled" && last.completedPage, true);
  assert.equal(s.isComplete, true);
  assert.ok(s.completedAt);
  s.undo();
  assert.equal(s.isComplete, false);
  assert.equal(s.completedAt, null);
  s.redo();
  assert.ok(s.completedAt);
});

test("history is limited but fills stay", () => {
  const page = buildPage({
    id: "many",
    title: "many",
    width: 10,
    height: 10,
    palette: [{ id: 1, hex: "#000", name: "x" }],
    shapes: Array.from({ length: HISTORY_LIMIT + 20 }, (_, i) => ({ paletteId: 1, polygon: rect(i, 0, 0.9, 1) })),
  });
  const s = new ColoringSession(page);
  for (const r of page.regions) s.tapRegion(r.id);
  let undone = 0;
  while (s.undo() !== null) undone++;
  assert.equal(undone, HISTORY_LIMIT);
  assert.equal(s.progress().done, 20);
});

test("highlight set: remainingRegions lists only unfilled regions of a color", () => {
  const s = new ColoringSession(tiny());
  assert.deepEqual(s.remainingRegions(1).map((r) => r.id), [1, 3]);
  s.tapRegion(1);
  assert.deepEqual(s.remainingRegions(1).map((r) => r.id), [3]);
});

test("a saved snapshot restores exactly; anything inconsistent with the page is dropped", () => {
  const s = new ColoringSession(tiny());
  s.tapRegion(1);
  s.tapRegion(3);
  s.undo();
  const snap = s.snapshot();
  const back = new ColoringSession(tiny(), JSON.parse(JSON.stringify(snap)));
  assert.deepEqual([...back.page.regions.map((r) => back.isFilled(r.id))], [true, false, false, false]);
  assert.equal(back.selectedColorId, s.selectedColorId);
  assert.equal(back.canUndo, true);
  assert.equal(back.canRedo, true);
  assert.equal(back.remaining(1), 1);

  const junk = { ...snap, filled: [1, 1, 999, "x", 2.5, 2], undo: [1, 42], redo: [2, 3], selectedColorId: 77 } as never;
  const safe = new ColoringSession(tiny(), junk);
  assert.deepEqual(safe.page.regions.map((r) => safe.isFilled(r.id)), [true, true, false, false]);
  assert.equal(safe.remaining(1), 1);
  assert.equal(safe.remaining(2), 0);
  assert.equal(safe.selectedColorId, 1, "an unknown color falls back to the first with regions left");
  assert.equal(safe.canUndo, true);
  assert.equal(new ColoringSession(tiny(), { ...snap, pageId: "other" }).progress().done, 0, "another page's progress is ignored");
});

test("palette counts on the real fixture add up while coloring it completely", () => {
  const page = buildCottagePage();
  const s = new ColoringSession(page);
  for (const c of page.palette) for (const r of s.remainingRegions(c.id)) {
    s.selectColor(c.id);
    assert.equal(s.tapRegion(r.id).kind, "filled");
  }
  assert.equal(s.isComplete, true);
  assert.ok(page.palette.every((c) => s.remaining(c.id) === 0));
});

test("a gate blocks fills (and redo) without changing anything; undo still works", () => {
  const s = new ColoringSession(buildCottagePage(), null, { autoSelect: true });
  const [a, b] = s.page.regions;
  let open = true;
  s.setGate(() => open);
  assert.equal(s.tapRegion(a!.id).kind, "filled");
  open = false;
  const before = s.version;
  assert.deepEqual(s.tapRegion(b!.id), { kind: "blocked", regionId: b!.id });
  assert.equal(s.version, before);
  assert.equal(s.isFilled(b!.id), false);
  assert.equal(s.undo(), a!.id, "undo is never gated");
  assert.equal(s.redo(), null, "redo is a fill, so it is gated");
  assert.equal(s.canRedo, true, "and stays available for when the gate opens");
  open = true;
  assert.equal(s.redo(), a!.id);
  s.setGate(null);
  assert.equal(s.tapRegion(b!.id).kind, "filled");
});

test("finishing a color moves to the next number shown, which in black and grey is not the palette's order", () => {
  const page = buildCottagePage();
  const key = shades(page.palette, true);
  assert.notDeepEqual(key.map((c) => c.id), page.palette.map((c) => c.id), "the two orders differ");
  const session = new ColoringSession(page);
  session.setNumberOrder(key.map((c) => c.id));
  assert.equal(session.selectedColorId, key[0]!.id, "an untouched picture starts on number 1");
  for (const next of key.slice(1)) {
    for (const r of session.remainingRegions(session.selectedColorId!)) session.tapRegion(r.id);
    assert.equal(session.selectedColorId, next.id, `on to number ${next.number}`);
  }
});

test("a color someone chose or saved stays selected when the numbering changes", () => {
  const page = buildCottagePage();
  const order = shades(page.palette, true).map((c) => c.id);
  const picked = new ColoringSession(page);
  picked.selectColor(order[3]!);
  picked.setNumberOrder(order);
  assert.equal(picked.selectedColorId, order[3]);
  const reopened = new ColoringSession(page, picked.snapshot());
  reopened.setNumberOrder(order);
  assert.equal(reopened.selectedColorId, order[3]);
});
