import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBackup } from "../src/backup/export.js";
import { BackupError } from "../src/backup/format.js";
import { commitRestore, planRestore, readBackup, type RestoreDeps } from "../src/backup/restore.js";
import { readZip } from "../src/backup/zip.js";
import { sha256 } from "../src/backup/sha256.js";
import { ColoringSession } from "../src/engine/session.js";
import { MemoryStore, loadProgress, type BatchOp, type BatchStore } from "../src/engine/store.js";
import { RegionIndex } from "../src/engine/geometry.js";
import { PictureCatalog } from "../src/pictures/catalog.js";
import { ProjectRepository } from "../src/projects/repository.js";
import { addUserPicture, backupOf, colorProject, device, editManifest, libraryOf, logical, newProject, rezip, type Device } from "./backup-helpers.js";

const deps = (d: Device): RestoreDeps => ({ repo: d.repo, store: d.store, catalog: d.catalog });
const snapshot = (s: MemoryStore) => JSON.stringify([...s.data.entries()].sort());

async function restoreAll(from: Uint8Array, into: Device, choices: Record<string, { choice: any; confirmReplace?: boolean }> = {}) {
  const plan = await planRestore(await readBackup(from, into.catalog), deps(into));
  return { plan, result: await commitRestore(plan, choices, deps(into)) };
}

test("library backup → restore on a new device: every project comes back logically identical, with the user's picture", async () => {
  const a = device();
  const ids = await libraryOf(a);
  const built = await backupOf(a, ids);
  assert.equal(built.manifest.counts.projects, 3);
  assert.deepEqual(built.manifest.pictures.map((p) => `${p.id}:${p.kind}`), ["cottage-garden:builtin", "cozy-cat:builtin", "mine-1:user"]);

  const b = device();
  const { result } = await restoreAll(built.bytes, b);
  assert.deepEqual(result.added.sort(), [...ids].sort());
  assert.equal(result.picturesAdded, 1);
  for (const id of ids) assert.deepEqual(await logical(b, id), await logical(a, id), `project ${id}`);
  assert.equal((await b.repo.list()).length, 3);
});

test("a restored project actually opens and can be colored, including one on a restored user picture", async () => {
  const a = device();
  const ids = await libraryOf(a);
  const b = device();
  await restoreAll((await backupOf(a, ids)).bytes, b);
  for (const id of ids) {
    const meta = (await b.repo.get(id))!;
    const picture = (await b.catalog.resolve(meta.pictureId))!;
    assert.ok(picture, `picture ${meta.pictureId} resolves on the new device`);
    const session = new ColoringSession(picture.page, await loadProgress(b.store, id));
    assert.equal(session.progress().done, meta.done, "progress restored into a live session");
    const index = new RegionIndex(picture.page.regions);
    const before = session.progress().done;
    session.setSettings({ autoSelect: true });
    const next = picture.page.regions.find((r) => !session.isFilled(r.id));
    if (next) {
      assert.equal(session.tapRegion(index.hitTest(next.labelPosition.x, next.labelPosition.y)).kind, "filled", "a tap fills a region of the restored picture");
      assert.equal(session.progress().done, before + 1);
    }
  }
  // The restored user picture is byte-for-byte the original assets.
  const orig = (await a.catalog.getUserRecord("mine-1"))!;
  const copy = (await b.catalog.getUserRecord("mine-1"))!;
  assert.equal(copy.geometry, orig.geometry);
  assert.equal(copy.regionMap, orig.regionMap);
  assert.deepEqual(copy.source, orig.source, "the original photo survives");
});

test("single-project export contains just that project and what it needs", async () => {
  const a = device();
  const ids = await libraryOf(a);
  const mine = ids[2]!;
  const one = await backupOf(a, [mine], "project");
  assert.equal(one.manifest.kind, "project");
  assert.deepEqual(one.manifest.projects.map((p) => p.id), [mine]);
  assert.deepEqual(one.manifest.pictures.map((p) => p.id), ["mine-1"]);
  const files = await readZip(one.bytes);
  assert.ok([...files.keys()].some((k) => k === "pictures/mine-1/geometry.bin") && [...files.keys()].some((k) => k.startsWith("pictures/mine-1/source.")));
  assert.ok(![...files.keys()].some((k) => k.includes("cottage")), "other projects and pictures are not included");
  assert.match(one.filename, /^Color-Anything-my-dog-2026-12-03\.zip$/);
  const b = device();
  await restoreAll(one.bytes, b);
  assert.deepEqual((await b.repo.list()).map((m) => m.id), [mine]);
  assert.deepEqual(await logical(b, mine), await logical(a, mine));
  // A built-in project exports as a reference: no geometry is duplicated.
  const builtin = await backupOf(a, [ids[0]!], "project");
  assert.deepEqual([...(await readZip(builtin.bytes)).keys()].sort(), ["manifest.json", `projects/${ids[0]}/project.json`]);
});

