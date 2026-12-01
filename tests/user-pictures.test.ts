import assert from "node:assert/strict";
import test from "node:test";
import { buildBackup } from "../src/backup/export.js";
import { commitRestore, planRestore, readBackup } from "../src/backup/restore.js";
import { fromBase64 } from "../src/backup/base64.js";
import { convert } from "../src/conversion/engine.js";
import { fixture } from "../src/conversion/fixtures/synthetic.js";
import { ColoringSession } from "../src/engine/session.js";
import { buildUserRecord, defaultTitle, newPictureId, saveUserPicture } from "../src/pictures/userPictures.js";
import { device } from "./backup-helpers.js";

const original = Uint8Array.from({ length: 3000 }, (_, i) => (i * 7) & 255);
const crop = { preset: "square" as const, zoom: 1.5, cx: 240, cy: 180, x: 100, y: 50, width: 300, height: 300 };

async function made(id: string) {
  const result = await convert({ image: fixture("flowers").image, complexity: "simple" });
  return buildUserRecord({ id, title: "My flowers", result, original: { type: "image/jpeg", bytes: original }, crop, createdAt: "2026-12-02T09:00:00.000Z" });
}

test("ids are unique, short, and valid for backups", () => {
  const ids = new Set(Array.from({ length: 200 }, () => newPictureId()));
  assert.equal(ids.size, 200);
  for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]{1,80}$/);
});

test("a saved photo picture behaves like any picture: it resolves, is colorable, and keeps the original byte for byte", async () => {
  const d = device();
  const rec = await made("u_abc");
  await saveUserPicture(d.store, rec);
  const picture = (await d.catalog.resolve("u_abc"))!;
  assert.equal(picture.kind, "user");
  assert.equal(picture.page.regions.length, rec.document.regions.length);
  const session = new ColoringSession(picture.page);
  session.setSettings({ autoSelect: true });
  for (const r of picture.page.regions) session.tapRegion(r.id);
  assert.ok(session.isComplete);
  assert.deepEqual(fromBase64((await d.catalog.getUserRecord("u_abc"))!.source!.data), original);
});

test("a photo picture is in backups with its original and its framing, and restores with both", async () => {
  const a = device();
  await saveUserPicture(a.store, await made("u_abc"));
  const meta = await a.repo.openPicture({ id: "u_abc" }, (await a.catalog.resolve("u_abc"))!.page.regions.length);
  const built = await buildBackup(a.ctx, [meta.id], "library");
  const b = device();
  const plan = await planRestore(await readBackup(built.bytes, b.catalog), { repo: b.repo, store: b.store, catalog: b.catalog });
  await commitRestore(plan, {}, { repo: b.repo, store: b.store, catalog: b.catalog });
  const back = (await b.catalog.getUserRecord("u_abc"))!;
  assert.deepEqual(back.crop, crop);
  assert.deepEqual(fromBase64(back.source!.data), original);
  assert.equal((await b.repo.list()).length, 1);
  assert.ok(meta.id);
});

test("titles: a dated default that never repeats one already in the library", () => {
  const d = new Date(2026, 11, 1);
  const first = defaultTitle(d);
  assert.match(first, /^Photo, /);
  assert.equal(defaultTitle(d, [first]), `${first} (2)`);
  assert.equal(defaultTitle(d, [first, `${first} (2)`]), `${first} (3)`);
});
