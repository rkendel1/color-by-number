import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRoute, routeHref } from "../src/app/router.js";
import { ColoringSession } from "../src/engine/session.js";
import { MemoryStore, ProgressPersistence, loadProgress } from "../src/engine/store.js";
import { PICTURES, getPicture, loadPage } from "../src/pictures/index.js";
import { ProjectRepository, homeAction, pictureStatus, statusOf, type ProjectMeta } from "../src/projects/repository.js";

const picture = (id: string) => getPicture(id)!;
const total = (id: string) => loadPage(id)!.regions.length;

function rig() {
  const store = new MemoryStore();
  let n = 0;
  let t = 0;
  const repo = new ProjectRepository(store, { newId: () => `p${++n}`, now: () => `2026-12-01T00:00:${String(++t).padStart(2, "0")}Z` });
  return { store, repo };
}

/** Color the first `count` regions of a project the way the app does: a session, persisted under the project id. */
async function color(store: MemoryStore, repo: ProjectRepository, projectId: string, pictureId: string, count: number) {
  const page = loadPage(pictureId)!;
  const session = new ColoringSession(page, await loadProgress(store, projectId), undefined, () => `2026-12-02T00:00:${String(Math.min(59, session.progress().done)).padStart(2, "0")}Z`);
  const persistence = new ProgressPersistence(store, session, { id: projectId, onSaved: (s) => repo.recordProgress(projectId, s, page.regions.length) });
  persistence.start();
  session.setSettings({ autoSelect: true });
  for (const r of page.regions.slice(session.progress().done, count)) session.tapRegion(r.id);
  await persistence.flush();
  persistence.stop();
  return session;
}

test("routes: parse and build, with unknown or empty hashes landing on Home", () => {
  assert.deepEqual(parseRoute(""), { name: "home" });
  assert.deepEqual(parseRoute("#/"), { name: "home" });
  assert.deepEqual(parseRoute("#/pictures"), { name: "pictures" });
  assert.deepEqual(parseRoute("#/artwork"), { name: "artwork" });
  assert.deepEqual(parseRoute("#/color/p_abc"), { name: "color", projectId: "p_abc" });
  assert.deepEqual(parseRoute("#/color/"), { name: "home" });
  assert.deepEqual(parseRoute("#/nonsense/1"), { name: "home" });
  assert.deepEqual(parseRoute("#/print/po_1/paid"), { name: "print", orderId: "po_1", outcome: "paid" });
  assert.deepEqual(parseRoute("#/print/po_1/whatever"), { name: "print", orderId: "po_1", outcome: "cancelled" }, "anything but paid reads as not paid");
  for (const r of [{ name: "home" }, { name: "pictures" }, { name: "artwork" }, { name: "color", projectId: "a b/c" }, { name: "print", orderId: "po_1", outcome: "paid" }] as const) assert.deepEqual(parseRoute(routeHref(r)), r);
});

test("opening a picture creates one project; opening it again resumes it, never duplicates", async () => {
  const { repo } = rig();
  const a = await repo.openPicture(picture("cozy-cat"), total("cozy-cat"));
  const b = await repo.openPicture(picture("cozy-cat"), total("cozy-cat"));
  assert.equal(a.id, b.id);
  const both = await Promise.all([repo.openPicture(picture("rosette"), 95), repo.openPicture(picture("rosette"), 95)]);
  assert.equal(both[0].id, both[1].id, "even when two opens race");
  assert.equal((await repo.list()).length, 2);
  assert.equal(statusOf(a), "new");
});

test("picture and project are separate: the template is untouched, and progress is per project", async () => {
  const { store, repo } = rig();
  const before = JSON.stringify(loadPage("rosette"));
  const p = await repo.openPicture(picture("rosette"), total("rosette"));
  await color(store, repo, p.id, "rosette", 20);
  assert.equal(JSON.stringify(loadPage("rosette")), before, "coloring never changes the picture");
  // A second person (or a second go) can have their own project on the same picture.
  await store.set("project:other", { v: 1, id: "other", pictureId: "rosette", createdAt: "x", updatedAt: "2026-01-01", favorite: false, done: 0, total: 95, completedAt: null } satisfies ProjectMeta);
  await color(store, repo, "other", "rosette", 5);
  assert.equal((await loadProgress(store, p.id))!.filled.length, 20);
  assert.equal((await loadProgress(store, "other"))!.filled.length, 5);
});