test("several projects on one picture share one picture entry and all come back", async () => {
  const a = device();
  const p1 = await newProject(a, "rosette");
  await colorProject(a, p1.id, 10);
  await a.store.set("project:second", { ...(await a.repo.get(p1.id))!, id: "second" });
  await a.store.set("progress:second", { ...(await a.store.get<any>(`progress:${p1.id}`)), filled: [1, 2, 3], undo: [1, 2, 3], redo: [] });
  const built = await backupOf(a, [p1.id, "second"]);
  assert.equal(built.manifest.pictures.length, 1);
  const b = device();
  const { result } = await restoreAll(built.bytes, b);
  assert.equal(result.added.length, 2);
  assert.equal((await logical(b, "second")).done, 3, "the summary is derived from the restored progress, not trusted from elsewhere");
  assert.deepEqual((await logical(b, "second")).filled, [1, 2, 3]);
});

test("export is deterministic and the manifest inventories every file with its SHA-256", async () => {
  const a = device();
  const ids = await libraryOf(a);
  const x = await backupOf(a, ids);
  const y = await backupOf(a, [...ids].reverse());
  assert.deepEqual(x.bytes, y.bytes, "same data, same bytes, whatever order was asked for");
  const files = await readZip(x.bytes);
  assert.equal(x.manifest.files.length, files.size - 1);
  for (const f of x.manifest.files) assert.equal(sha256(files.get(f.path)!), f.sha256, f.path);
  assert.equal(x.manifest.formatVersion, 1);
  assert.equal(x.manifest.app.name, "Color Anything");
});

test("conflicts: restoring onto the same device defaults to skipping what is identical; nothing is overwritten", async () => {
  const a = device();
  const ids = await libraryOf(a);
  const built = await backupOf(a, ids);
  const before = snapshot(a.store);
  const plan = await planRestore(await readBackup(built.bytes, a.catalog), deps(a));
  assert.ok(plan.projects.every((p) => p.existing?.identical && p.choice === "skip"), "already here, identical → skip");
  const res = await commitRestore(plan, {}, deps(a));
  assert.equal(res.skipped.length, 3);
  assert.equal(snapshot(a.store), before, "byte-for-byte unchanged");
});

test("conflicts: a project that has since changed defaults to a copy; the original is preserved; retries make no second copy", async () => {
  const a = device();
  const ids = await libraryOf(a);
  const built = await backupOf(a, ids);
  const target = ids[0]!;
  const atBackup = await logical(a, target);
  await colorProject(a, target, 40); // now the device has more colors than the backup
  const current = await logical(a, target);
  const plan = await planRestore(await readBackup(built.bytes, a.catalog), deps(a));
  const planned = plan.projects.find((p) => p.id === target)!;
  assert.equal(planned.existing?.identical, false);
  assert.equal(planned.choice, "copy");
  assert.ok(planned.choices.includes("replace") && planned.choices.includes("skip"));
  const r1 = await commitRestore(plan, {}, deps(a));
  assert.equal(r1.copied.length, 1);
  assert.deepEqual(await logical(a, target), current, "the original project is untouched");
  const copy = r1.copied[0]!.to;
  assert.notEqual(copy, target);
  assert.deepEqual(await logical(a, copy), atBackup, "the copy has exactly the backup's state (fills, undo history, view)");
  assert.equal((await a.repo.list()).length, 4);
  // Retry the same restore (twice): no more copies, and a copy colored since is not overwritten.
  await colorProject(a, copy, 30);
  const keep = snapshot(a.store);
  for (let i = 0; i < 2; i++) {
    const { result } = await restoreAll(built.bytes, a);
    assert.deepEqual(result.copied, []);
    assert.ok(result.alreadyRestored.includes(target));
  }
  assert.equal(snapshot(a.store), keep);
  assert.equal((await a.repo.list()).length, 4);
});

