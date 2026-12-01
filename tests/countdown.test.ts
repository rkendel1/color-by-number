import assert from "node:assert/strict";
import test from "node:test";
import { COLOR_BONUS_MS, Countdown, budgetMsFor, formatClock, parseCountdown, starsFor } from "../src/engine/countdown.js";

test("the time allowed scales with the picture and the pace, in 5 s steps, between a minute and an hour", () => {
  assert.equal(budgetMsFor(99, "steady"), 395_000);
  assert.ok(budgetMsFor(99, "relaxed") > budgetMsFor(99, "steady") && budgetMsFor(99, "steady") > budgetMsFor(99, "quick"));
  assert.equal(budgetMsFor(3, "quick"), 60_000);
  assert.equal(budgetMsFor(5000, "relaxed"), 3_600_000);
  for (const n of [40, 123, 777]) assert.equal((budgetMsFor(n, "steady") / 1000) % 5, 0);
});

test("the clock starts on the first colored region, not when the picture opens", () => {
  const c = Countdown.start(100, "steady");
  c.tick(5000);
  assert.equal(c.state.remainingMs, c.state.budgetMs, "nothing counted before the first tap");
  c.begin();
  c.tick(5000);
  assert.equal(c.state.remainingMs, c.state.budgetMs - 5000);
  assert.ok(c.running);
});

test("running out of time costs nothing: it keeps counting how far over you are, and you can still finish", () => {
  const c = Countdown.start(20, "quick");
  c.begin();
  c.tick(c.state.budgetMs + 7000);
  assert.ok(c.timeUp && c.state.remainingMs === 0);
  assert.equal(c.overMs, 7000);
  const r = c.finish();
  assert.equal(r.stars, 1, "finishing late still earns a star");
  assert.equal(r.remainingMs, 0);
  assert.equal(r.elapsedMs, c.state.budgetMs + 7000);
});

test("finishing a color adds time, and the stars depend on how much was left", () => {
  const c = Countdown.start(100, "steady");
  c.begin();
  c.tick(10_000);
  c.bonus();
  assert.equal(c.state.remainingMs, c.state.budgetMs - 10_000 + COLOR_BONUS_MS);
  assert.equal(starsFor(60, 100), 3);
  assert.equal(starsFor(50, 100), 3);
  assert.equal(starsFor(49, 100), 2);
  assert.equal(starsFor(20, 100), 2);
  assert.equal(starsFor(19, 100), 1);
  assert.equal(c.finish().stars, 3);
});

test("a finished clock stops, and undoing the last fill reopens it without keeping the result", () => {
  const c = Countdown.start(10, "relaxed");
  c.begin();
  c.tick(1000);
  const first = c.finish();
  c.tick(5000);
  c.bonus();
  assert.deepEqual(c.finish(), first);
  assert.equal(c.state.elapsedMs, 1000);
  c.reopen();
  assert.ok(c.running && !c.finished);
});

test("stored state round-trips, and damaged state is refused", () => {
  const c = Countdown.start(100, "steady");
  c.begin();
  c.tick(12_345);
  const back = parseCountdown(JSON.parse(JSON.stringify(c.state)));
  assert.deepEqual(back?.state, c.state);
  assert.equal(parseCountdown(null), null);
  assert.equal(parseCountdown({ ...c.state, pace: "warp" }), null);
  assert.equal(parseCountdown({ ...c.state, remainingMs: -1 }), null);
  assert.equal(parseCountdown({ ...c.state, v: 2 }), null);
  assert.equal(parseCountdown({ ...c.state, result: { elapsedMs: 1, remainingMs: 1, budgetMs: 1, stars: 4 } }), null);
});

test("the clock reads like a clock", () => {
  assert.equal(formatClock(245_000), "4:05");
  assert.equal(formatClock(6_100), "0:07");
  assert.equal(formatClock(0), "0:00");
  assert.equal(formatClock(-5), "0:00");
  assert.equal(formatClock(3_600_000), "60:00");
});
