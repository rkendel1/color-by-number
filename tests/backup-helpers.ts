import { toBase64 } from "../src/backup/base64.js";
import { buildBackup, type BackupContext } from "../src/backup/export.js";
import { canonicalJson, utf8 } from "../src/backup/canonical.js";
import { readZip, writeZip } from "../src/backup/zip.js";
import { sha256 } from "../src/backup/sha256.js";
import { convert } from "../src/conversion/engine.js";
import { fixture } from "../src/conversion/fixtures/synthetic.js";
import { ColoringSession } from "../src/engine/session.js";
import { MemoryStore, ProgressPersistence, loadProgress } from "../src/engine/store.js";
import { PictureCatalog, userPictureKey, type UserPictureRecord } from "../src/pictures/catalog.js";
import { loadPage } from "../src/pictures/index.js";
import { ProjectRepository } from "../src/projects/repository.js";

export interface Device {
  store: MemoryStore;
  repo: ProjectRepository;
  catalog: PictureCatalog;
  ctx: BackupContext;
}

let counter = 0;
export function device(nowIso = "2026-12-03T10:00:00.000Z"): Device {
  const store = new MemoryStore();
  const repo = new ProjectRepository(store, { newId: () => `p${++counter}`, now: () => nowIso });
  const catalog = new PictureCatalog(store);
  return { store, repo, catalog, ctx: { repo, store, catalog, now: () => nowIso } };
}

let userPicture: Promise<UserPictureRecord> | undefined;
/** A real user-made picture: the conversion engine run on a fixture photo, with the "original" attached. */
export function sampleUserPicture(id = "mine-1", title = "My dog"): Promise<UserPictureRecord> {
  userPicture ??= convert({ image: fixture("flowers").image, complexity: "standard" }).then((r) => ({
    v: 1 as const,
    id: "mine-1",
    title: "My dog",
    subject: "From my photo",
    createdAt: "2026-12-01T09:00:00.000Z",
    document: r.document,
    geometry: toBase64(r.assets.geometry),
    regionMap: toBase64(r.assets.regionMap),
    source: { type: "image/jpeg", data: toBase64(Uint8Array.from({ length: 5000 }, (_, i) => (i * 31) & 255)) },
  }));
  return userPicture.then((r) => ({ ...r, id, title }));
}

export async function addUserPicture(d: Device, id = "mine-1", title = "My dog") {
  const rec = await sampleUserPicture(id, title);
  // The record's page id is the picture id: rebuild the document view with that id by storing under the new id.
  await d.store.set(userPictureKey(id), rec);
  d.catalog.forget(id);
  return rec;
}

/** Color `count` regions of a project exactly as the app does (session + persistence under the project id). */
export async function colorProject(d: Device, projectId: string, count: number, options: { undo?: number; view?: boolean } = {}) {
  const meta = (await d.repo.get(projectId))!;
  const page = (await d.catalog.resolve(meta.pictureId))!.page;
  let tick = 0;
  const session = new ColoringSession(page, await loadProgress(d.store, projectId), undefined, () => `2026-12-02T08:00:${String(++tick % 60).padStart(2, "0")}Z`);
  const persistence = new ProgressPersistence(d.store, session, { id: projectId, onSaved: (s) => d.repo.recordProgress(projectId, s, page.regions.length) });
  persistence.start();
  session.setSettings({ autoSelect: true });
  for (const r of page.regions.slice(session.progress().done, count)) session.tapRegion(r.id);
  for (let i = 0; i < (options.undo ?? 0); i++) session.undo();
  await persistence.flush();
  persistence.stop();
  if (options.view) await d.store.set(`view:${projectId}`, { zoom: 3.5, cx: 420.5, cy: 612.25 });
  return session;
}

export async function newProject(d: Device, pictureId: string) {
  const resolved = (await d.catalog.resolve(pictureId))!;
  return d.repo.openPicture({ id: pictureId, version: 1, title: resolved.title, subject: "", blurb: "", build: () => resolved.page }, resolved.page.regions.length);
}

/** Everything that defines a project logically: used to prove a round trip changes nothing. */
export async function logical(d: Device, projectId: string) {
  const meta = (await d.repo.get(projectId))!;
  const progress = (await d.store.get<{ filled: number[]; selectedColorId: number | null; undo: number[]; redo: number[]; completedAt: string | null }>(`progress:${projectId}`))!;
  return {
    pictureId: meta.pictureId,
    favorite: meta.favorite,
    completedAt: meta.completedAt,
    done: meta.done,
    total: meta.total,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    filled: [...progress.filled].sort((a, b) => a - b),
    selectedColorId: progress.selectedColorId,
    undo: progress.undo,
    redo: progress.redo,
    view: (await d.store.get(`view:${projectId}`)) ?? null,
  };
}

export async function libraryOf(d: Device, count = 3) {
  const a = await newProject(d, "cottage-garden");
  const b = await newProject(d, "cozy-cat");
  await colorProject(d, a.id, 20, { undo: 2, view: true });
  await colorProject(d, b.id, 1000);
  await d.repo.setFavorite(b.id, true);
  const ids = [a.id, b.id];
  if (count > 2) {
    await addUserPicture(d);
    const c = await newProject(d, "mine-1");
    await colorProject(d, c.id, 15, { undo: 1, view: true });
    ids.push(c.id);
  }
  return ids;
}

/** Rewrites an archive: parse it, let the test change files, write it back (the manifest is NOT recomputed). */
export async function rezip(bytes: Uint8Array, change: (files: Map<string, Uint8Array>) => void): Promise<Uint8Array> {
  const files = await readZip(bytes);
  change(files);
  return writeZip([...files].map(([path, data]) => ({ path, data })));
}

export const editManifest = (files: Map<string, Uint8Array>, edit: (m: any) => void) => {
  const m = JSON.parse(new TextDecoder().decode(files.get("manifest.json")!));
  edit(m);
  files.set("manifest.json", utf8(canonicalJson(m)));
};

export const backupOf = (d: Device, ids: string[], kind: "project" | "library" = "library") => buildBackup(d.ctx, ids, kind);
export { loadPage, sha256 };