test("replace needs explicit confirmation, then overwrites exactly that project", async () => {
  const a = device();
  const ids = await libraryOf(a);
  const built = await backupOf(a, ids);
  const target = ids[0]!;
  const original = await logical(a, target);
  await colorProject(a, target, 60);
  const other = await logical(a, ids[1]!);
  const plan = await planRestore(await readBackup(built.bytes, a.catalog), deps(a));
  const before = snapshot(a.store);
  await assert.rejects(commitRestore(plan, { [target]: { choice: "replace" } }, deps(a)), (e: BackupError) => e.code === "needs-confirmation");
  await assert.rejects(commitRestore(plan, { [target]: { choice: "replace", confirmReplace: false } }, deps(a)), (e: BackupError) => e.code === "needs-confirmation");
  assert.equal(snapshot(a.store), before, "refused: nothing changed");
  const res = await commitRestore(plan, { [target]: { choice: "replace", confirmReplace: true } }, deps(a));
  assert.deepEqual(res.replaced, [target]);
  assert.deepEqual(await logical(a, target), original);
  assert.deepEqual(await logical(a, ids[1]!), other, "other projects untouched");
});

test("a different picture with the same id is added separately, never overwritten, and the project follows it", async () => {
  const a = device();
  await addUserPicture(a, "mine-1", "My dog");
  const p = await newProject(a, "mine-1");
  await colorProject(a, p.id, 12);
  const built = await backupOf(a, [p.id]);
  const b = device();
  await addUserPicture(b, "mine-1", "My dog");
  const rec = (await b.catalog.getUserRecord("mine-1"))!;
  // On device b, "mine-1" is a different picture (rebuilt from another fixture's geometry).
  const other = await (await import("../src/conversion/engine.js")).convert({ image: (await import("../src/conversion/fixtures/synthetic.js")).fixture("flowers").image, complexity: "simple" });
  const { toBase64 } = await import("../src/backup/base64.js");
  await b.store.set("upicture:mine-1", { ...rec, document: other.document, geometry: toBase64(other.assets.geometry), regionMap: toBase64(other.assets.regionMap) });
  b.catalog.forget("mine-1");
  const plan = await planRestore(await readBackup(built.bytes, b.catalog), deps(b));
  assert.equal(plan.userPictures[0]!.state, "different");
  const before = (await b.catalog.getUserRecord("mine-1"))!.geometry;
  const { result } = await restoreAll(built.bytes, b);
  assert.equal((await b.catalog.getUserRecord("mine-1"))!.geometry, before, "the existing picture was not overwritten");
  assert.equal(result.picturesAdded, 1);
  const restored = (await b.repo.get(p.id))!;
  assert.notEqual(restored.pictureId, "mine-1", "the project points at the separately added picture");
  const pic = (await b.catalog.resolve(restored.pictureId))!;
  assert.equal(pic.page.regions.length, (await a.catalog.resolve("mine-1"))!.page.regions.length);
  assert.equal(new ColoringSession(pic.page, await loadProgress(b.store, p.id)).progress().done, 12);
});

// ---------- bad archives

