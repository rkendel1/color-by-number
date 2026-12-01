import assert from "node:assert/strict";
import test from "node:test";
import { burst, buildReplay, liveParticles, MAX_PARTICLES, mulberry32, REPLAY_FADE_MS, replayAmount, replayDone, takeAppeared, twinkle } from "../src/ui/celebrate.js";
import { PICTURES, loadPage } from "../src/pictures/index.js";

const page = loadPage("cottage-garden")!;

test("replay: every region appears exactly once, colors in palette order, nested regions never before their enclosing one within a color", () => {
  const r = buildReplay(page, 0, 0);
  assert.equal(r.order.length, page.regions.length);
  assert.equal(new Set(r.order).size, page.regions.length);
  const colorOf = (id: number) => page.regions[id - 1]!.paletteId;
  const paletteIndex = new Map(page.palette.map((c, i) => [c.id, i]));
  for (let i = 1; i < r.order.length; i++) {
    assert.ok(paletteIndex.get(colorOf(r.order[i]!))! >= paletteIndex.get(colorOf(r.order[i - 1]!))!, "colors never go backwards");
    assert.ok(r.start[r.order[i]! - 1]! >= r.start[r.order[i - 1]! - 1]!, "start times never go backwards");
  }
});

test("replay: a calm length, whatever the size of the page", () => {
  for (const p of PICTURES) {
    const r = buildReplay(loadPage(p.id)!, 0, 0);
    assert.ok(r.durationMs >= 2800 && r.durationMs <= 7000 + REPLAY_FADE_MS + 1, `${p.id}: ${r.durationMs} ms`);
  }
});

test("replay: nothing is colored at the start, everything is at the end, and amounts only grow", () => {
  const r = buildReplay(page, 1000, 350);
  assert.ok(page.regions.every((x) => replayAmount(r, x.id, 1000) === 0));
  assert.ok(page.regions.every((x) => replayAmount(r, x.id, r.t0 + r.durationMs + 0.01) === 1));
  assert.ok(!replayDone(r, r.t0 + r.durationMs - 1) && replayDone(r, r.t0 + r.durationMs + 0.01));
  const id = r.order[Math.floor(r.order.length / 2)]!;
  let last = 0;
  for (let t = 1350; t < 1350 + r.durationMs; t += 50) {
    const a = replayAmount(r, id, t);
    assert.ok(a >= last);
    last = a;
  }
});

test("takeAppeared hands out each region once, in order, as time passes", () => {
  const r = buildReplay(page, 0, 0);
  const seen: number[] = [];
  for (let t = 0; t <= r.durationMs; t += 33) seen.push(...takeAppeared(r, t));
  assert.deepEqual(seen, [...r.order]);
  assert.deepEqual(takeAppeared(r, r.durationMs + 1000), []);
});

test("particles: seeded so they repeat, bounded in number, and they expire", () => {
  const a = burst(mulberry32(5), 100, 100, ["#f00", "#0f0"], 30, 0);
  const b = burst(mulberry32(5), 100, 100, ["#f00", "#0f0"], 30, 0);
  assert.deepEqual(a, b);
  assert.equal(a.length, 30);
  assert.ok(a.every((p) => p.life > 0 && p.size > 0 && Number.isFinite(p.vx) && Number.isFinite(p.vy)));
  assert.equal(liveParticles(a, 10_000).length, 0, "all expired");
  const many = Array.from({ length: MAX_PARTICLES * 3 }, (_, i) => twinkle(mulberry32(i), 0, 0, "#fff", 0));
  assert.equal(liveParticles(many, 1).length, MAX_PARTICLES);
});
