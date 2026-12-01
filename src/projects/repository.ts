import type { SavedProgress } from "../engine/session.js";
import type { BatchOp, BatchStore } from "../engine/store.js";
import type { Picture } from "../pictures/index.js";

/**
 * One person's work on one picture. The picture is the shared template (src/pictures); a project holds only what is
 * theirs: identity, favorite, and a summary of progress. The progress itself (fills, undo, selection) lives under
 * `progress:<projectId>` and the view under `view:<projectId>`, exactly the keys Slice 1A used with the picture id as
 * the id: so an existing Slice 1A page migrates by adding one small record, with nothing rewritten.
 */
export interface ProjectMeta {
  v: 1;
  id: string;
  pictureId: string;
  createdAt: string;
  /** Last time progress was saved: "last worked on". Opening a project does not change it. */
  updatedAt: string;
  favorite: boolean;
  done: number;
  total: number;
  completedAt: string | null;
}

export type ProjectStatus = "new" | "in_progress" | "completed";

export const statusOf = (m: Pick<ProjectMeta, "done" | "completedAt">): ProjectStatus => (m.completedAt ? "completed" : m.done > 0 ? "in_progress" : "new");

export type ListableStore = BatchStore;

const metaKey = (id: string) => `project:${id}`;
const PROJECT_KEYS = (id: string) => [metaKey(id), `progress:${id}`, `view:${id}`, `challenge:${id}`];

export interface RepositoryOptions {
  now?: () => string;
  newId?: () => string;
}

const randomId = () => `p_${(globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).replace(/-/g, "").slice(0, 20)}`;

export class ProjectRepository {
  private readonly store: BatchStore;
  private readonly now: () => string;
  private readonly newId: () => string;
  /** Meta updates are read-modify-write; running them one at a time stops a save from undoing a favorite. */
  private queue: Promise<unknown> = Promise.resolve();
  /** Writes still in flight (progress saves from a workspace that was just closed). Deleting or reopening waits for them. */
  private readonly pending = new Set<Promise<unknown>>();

  constructor(store: BatchStore, options: RepositoryOptions = {}) {
    this.store = store;
    this.now = options.now ?? (() => new Date().toISOString());
    this.newId = options.newId ?? randomId;
  }

  /** Registers a write that must finish before anything reads or deletes that project's records. */
  track(work: Promise<unknown>): void {
    const p = work.catch(() => {}).finally(() => this.pending.delete(p));
    this.pending.add(p);
  }