test("not a backup / damaged / tampered archives are refused with a plain explanation", async () => {
  const a = device();
  const ids = await libraryOf(a);
  const good = (await backupOf(a, ids)).bytes;
  const cat = device().catalog;
  const code = async (bytes: Uint8Array) => readBackup(bytes, cat).then(() => "ok", (e: BackupError) => `${e.code}: ${e.message}`);

  assert.match(await code(new TextEncoder().encode("hello")), /^not-a-backup/);
  assert.match(await code(new Uint8Array(0)), /^not-a-backup/);
  assert.match(await code(await rezip(good, (f) => f.delete("manifest.json"))), /^not-a-backup.*no manifest/);
  assert.match(await code(await rezip(good, (f) => editManifest(f, (m) => (m.format = "something.else")))), /^not-a-backup/);
  assert.match(await code(good.slice(0, good.length - 40)), /^corrupt.*incomplete/);
  assert.match(await code(await rezip(good, (f) => f.set("manifest.json", new TextEncoder().encode("{ not json")))), /^corrupt/);

  // Checksum: change a file's bytes but not the manifest.
  const victim = `projects/${ids[0]}/project.json`;
  const tampered = await rezip(good, (f) => f.set(victim, new TextEncoder().encode(new TextDecoder().decode(f.get(victim)!).replace('"favorite": false', '"favorite": true'))));
  const msg = await code(tampered);
  assert.match(msg, /^checksum/);
  assert.ok(msg.includes(victim), "names the file");
  // Size change.
  assert.match(await code(await rezip(good, (f) => f.set(victim, new Uint8Array([...f.get(victim)!, 32])))), /^checksum.*size/);
  // Flip a byte in a binary asset.
  const asset = "pictures/mine-1/geometry.bin";
  assert.match(await code(await rezip(good, (f) => { const d = Uint8Array.from(f.get(asset)!); d[40]! ^= 1; f.set(asset, d); })), /^checksum/);
  // Missing asset (manifest still lists it).
  assert.match(await code(await rezip(good, (f) => f.delete(asset))), /^missing-file.*incomplete/);
  // An extra, unlisted file.
  assert.match(await code(await rezip(good, (f) => f.set("pictures/mine-1/evil.bin", new Uint8Array(3)))), /^invalid.*does not list/);
  // Manifest lies about identifiers / structure.
  assert.match(await code(await rezip(good, (f) => editManifest(f, (m) => (m.projects[0].id = "../../x")))), /^invalid.*not allowed/);
  assert.match(await code(await rezip(good, (f) => editManifest(f, (m) => (m.files = "nope")))), /^invalid.*damaged/);
  assert.match(await code(await rezip(good, (f) => editManifest(f, (m) => m.projects.push(m.projects[0])))), /^invalid.*twice/);
  assert.match(await code(await rezip(good, (f) => editManifest(f, (m) => (m.projects[0].pictureId = "ghost")))), /^invalid/);
});

test("newer format versions fail safely; older/equal ones read; unknown extra manifest fields are tolerated", async () => {
  const a = device();
  const ids = await libraryOf(a, 2);
  const good = (await backupOf(a, ids)).bytes;
  const cat = device().catalog;
  for (const edit of [(m: any) => (m.formatVersion = 2), (m: any) => ((m.formatVersion = 1), (m.minReaderVersion = 2))]) {
    const err = await readBackup(await rezip(good, (f) => editManifest(f, edit)), cat).then(() => null, (e: BackupError) => e);
    assert.equal(err?.code, "unsupported-version");
    assert.match(err!.message, /newer version of Color Anything/);
    assert.match(err!.message, /Nothing was changed/);
  }
  assert.equal((await readBackup(await rezip(good, (f) => editManifest(f, (m) => (m.futureField = { anything: true }))), cat)).manifest.counts.projects, 2);
  await assert.rejects(readBackup(await rezip(good, (f) => editManifest(f, (m) => (m.formatVersion = 0))), cat), (e: BackupError) => e.code === "invalid");
});