test("switching pictures loses nothing: each project keeps its fills, selection, undo and redo", async () => {
  const { store, repo } = rig();
  const cat = await repo.openPicture(picture("cozy-cat"), total("cozy-cat"));
  const lake = await repo.openPicture(picture("mountain-lake"), total("mountain-lake"));
  const catSession = await color(store, repo, cat.id, "cozy-cat", 12);
  const catSnapshot = catSession.snapshot();
  catSession.undo();
  await color(store, repo, lake.id, "mountain-lake", 30);
  // Back to the cat: reload from storage, as the app does.
  const again = new ColoringSession(loadPage("cozy-cat")!, await loadProgress(store, cat.id));
  assert.equal(again.progress().done, 12, "the cat is exactly as it was");
  assert.deepEqual(again.snapshot().filled.sort((a, b) => a - b), catSnapshot.filled.sort((a, b) => a - b));
  assert.equal(again.canUndo, true);
  const metas = await repo.list();
  assert.deepEqual(Object.fromEntries(metas.map((m) => [m.pictureId, m.done])), { "cozy-cat": 12, "mountain-lake": 30 });
});

test("library summary follows progress and keeps the favorite; completion is recorded", async () => {
  const { store, repo } = rig();
  const p = await repo.openPicture(picture("rosette"), total("rosette"));
  await repo.setFavorite(p.id, true);
  await color(store, repo, p.id, "rosette", 10);
  let m = (await repo.get(p.id))!;
  assert.deepEqual([m.done, m.favorite, statusOf(m)], [10, true, "in_progress"], "saving progress did not undo the favorite");
  await color(store, repo, p.id, "rosette", 1000);
  m = (await repo.get(p.id))!;
  assert.equal(statusOf(m), "completed");
  assert.ok(m.completedAt);
  assert.equal(m.done, m.total);
});

test("concurrent favorite and save updates never clobber each other", async () => {
  const { repo } = rig();
  const p = await repo.openPicture(picture("rosette"), 95);
  const snap = { v: 1 as const, pageId: "rosette", filled: [1, 2, 3], selectedColorId: 1, undo: [], redo: [], completedAt: null, updatedAt: "2026-12-05" };
  await Promise.all([repo.setFavorite(p.id, true), repo.recordProgress(p.id, snap, 95), repo.setFavorite(p.id, false), repo.setFavorite(p.id, true)]);
  const m = (await repo.get(p.id))!;
  assert.equal(m.done, 3);
  assert.equal(m.favorite, true);
});

test("restart is durable: reset clears fills, completion and undo/redo, keeps the picture, survives reload", async () => {
  const { store, repo } = rig();
  const p = await repo.openPicture(picture("rosette"), total("rosette"));
  const s = await color(store, repo, p.id, "rosette", 1000);
  assert.equal(s.isComplete, true);
  const page = loadPage("rosette")!;
  const session = new ColoringSession(page, await loadProgress(store, p.id));
  const persistence = new ProgressPersistence(store, session, { id: p.id, onSaved: (x) => repo.recordProgress(p.id, x, page.regions.length) });
  persistence.start();
  session.reset();
  await persistence.flush();
  const reloaded = new ColoringSession(page, await loadProgress(store, p.id));
  assert.deepEqual([reloaded.progress().done, reloaded.isComplete, reloaded.canUndo, reloaded.canRedo, reloaded.completedAt], [0, false, false, false, null]);
  const m = (await repo.get(p.id))!;
  assert.deepEqual([m.done, m.completedAt, statusOf(m)], [0, null, "new"]);
  assert.equal(page.regions.length, 95, "geometry intact");
});

test("deleting removes every record of the project and nothing else, even after a save still in flight", async () => {
  const { store, repo } = rig();
  const keep = await repo.openPicture(picture("cozy-cat"), total("cozy-cat"));
  await color(store, repo, keep.id, "cozy-cat", 8);
  await store.set(`view:${keep.id}`, { zoom: 2, cx: 1, cy: 1 });
  const gone = await repo.openPicture(picture("rosette"), total("rosette"));
  await store.set(`view:${gone.id}`, { zoom: 3, cx: 5, cy: 5 });
  // A save from a workspace that was just closed is still landing when delete is asked for.
  repo.track(color(store, repo, gone.id, "rosette", 15));
  await repo.remove(gone.id);
  const keys = await store.keys("");
  assert.deepEqual(keys.filter((k) => k.includes(gone.id)), [], `leftovers: ${keys.join(", ")}`);
  assert.ok(keys.includes(`project:${keep.id}`) && keys.includes(`progress:${keep.id}`) && keys.includes(`view:${keep.id}`));
  assert.equal(await repo.get(gone.id), null);
  assert.equal(await repo.update(gone.id, (m) => m), null, "a late update cannot bring a deleted project back");
  assert.equal(await loadProgress(store, gone.id), null);
});

