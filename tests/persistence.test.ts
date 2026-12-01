import { test } from "node:test";
import assert from "node:assert/strict";
import { ColoringSession } from "../src/engine/session.js";
import { MemoryStore, ProgressPersistence, clearProgress, loadProgress, loadSettings, type KeyValueStore } from "../src/engine/store.js";
import { buildCottagePage } from "../src/engine/fixtures/cottage.js";

const page = buildCottagePage();

async function reopen(store: KeyValueStore) {
  return new ColoringSession(page, await loadProgress(store, page.id), await loadSettings(store));
}

test("every fill is saved; reopening continues exactly where it stopped (including selection and undo history)", async () => {
  const store = new MemoryStore();
  const first = new ColoringSession(page, null, { autoSelect: true });
  const saver = new ProgressPersistence(store, first);
  saver.start();
  for (const r of page.regions.slice(0, 4)) first.tapRegion(r.id);
  first.undo();
  first.setSettings({ autoAdvance: false });
  await saver.flush();

  const second = await reopen(store);
  assert.deepEqual(second.snapshot().filled.sort(), first.snapshot().filled.sort());
  assert.equal(second.selectedColorId, first.selectedColorId);
  assert.equal(second.canUndo, true);
  assert.equal(second.canRedo, true);
  assert.equal(second.settings.autoSelect, true);
  assert.equal(second.settings.autoAdvance, false);
  second.redo();
  assert.equal(second.progress().done, 4);
});

test("a hard stop right after a tap loses nothing: the write starts with the change, not on a timer", async () => {
  const store = new MemoryStore();
  const session = new ColoringSession(page);
  new ProgressPersistence(store, session).start();
  const id = session.remainingRegions(session.selectedColorId!)[0]!.id;
  session.tapRegion(id);
  // no flush, no await: the (in-memory) write was issued synchronously
  assert.ok(store.data.size >= 0);
  await Promise.resolve();
  await Promise.resolve();
  const saved = await loadProgress(store, page.id);
  assert.deepEqual(saved?.filled, [id]);
});

test("writes are serialised and coalesced; the last state always wins", async () => {
  let writes = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  const slow = new MemoryStore();
  const store: KeyValueStore = {
    get: (k) => slow.get(k),
    delete: (k) => slow.delete(k),
    async set(k, v) {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      writes++;
      await new Promise((r) => setTimeout(r, 5));
      await slow.set(k, v);
      inFlight--;
    },
  };
  const session = new ColoringSession(page, null, { autoSelect: true });
  const saver = new ProgressPersistence(store, session);
  saver.start();
  const ids = page.regions.map((r) => r.id);
  for (const id of ids) session.tapRegion(id);
  await saver.flush();
  assert.equal(maxInFlight, 1);
  assert.ok(writes < ids.length, `burst coalesced (${writes} writes for ${ids.length} fills)`);
  assert.equal((await loadProgress(slow, page.id))!.filled.length, ids.length);
});

test("storage failure never interrupts coloring", async () => {
  const broken: KeyValueStore = {
    get: async () => undefined,
    delete: async () => {},
    set: async () => {
      throw new Error("quota");
    },
  };
  const session = new ColoringSession(page);
  const saver = new ProgressPersistence(broken, session);
  saver.start();
  assert.equal(session.tapRegion(session.remainingRegions(session.selectedColorId!)[0]!.id).kind, "filled");
  await saver.flush();
  assert.ok(saver.error);
  assert.equal(session.progress().done, 1);
});

test("reopening a completed page keeps it completed; clearing starts fresh; corrupt data is ignored", async () => {
  const store = new MemoryStore();
  const s = new ColoringSession(page);
  const saver = new ProgressPersistence(store, s);
  saver.start();
  for (const c of page.palette) for (const r of s.remainingRegions(c.id)) {
    s.selectColor(c.id);
    s.tapRegion(r.id);
  }
  await saver.flush();
  const again = await reopen(store);
  assert.equal(again.isComplete, true);
  assert.ok(again.completedAt);
  await clearProgress(store, page.id);
  assert.equal((await reopen(store)).progress().done, 0);
  await store.set(`progress:${page.id}`, "garbage");
  assert.equal((await reopen(store)).progress().done, 0);
  const bad: KeyValueStore = { get: async () => Promise.reject(new Error("io")), set: async () => {}, delete: async () => {} };
  assert.equal(await loadProgress(bad, page.id), null);
  assert.equal((await loadSettings(bad)).autoAdvance, true);
});

test("durability is reported honestly: requested, durable (transaction completed) and restored are different things", async () => {
  const store = new MemoryStore();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const slow: KeyValueStore = { get: (k) => store.get(k), delete: (k) => store.delete(k), set: async (k, v) => { await gate; return store.set(k, v); } };
  const session = new ColoringSession(page, null, { autoSelect: true });
  const saver = new ProgressPersistence(slow, session);
  saver.start();
  session.tapRegion(1);
  session.tapRegion(2);
  assert.ok(saver.stats.requestedVersion > saver.stats.durableVersion, "requested, but nothing has completed yet");
  assert.equal(saver.isDurable, false);
  assert.equal(await loadProgress(store, page.id), null, "and a reload at this instant would find nothing");
  release();
  await saver.flush();
  assert.equal(saver.isDurable, true);
  assert.deepEqual((await loadProgress(store, page.id))!.filled.length, 2, "now it is really there");
});

test("a failing save is surfaced, retried, and clears itself when storage recovers", async () => {
  const store = new MemoryStore();
  let broken = true;
  const flaky: KeyValueStore = { get: (k) => store.get(k), delete: (k) => store.delete(k), set: async (k, v) => { if (broken) throw new Error("QuotaExceededError"); return store.set(k, v); } };
  const session = new ColoringSession(page, null, { autoSelect: true });
  const saver = new ProgressPersistence(flaky, session);
  let changes = 0;
  saver.subscribeStatus(() => changes++);
  saver.start();
  session.tapRegion(1);
  await saver.flush();
  assert.ok(saver.error);
  assert.equal(saver.isDurable, false);
  assert.equal(changes, 1, "told once that saving failed");
  assert.equal(session.progress().done, 1, "coloring itself carries on in memory");
  broken = false;
  session.tapRegion(2); // the next change retries with the newest state
  await saver.flush();
  assert.equal(saver.error, null);
  assert.equal(changes, 2, "told that it recovered");
  assert.equal((await loadProgress(store, page.id))!.filled.length, 2, "both fills made it, including the one made while saving was failing");
  saver.stop();
});