test("device-dependent problems block only the affected project; the rest still restores", async () => {
  const a = device();
  const ids = await libraryOf(a);
  const good = (await backupOf(a, ids)).bytes;
  const b = device();
  // A built-in picture whose recorded definition differs from this device's.
  const mismatch = await rezip(good, (f) => editManifest(f, (m) => (m.pictures.find((p: any) => p.id === "cozy-cat").definition = "0".repeat(64))));
  let plan = await planRestore(await readBackup(mismatch, b.catalog), deps(b));
  const blocked = plan.projects.filter((p) => p.blocked);
  assert.deepEqual(blocked.map((p) => p.pictureId), ["cozy-cat"]);
  assert.match(blocked[0]!.blocked!, /different version/);
  assert.deepEqual(blocked[0]!.choices, ["skip"]);
  let res = await commitRestore(plan, {}, deps(b));
  assert.equal(res.added.length, 2);
  assert.equal(res.skipped.length, 1);
  assert.equal(await b.repo.get(blocked[0]!.id), null, "the blocked project was not written at all");
  // A built-in picture this app does not have.
  const unknown = await rezip(good, (f) => editManifest(f, (m) => (m.pictures.find((p: any) => p.id === "cozy-cat").id = "future-picture")));
  const unknownPatched = await rezip(unknown, (f) => editManifest(f, (m) => m.projects.forEach((p: any) => p.pictureId === "cozy-cat" && (p.pictureId = "future-picture"))));
  void unknownPatched; // project files still say cozy-cat: that mismatch is a structural error
  await assert.rejects(readBackup(unknown, device().catalog), (e: BackupError) => e.code === "invalid");
  // Progress that cannot belong to the picture.
  const badProgress = await rezip(good, (f) => {
    const path = `projects/${ids[0]}/project.json`;
    const p = JSON.parse(new TextDecoder().decode(f.get(path)!));
    p.progress.filled.push(99999);
    const data = new TextEncoder().encode(JSON.stringify(p));
    f.set(path, data);
    editManifest(f, (m) => {
      const e = m.files.find((x: any) => x.path === path);
      e.size = data.length;
      e.sha256 = sha256(data);
    });
  });
  const c = device();
  plan = await planRestore(await readBackup(badProgress, c.catalog), deps(c));
  assert.match(plan.projects.find((p) => p.id === ids[0])!.blocked!, /regions this picture doesn't have/);
  res = await commitRestore(plan, {}, deps(c));
  assert.equal(res.added.length, 2);
});

// ---------- reliability

class SpyStore extends MemoryStore {
  log: string[] = [];
  failBatch: Error | null = null;
  override async set(key: string, value: unknown) {
    this.log.push(`set ${key}`);
    return super.set(key, value);
  }
  override async delete(key: string) {
    this.log.push(`delete ${key}`);
    return super.delete(key);
  }
  override async batch(ops: BatchOp[]) {
    this.log.push(`batch ${ops.length}`);
    if (this.failBatch) throw this.failBatch;
    return super.batch(ops);
  }
}

function spyDevice(): { d: Device; store: SpyStore } {
  const store = new SpyStore();
  const repo = new ProjectRepository(store, { newId: () => "px", now: () => "2026-12-03T10:00:00.000Z" });
  const catalog = new PictureCatalog(store);
  return { d: { store, repo, catalog, ctx: { repo, store, catalog } }, store };
}

test("interrupted restore: a failure leaves the device exactly as it was, and a retry then succeeds once", async () => {
  const a = device();
  const ids = await libraryOf(a);
  const built = (await backupOf(a, ids)).bytes;
  const { d, store } = spyDevice();
  await d.repo.openPicture({ id: "rosette", version: 1, title: "R", subject: "", blurb: "", build: () => (null as never) }, 95);
  const before = snapshot(store);
  const plan = await planRestore(await readBackup(built, d.catalog), deps(d));
  store.failBatch = new Error("disk full / interrupted");
  store.log = [];
  await assert.rejects(commitRestore(plan, {}, deps(d)), /disk full/);
  assert.equal(snapshot(store), before, "nothing from the backup was written");
  assert.deepEqual(store.log.filter((l) => !l.startsWith("batch")), [], "no write happened outside the single atomic batch");
  assert.deepEqual(store.log, [`batch ${store.log[0]!.split(" ")[1]}`], "exactly one batch");
  store.failBatch = null;
  const ok = await commitRestore(plan, {}, deps(d));
  assert.equal(ok.added.length, 3);
  assert.equal((await d.repo.list()).length, 4);
  const again = await commitRestore(await planRestore(await readBackup(built, d.catalog), deps(d)), {}, deps(d));
  assert.equal(again.added.length + again.copied.length, 0, "a repeated attempt adds nothing");
  assert.equal((await d.repo.list()).length, 4);
});

test("the atomic batch really is all-or-nothing (a value that cannot be stored aborts everything queued with it)", async () => {
  const s = new MemoryStore();
  await s.set("keep", 1);
  const before = snapshot(s);
  await assert.rejects(s.batch([{ op: "set", key: "a", value: 1 }, { op: "delete", key: "keep" }, { op: "set", key: "b", value: () => 1 }]), /cannot be stored/);
  assert.equal(snapshot(s), before);
});

test("the plan is re-checked at commit time: if the device changed meanwhile, nothing is written", async () => {
  const a = device();
  const ids = await libraryOf(a, 2);
  const built = (await backupOf(a, ids)).bytes;
  const b = device();
  const plan = await planRestore(await readBackup(built, b.catalog), deps(b));
  await newProject(b, "cottage-garden"); // unrelated
  await b.store.set(`project:${ids[0]}`, { v: 1, id: ids[0], pictureId: "cottage-garden", createdAt: "x", updatedAt: "y", favorite: false, done: 0, total: 99, completedAt: null });
  const before = snapshot(b.store);
  await assert.rejects(commitRestore(plan, {}, deps(b)), (e: BackupError) => e.code === "changed");
  assert.equal(snapshot(b.store), before);
});

test("repeated restore attempts converge: the same backup restored three times leaves one copy of everything", async () => {
  const a = device();
  const ids = await libraryOf(a);
  const built = (await backupOf(a, ids)).bytes;
  const b = device();
  for (let i = 0; i < 3; i++) await restoreAll(built, b);
  assert.equal((await b.repo.list()).length, 3);
  assert.equal((await b.store.keys("upicture:")).length, 1);
});

// ---------- compatibility and scale

test("Slice 1A and 1B data back up and restore (migrated project, no progress record, no view)", async () => {
  const a = device();
  // Slice 1A layout: progress + view under the picture id, migrated in place by Slice 1B.
  const page = (await a.catalog.resolve("cottage-garden"))!.page;
  const old = new ColoringSession(page, null, { autoSelect: true });
  for (const r of page.regions.slice(0, 25)) old.tapRegion(r.id);
  await a.store.set("progress:cottage-garden", old.snapshot());
  await a.store.set("view:cottage-garden", { zoom: 2, cx: 500, cy: 600 });
  const { loadPage } = await import("../src/pictures/index.js");
  const { PICTURES } = await import("../src/pictures/index.js");
  await a.repo.migrateSlice1A(PICTURES, (id) => loadPage(id)!.regions.length);
  // A 1B project that was opened but never colored: meta only.
  const fresh = await newProject(a, "rosette");
  const built = await backupOf(a, ["cottage-garden", fresh.id]);
  const b = device();
  await restoreAll(built.bytes, b);
  assert.deepEqual(await logical(b, "cottage-garden"), await logical(a, "cottage-garden"));
  const f = (await b.repo.get(fresh.id))!;
  assert.deepEqual([f.done, f.completedAt], [0, null]);
  assert.equal(new ColoringSession(page, await loadProgress(b.store, "cottage-garden")).progress().done, 25);
});

test("a large library (250 projects, 12 user pictures) exports and restores correctly and quickly", async () => {
  const a = device();
  const ids: string[] = [];
  const base = await newProject(a, "cottage-garden");
  await colorProject(a, base.id, 60);
  const baseMeta = (await a.repo.get(base.id))!;
  const baseProgress = (await a.store.get<any>(`progress:${base.id}`))!;
  for (let u = 0; u < 12; u++) await addUserPicture(a, `mine-${u}`, `Photo ${u}`);
  for (let i = 0; i < 250; i++) {
    const id = `big-${i}`;
    const pictureId = i < 36 ? `mine-${i % 12}` : ["cottage-garden", "cozy-cat", "rosette", "balloon-village"][i % 4]!;
    const filled = baseProgress.filled.slice(0, 1 + (i % 50));
    await a.store.set(`project:${id}`, { ...baseMeta, id, pictureId, done: filled.length });
    await a.store.set(`progress:${id}`, { ...baseProgress, pageId: pictureId, filled, undo: [], redo: [] });
    ids.push(id);
  }
  const t0 = performance.now();
  const built = await backupOf(a, ids);
  const tExport = performance.now() - t0;
  const b = device();
  const t1 = performance.now();
  const { result } = await restoreAll(built.bytes, b);
  const tRestore = performance.now() - t1;
  assert.equal(result.added.length, 250);
  assert.equal(result.picturesAdded, 12);
  assert.equal((await b.repo.list()).length, 250);
  for (const id of [ids[0]!, ids[37]!, ids[249]!]) assert.deepEqual((await logical(b, id)).filled, (await logical(a, id)).filled);
  console.log(`      large library: ${(built.bytes.length / 1e6).toFixed(1)} MB archive, export ${tExport.toFixed(0)} ms, restore ${tRestore.toFixed(0)} ms`);
  assert.ok(tExport < 15000 && tRestore < 15000, `export ${tExport} ms, restore ${tRestore} ms`);
});