  async settle(): Promise<void> {
    while (this.pending.size) await Promise.all([...this.pending]);
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => {});
    return run;
  }

  async get(id: string): Promise<ProjectMeta | null> {
    const m = await this.store.get<ProjectMeta>(metaKey(id));
    return m && m.v === 1 && typeof m.pictureId === "string" ? m : null;
  }

  async list(): Promise<ProjectMeta[]> {
    const ids = (await this.store.keys("project:")).map((k) => k.slice("project:".length));
    const all = await Promise.all(ids.map((id) => this.get(id)));
    return all.filter((m): m is ProjectMeta => m !== null).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  }

  /** Applies several writes atomically, after any save in flight has landed and with no other meta update interleaved. */
  async commitBatch(ops: BatchOp[]): Promise<void> {
    await this.settle();
    await this.exclusive(() => this.store.batch(ops));
  }

  /** Which regions of a project are filled (for thumbnails). */
  async progressOf(id: string): Promise<number[]> {
    const saved = await this.store.get<SavedProgress>(`progress:${id}`).catch(() => undefined);
    return saved && Array.isArray(saved.filled) ? saved.filled.filter((n) => Number.isInteger(n)) : [];
  }

  /** The project to resume for a picture: the one worked on most recently. */
  async findForPicture(pictureId: string): Promise<ProjectMeta | null> {
    return (await this.list()).find((m) => m.pictureId === pictureId) ?? null;
  }

  /** Creates a project, or returns the existing one for that picture: opening a picture twice never makes two projects. */
  async openPicture(picture: Pick<Picture, "id"> & Partial<Picture>, total: number): Promise<ProjectMeta> {
    return this.exclusive(async () => {
      const existing = await this.findForPicture(picture.id);
      if (existing) return existing;
      const t = this.now();
      const meta: ProjectMeta = { v: 1, id: this.newId(), pictureId: picture.id, createdAt: t, updatedAt: t, favorite: false, done: 0, total, completedAt: null };
      await this.store.set(metaKey(meta.id), meta);
      return meta;
    });
  }

  update(id: string, change: (m: ProjectMeta) => ProjectMeta): Promise<ProjectMeta | null> {
    return this.exclusive(async () => {
      const m = await this.get(id);
      if (!m) return null; // deleted meanwhile: never resurrect it
      const next = change(m);
      await this.store.set(metaKey(id), next);
      return next;
    });
  }

  setFavorite(id: string, favorite: boolean) {
    return this.update(id, (m) => ({ ...m, favorite }));
  }

  /** Called after each progress save: keeps the library's summary in step without touching the favorite. */
  recordProgress(id: string, snapshot: SavedProgress, total: number) {
    return this.update(id, (m) => ({ ...m, updatedAt: snapshot.updatedAt, done: snapshot.filled.length, total, completedAt: snapshot.completedAt }));
  }

  /** Removes everything that belongs to the project, after any save in flight has landed (so none can bring it back). */
  async remove(id: string): Promise<void> {
    await this.settle();
    await this.exclusive(async () => {
      for (const key of PROJECT_KEYS(id)) await this.store.delete(key);
    });
  }

  /**
   * Slice 1A kept one picture's progress under `progress:cottage-garden` with no project record. Give that work a project
   * (same id, so the stored progress and view are used in place). Idempotent; never overwrites or deletes anything.
   */
  async migrateSlice1A(pictures: readonly Picture[], totals: (pictureId: string) => number): Promise<number> {
    let created = 0;
    // One key listing answers "is there anything to migrate?" on every launch, instead of two reads per picture.
    const keys = new Set(await this.store.keys(""));
    for (const picture of pictures) {
      if (keys.has(`project:${picture.id}`) || !keys.has(`progress:${picture.id}`)) continue;
      if (await this.get(picture.id)) continue;
      const saved = await this.store.get<SavedProgress>(`progress:${picture.id}`).catch(() => undefined);
      if (!saved || saved.v !== 1 || saved.pageId !== picture.id || !Array.isArray(saved.filled)) continue;
      const meta: ProjectMeta = {
        v: 1,
        id: picture.id,
        pictureId: picture.id,
        createdAt: saved.updatedAt ?? this.now(),
        updatedAt: saved.updatedAt ?? this.now(),
        favorite: false,
        done: saved.filled.length,
        total: totals(picture.id),
        completedAt: saved.completedAt ?? null,
      };
      await this.exclusive(() => this.store.set(metaKey(meta.id), meta));
      created++;
    }
    return created;
  }
}

export type PictureStatus = { kind: "new" } | { kind: "in_progress"; percent: number; projectId: string } | { kind: "completed"; projectId: string };

/** What the picture picker shows for each picture: new, in progress, or completed, from its most recent project. */
export function pictureStatus(pictureId: string, projects: readonly ProjectMeta[]): PictureStatus {
  const m = projects.filter((p) => p.pictureId === pictureId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  if (!m) return { kind: "new" };
  const s = statusOf(m);
  if (s === "completed") return { kind: "completed", projectId: m.id };
  if (s === "new") return { kind: "new" };
  return { kind: "in_progress", percent: Math.min(99, Math.max(1, Math.round((m.done / Math.max(1, m.total)) * 100))), projectId: m.id };
}

/** What the big button on Home does: resume what was started, else begin the first picture not yet colored, else pick. */
export type HomeAction = { kind: "continue"; projectId: string } | { kind: "start"; pictureId: string } | { kind: "choose" };

export function homeAction(projects: readonly ProjectMeta[], pictures: readonly Picture[]): HomeAction {
  const resumable = projects.filter((p) => statusOf(p) === "in_progress").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  if (resumable) return { kind: "continue", projectId: resumable.id };
  const fresh = pictures.find((pic) => !projects.some((p) => p.pictureId === pic.id && statusOf(p) === "completed"));
  return fresh ? { kind: "start", pictureId: fresh.id } : { kind: "choose" };
}