test("Slice 1A data migrates in place: same id, nothing rewritten, nothing lost; idempotent", async () => {
  const { store, repo } = rig();
  // What Slice 1A wrote: progress and view under the picture id, no project record.
  const page = loadPage("cottage-garden")!;
  const old = new ColoringSession(page, null, { autoSelect: true });
  for (const r of page.regions.slice(0, 33)) old.tapRegion(r.id);
  old.undo();
  const saved = old.snapshot();
  await store.set("progress:cottage-garden", saved);
  await store.set("view:cottage-garden", { zoom: 4, cx: 100, cy: 100 });
  await store.set("settings", { autoAdvance: false, autoSelect: true, highlight: true });
  const snapshotBefore = JSON.stringify([...store.data.entries()].sort());

  assert.equal(await repo.migrateSlice1A(PICTURES, total), 1);
  assert.equal(await repo.migrateSlice1A(PICTURES, total), 0, "idempotent");
  const m = (await repo.get("cottage-garden"))!;
  assert.deepEqual([m.pictureId, m.done, m.total, statusOf(m)], ["cottage-garden", 32, 99, "in_progress"]);
  for (const key of ["progress:cottage-garden", "view:cottage-garden", "settings"]) assert.equal(store.data.get(key), JSON.parse(snapshotBefore).find((e: string[]) => e[0] === key)[1], `${key} is byte-for-byte unchanged`);
  const resumed = new ColoringSession(page, await loadProgress(store, m.id));
  assert.equal(resumed.progress().done, 32);
  assert.equal(resumed.canRedo, true, "undo history came through too");
  assert.equal((await repo.findForPicture("cottage-garden"))!.id, "cottage-garden");
  // No Slice 1A data, nothing to migrate; unrelated or damaged records are ignored, never deleted.
  const empty = rig();
  assert.equal(await empty.repo.migrateSlice1A(PICTURES, total), 0);
  await empty.store.set("progress:cottage-garden", "garbage");
  assert.equal(await empty.repo.migrateSlice1A(PICTURES, total), 0);
  assert.equal(empty.store.data.has("progress:cottage-garden"), true);
});

test("picture status: new, in progress or completed, from the most recently worked project", () => {
  const mk = (id: string, pictureId: string, done: number, updatedAt: string, completed = false): ProjectMeta => ({ v: 1, id, pictureId, createdAt: updatedAt, updatedAt, favorite: false, done, total: 100, completedAt: completed ? updatedAt : null });
  assert.deepEqual(pictureStatus("rosette", []), { kind: "new" });
  assert.deepEqual(pictureStatus("rosette", [mk("a", "rosette", 0, "1")]), { kind: "new" }, "opened but never colored is still new");
  assert.deepEqual(pictureStatus("rosette", [mk("a", "rosette", 37, "1")]), { kind: "in_progress", percent: 37, projectId: "a" });
  assert.deepEqual(pictureStatus("rosette", [mk("a", "rosette", 100, "1", true)]), { kind: "completed", projectId: "a" });
  assert.deepEqual(pictureStatus("rosette", [mk("a", "rosette", 100, "1", true), mk("b", "rosette", 5, "2")]), { kind: "in_progress", percent: 5, projectId: "b" });
  assert.equal((pictureStatus("rosette", [mk("a", "rosette", 99, "1")]) as { percent: number }).percent, 99, "never rounds up to 100 before it is finished");
});

test("Home's big button: continue the latest started picture, else start the first one not yet finished, else choose", () => {
  const mk = (id: string, pictureId: string, done: number, updatedAt: string, completed = false): ProjectMeta => ({ v: 1, id, pictureId, createdAt: updatedAt, updatedAt, favorite: false, done, total: 100, completedAt: completed ? updatedAt : null });
  assert.deepEqual(homeAction([], PICTURES), { kind: "start", pictureId: "cottage-garden" });
  assert.deepEqual(homeAction([mk("a", "cozy-cat", 10, "1"), mk("b", "rosette", 3, "2")], PICTURES), { kind: "continue", projectId: "b" });
  assert.deepEqual(homeAction([mk("a", "cozy-cat", 0, "9")], PICTURES), { kind: "start", pictureId: "cottage-garden" }, "an untouched project is not something to continue");
  assert.deepEqual(homeAction([mk("a", "cottage-garden", 100, "1", true)], PICTURES), { kind: "start", pictureId: "botanical-vase" }, "a finished picture is not offered again");
  assert.deepEqual(homeAction(PICTURES.map((p, i) => mk(`p${i}`, p.id, 100, String(i), true)), PICTURES), { kind: "choose" });
});
