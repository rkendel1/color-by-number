import { toColoringPage } from "../conversion/adapter.js";
import type { ConversionDocument } from "../conversion/types.js";
import type { SavedProgress } from "../engine/session.js";
import type { BatchOp, BatchStore } from "../engine/store.js";
import type { ColoringPage } from "../engine/types.js";
import type { PictureCatalog, UserPictureCrop, UserPictureRecord } from "../pictures/catalog.js";

const PRESETS = ["whole", "square", "landscape", "portrait", "wide"];
/** A stored crop is only a convenience for making another version: a malformed one is dropped, never an error. */
const validCrop = (c: unknown): c is UserPictureCrop => {
  const o = c as Record<string, unknown> | null;
  return !!o && typeof o === "object" && PRESETS.includes(o.preset as string) && ["zoom", "cx", "cy", "x", "y", "width", "height"].every((k) => typeof o[k] === "number" && Number.isFinite(o[k]));
};
import { userPictureKey } from "../pictures/catalog.js";
import { statusOf, type ProjectMeta, type ProjectRepository, type ProjectStatus } from "../projects/repository.js";
import { toBase64 } from "./base64.js";
import { pictureFingerprintFor } from "./fingerprintFor.js";
import { BackupError, FORMAT, ID_PATTERN, MAX_READABLE_VERSION, PICTURE_SCHEMA, PROJECT_SCHEMA, type Manifest, type ManifestPicture, type PictureFile, type ProjectFile } from "./format.js";
import { sha256 } from "./sha256.js";
import { readZip, ZipError } from "./zip.js";

const decode = (b: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(b);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const isIntArray = (v: unknown): v is number[] => Array.isArray(v) && v.every(isInt);
const isStr = (v: unknown): v is string => typeof v === "string";
const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;

export interface ParsedPicture {
  entry: ManifestPicture;
  /** The page used to validate progress: the local built-in, or the one rebuilt from the archive's own assets. */
  page: ColoringPage | null;
  /** Why this picture cannot be used on this device, if so. */
  problem: string | null;
  record: UserPictureRecord | null;
}

export interface Backup {
  manifest: Manifest;
  /** SHA-256 of manifest.json: identifies this exact backup, and seeds deterministic copy ids. */
  checksum: string;
  projects: ProjectFile[];
  pictures: Map<string, ParsedPicture>;
}

function json(files: Map<string, Uint8Array>, path: string): unknown {
  const data = files.get(path);
  if (!data) throw new BackupError("missing-file", `The backup is missing ${path}.`);
  try {
    return JSON.parse(decode(data));
  } catch {
    throw new BackupError("corrupt", `${path} is not readable.`);
  }
}

function parseManifest(raw: unknown): Manifest {
  if (!isObj(raw) || raw.format !== FORMAT) throw new BackupError("not-a-backup", "This is a ZIP file, but not a Color Anything backup.");
  if (!isInt(raw.formatVersion) || raw.formatVersion < 1) throw new BackupError("invalid", "The backup's format version is not valid.");
  const minReader = isInt(raw.minReaderVersion) ? raw.minReaderVersion : raw.formatVersion;
  if (raw.formatVersion > MAX_READABLE_VERSION || minReader > MAX_READABLE_VERSION) {
    throw new BackupError("unsupported-version", `This backup was made by a newer version of Color Anything (backup format ${raw.formatVersion}; this version understands up to ${MAX_READABLE_VERSION}). Update the app and try again. Nothing was changed.`);
  }
  const bad = (what: string) => new BackupError("invalid", `The backup's manifest is damaged (${what}).`);
  if (raw.kind !== "project" && raw.kind !== "library") throw bad("kind");
  if (!isStr(raw.createdAt)) throw bad("createdAt");
  if (!Array.isArray(raw.files) || !raw.files.every((f) => isObj(f) && isStr(f.path) && isInt(f.size) && isStr(f.sha256))) throw bad("file list");
  if (!Array.isArray(raw.projects) || !raw.projects.every((p) => isObj(p) && isStr(p.id) && isStr(p.pictureId) && isStr(p.path))) throw bad("project list");
  if (!Array.isArray(raw.pictures) || !raw.pictures.every((p) => isObj(p) && isStr(p.id) && (p.kind === "builtin" || p.kind === "user") && isInt(p.version) && isStr(p.definition) && (p.kind === "builtin" || isStr(p.path)))) throw bad("picture list");
  for (const id of [...raw.projects.map((p) => (p as { id: string }).id), ...raw.pictures.map((p) => (p as { id: string }).id)]) if (!ID_PATTERN.test(id)) throw new BackupError("invalid", `The backup contains an identifier that is not allowed: ${id.slice(0, 40)}`);
  return raw as unknown as Manifest;
}

/**
 * Opens and fully validates a backup in memory. Nothing on the device is read or changed. Throws BackupError with a plain
 * explanation for anything wrong with the file itself (not a backup, damaged, a checksum that does not match, missing
 * files, a newer format). Problems that depend on this device (a built-in picture that differs) are reported per project by
 * planRestore instead, so the rest of the backup can still be restored.
 */
export async function readBackup(bytes: Uint8Array, catalog: PictureCatalog): Promise<Backup> {
  let files: Map<string, Uint8Array>;
  try {
    files = await readZip(bytes);
  } catch (e) {
    if (e instanceof ZipError) {
      // A real ZIP that ends too soon is almost always an interrupted download or copy: say so, rather than "not a ZIP".
      if (bytes[0] === 0x50 && bytes[1] === 0x4b && /end-of-archive/.test(e.message)) throw new BackupError("corrupt", "This backup file looks incomplete: it ends too soon. It may be an interrupted download or copy. Try copying it again.");
      throw new BackupError(/not a ZIP|too small/.test(e.message) ? "not-a-backup" : "corrupt", `This file can't be opened as a backup: ${e.message}.`);
    }
    throw e;
  }
  const manifestBytes = files.get("manifest.json");
  if (!manifestBytes) throw new BackupError("not-a-backup", "This ZIP file has no manifest.json, so it is not a Color Anything backup.");
  if (manifestBytes.length > MAX_MANIFEST_BYTES) throw new BackupError("invalid", "The backup's manifest is unreasonably large.");
  const manifest = parseManifest(json(files, "manifest.json"));

  const listed = new Set<string>();
  for (const f of manifest.files) {
    if (listed.has(f.path) || f.path === "manifest.json") throw new BackupError("invalid", `The manifest lists ${f.path} more than once or lists itself.`);
    listed.add(f.path);
    const data = files.get(f.path);
    if (!data) throw new BackupError("missing-file", `The backup is incomplete: ${f.path} is missing.`);
    if (data.length !== f.size) throw new BackupError("checksum", `${f.path} has the wrong size (the file may be damaged or edited).`);
    if (sha256(data) !== f.sha256) throw new BackupError("checksum", `${f.path} does not match its checksum (the file may be damaged or edited).`);
  }
  for (const path of files.keys()) if (path !== "manifest.json" && !listed.has(path)) throw new BackupError("invalid", `The backup contains a file the manifest does not list: ${path}.`);

  const seenProjects = new Set<string>();
  const projects: ProjectFile[] = [];
  for (const m of manifest.projects) {
    if (!listed.has(m.path)) throw new BackupError("missing-file", `The manifest points to ${m.path}, which is not in the backup.`);
    if (seenProjects.has(m.id)) throw new BackupError("invalid", `The backup lists the project ${m.id} twice.`);
    seenProjects.add(m.id);
    const p = json(files, m.path);
    if (!isObj(p) || p.schema !== PROJECT_SCHEMA || p.id !== m.id || p.pictureId !== m.pictureId || !isStr(p.createdAt) || !isStr(p.updatedAt) || typeof p.favorite !== "boolean" || !(p.completedAt === null || isStr(p.completedAt)) || !isObj(p.progress)) {
      throw new BackupError("invalid", `${m.path} is not a valid project record.`);
    }
    const pr = p.progress;
    if (!isIntArray(pr.filled) || !isIntArray(pr.undo) || !isIntArray(pr.redo) || !(pr.selectedColorId === null || isInt(pr.selectedColorId)) || !(pr.completedAt === null || isStr(pr.completedAt))) {
      throw new BackupError("invalid", `${m.path} has damaged progress.`);
    }
    if (!(p.view === null || (isObj(p.view) && Number.isFinite(p.view.zoom) && Number.isFinite(p.view.cx) && Number.isFinite(p.view.cy)))) throw new BackupError("invalid", `${m.path} has a damaged view.`);
    projects.push(p as unknown as ProjectFile);
  }

  const pictures = new Map<string, ParsedPicture>();
  for (const entry of manifest.pictures) {
    if (pictures.has(entry.id)) throw new BackupError("invalid", `The backup lists the picture ${entry.id} twice.`);
    if (entry.kind === "builtin") {
      const local = await catalog.resolve(entry.id);
      let problem: string | null = null;
      if (!local || local.kind !== "builtin") problem = "This picture isn't in this version of the app.";
      else if (local.version !== entry.version || pictureFingerprintFor(local.page) !== entry.definition) problem = "This picture was made from a different version of it than this app has, so its colors can't be matched.";
      pictures.set(entry.id, { entry, page: problem ? null : local!.page, problem, record: null });
      continue;
    }
    if (!listed.has((entry as { path: string }).path)) throw new BackupError("missing-file", `The manifest points to ${(entry as { path: string }).path}, which is not in the backup.`);
    const pf = json(files, (entry as { path: string }).path) as PictureFile;
    if (!isObj(pf) || pf.schema !== PICTURE_SCHEMA || pf.id !== entry.id || !isStr(pf.title) || !isStr(pf.subject) || !isStr(pf.createdAt) || !isObj(pf.assets) || !isStr(pf.assets.geometry) || !isStr(pf.assets.regionMap)) {
      throw new BackupError("invalid", `${(entry as { path: string }).path} is not a valid picture record.`);
    }
    const geometry = files.get(pf.assets.geometry);
    const regionMap = files.get(pf.assets.regionMap);
    if (!geometry || !regionMap) throw new BackupError("missing-file", `The picture "${pf.title}" is missing its geometry or region map.`);
    let source: UserPictureRecord["source"] = null;
    if (pf.assets.source) {
      const sd = files.get(pf.assets.source);
      if (!sd) throw new BackupError("missing-file", `The picture "${pf.title}" is missing its original photo.`);
      source = { type: pf.assets.sourceType ?? "application/octet-stream", data: toBase64(sd) };
    }
    let page: ColoringPage;
    try {
      page = toColoringPage(pf.conversion as ConversionDocument, geometry, { id: pf.id, title: pf.title });
    } catch (e) {
      throw new BackupError("invalid", `The picture "${pf.title}" cannot be rebuilt from the backup: ${e instanceof Error ? e.message : "damaged"}.`);
    }
    if (pictureFingerprintFor(page) !== entry.definition) throw new BackupError("checksum", `The picture "${pf.title}" does not match its recorded definition.`);
    const record: UserPictureRecord = { v: 1, id: pf.id, title: pf.title, subject: pf.subject, createdAt: pf.createdAt, document: pf.conversion as ConversionDocument, geometry: toBase64(geometry), regionMap: toBase64(regionMap), source, ...(validCrop(pf.crop) ? { crop: pf.crop } : {}) };
    pictures.set(entry.id, { entry, page, problem: null, record });
  }
  for (const p of projects) if (!pictures.has(p.pictureId)) throw new BackupError("invalid", `The project ${p.id} refers to a picture the backup does not contain (${p.pictureId}).`);
  return { manifest, checksum: sha256(manifestBytes), projects, pictures };
}

/** Does this progress make sense for this picture? Returns a plain reason if not. */
export function progressProblem(file: ProjectFile, page: ColoringPage): string | null {
  const n = page.regions.length;
  const { filled, undo, redo, selectedColorId } = file.progress;
  const inRange = (v: number) => v >= 1 && v <= n;
  if (!filled.every(inRange) || new Set(filled).size !== filled.length) return "Its colors refer to regions this picture doesn't have.";
  const f = new Set(filled);
  if (!undo.every((v) => f.has(v)) || !redo.every((v) => inRange(v) && !f.has(v))) return "Its undo history doesn't match its colors.";
  if (selectedColorId !== null && !page.palette.some((c) => c.id === selectedColorId)) return "Its selected color isn't in this picture's palette.";
  if (file.progress.completedAt && filled.length !== n) return "It says it's finished but isn't fully colored.";
  return null;
}

export type ProjectChoice = "add" | "copy" | "skip" | "replace";

export interface PlannedProject {
  id: string;
  pictureId: string;
  title: string;
  status: ProjectStatus;
  done: number;
  total: number;
  favorite: boolean;
  updatedAt: string;
  /** Set when this project cannot be restored on this device (and why). */
  blocked: string | null;
  /** The project with this id already on the device, if any. */
  existing: null | { identical: boolean; done: number; updatedAt: string };
  /** Where a copy would go: derived from this backup and the project id, so retrying never makes a second copy. */
  copyId: string;
  copyExists: boolean;
  choices: ProjectChoice[];
  choice: ProjectChoice;
}

export interface PlannedPicture {
  id: string;
  title: string;
  /** new = will be added; same = already on this device; different = a different picture has this id here, so it is added separately. */
  state: "new" | "same" | "different";
}

export interface RestorePlan {
  backup: Backup;
  projects: PlannedProject[];
  userPictures: PlannedPicture[];
}

export interface RestoreDeps {
  repo: ProjectRepository;
  store: BatchStore;
  catalog: PictureCatalog;
}

const derivedId = (backup: Backup, id: string) => `r_${sha256(new TextEncoder().encode(`${backup.checksum}:${id}`)).slice(0, 16)}`;

async function localState(deps: RestoreDeps, id: string): Promise<{ meta: ProjectMeta; progress: SavedProgress | undefined } | null> {
  const meta = await deps.repo.get(id);
  if (!meta) return null;
  return { meta, progress: await deps.store.get<SavedProgress>(`progress:${id}`).catch(() => undefined) };
}

const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

function identical(file: ProjectFile, local: { meta: ProjectMeta; progress: SavedProgress | undefined }): boolean {
  const lp = local.progress;
  return (
    local.meta.pictureId === file.pictureId &&
    local.meta.favorite === file.favorite &&
    local.meta.completedAt === file.completedAt &&
    !!lp &&
    same([...lp.filled].sort((a, b) => a - b), [...file.progress.filled].sort((a, b) => a - b)) &&
    same(lp.undo, file.progress.undo) &&
    same(lp.redo, file.progress.redo) &&
    lp.selectedColorId === file.progress.selectedColorId
  );
}

/** Compares a validated backup with what is on this device and proposes a safe default for every project. Changes nothing. */
export async function planRestore(backup: Backup, deps: RestoreDeps): Promise<RestorePlan> {
  await deps.repo.settle();
  const projects: PlannedProject[] = [];
  for (const file of backup.projects) {
    const pic = backup.pictures.get(file.pictureId)!;
    const title = pic.record?.title ?? (await deps.catalog.resolve(file.pictureId))?.title ?? file.pictureId;
    let blocked: string | null = pic.problem;
    if (!blocked && pic.page) blocked = progressProblem(file, pic.page);
    const local = await localState(deps, file.id);
    const existing = local ? { identical: identical(file, local), done: local.meta.done, updatedAt: local.meta.updatedAt } : null;
    const copyId = derivedId(backup, file.id);
    const copyExists = !!(await deps.repo.get(copyId));
    const total = pic.page?.regions.length ?? 0;
    const done = file.progress.filled.length;
    let choices: ProjectChoice[];
    let choice: ProjectChoice;
    if (blocked) (choices = ["skip"]), (choice = "skip");
    else if (!existing) (choices = ["add", "skip"]), (choice = "add");
    else if (existing.identical) (choices = ["skip", "copy", "replace"]), (choice = "skip");
    else (choices = ["copy", "skip", "replace"]), (choice = "copy");
    projects.push({ id: file.id, pictureId: file.pictureId, title, status: statusOf({ done, completedAt: file.completedAt }), done, total, favorite: file.favorite, updatedAt: file.updatedAt, blocked, existing, copyId, copyExists, choices, choice });
  }
  const userPictures: PlannedPicture[] = [];
  for (const [id, pic] of backup.pictures) {
    if (!pic.record) continue;
    const local = await deps.catalog.resolve(id);
    userPictures.push({ id, title: pic.record.title, state: !local ? "new" : pictureFingerprintFor(local.page) === pic.entry.definition ? "same" : "different" });
  }
  return { backup, projects, userPictures };
}

export interface RestoreChoice {
  choice: ProjectChoice;
  /** Required for "replace": the person has said, explicitly, that their current colors may be overwritten. */
  confirmReplace?: boolean;
}

export interface RestoreResult {
  added: string[];
  copied: Array<{ from: string; to: string }>;
  replaced: string[];
  skipped: string[];
  alreadyRestored: string[];
  picturesAdded: number;
}

/**
 * Applies a plan. Everything is checked first, then every write is made in ONE atomic batch: either all of it lands or none
 * of it does, so a failure or interruption can never leave half a project, a missing picture, or a damaged existing one.
 * Re-checks the device at the last moment (the preview may be minutes old) and refuses, changing nothing, if it moved.
 */
export async function commitRestore(plan: RestorePlan, choices: Record<string, RestoreChoice>, deps: RestoreDeps): Promise<RestoreResult> {
  await deps.repo.settle();
  const ops: BatchOp[] = [];
  const result: RestoreResult = { added: [], copied: [], replaced: [], skipped: [], alreadyRestored: [], picturesAdded: 0 };
  const picturesWritten = new Map<string, string>(); // backup picture id -> id on this device

  const pictureTarget = async (pictureId: string): Promise<string> => {
    const done = picturesWritten.get(pictureId);
    if (done) return done;
    const pic = plan.backup.pictures.get(pictureId)!;
    if (!pic.record) return pictureId; // built-in: referenced, nothing to write
    const local = await deps.catalog.resolve(pictureId);
    let target = pictureId;
    if (local && pictureFingerprintFor(local.page) === pic.entry.definition) {
      picturesWritten.set(pictureId, pictureId);
      return pictureId; // already here, identical
    }
    if (local) {
      target = derivedId(plan.backup, pictureId); // a different picture has this id: add ours separately, never overwrite
      const again = await deps.catalog.resolve(target);
      if (again && pictureFingerprintFor(again.page) === pic.entry.definition) {
        picturesWritten.set(pictureId, target);
        return target;
      }
    }
    ops.push({ op: "set", key: userPictureKey(target), value: { ...pic.record, id: target } satisfies UserPictureRecord });
    result.picturesAdded++;
    picturesWritten.set(pictureId, target);
    return target;
  };

  const write = async (file: ProjectFile, id: string, pictureId: string) => {
    const target = await pictureTarget(pictureId);
    const pic = plan.backup.pictures.get(pictureId)!;
    const total = pic.page!.regions.length;
    const progress: SavedProgress = { v: 1, pageId: target, filled: [...file.progress.filled], selectedColorId: file.progress.selectedColorId, undo: [...file.progress.undo], redo: [...file.progress.redo], completedAt: file.progress.completedAt, updatedAt: file.updatedAt };
    const meta: ProjectMeta = { v: 1, id, pictureId: target, createdAt: file.createdAt, updatedAt: file.updatedAt, favorite: file.favorite, done: file.progress.filled.length, total, completedAt: file.completedAt };
    ops.push({ op: "set", key: `project:${id}`, value: meta }, { op: "set", key: `progress:${id}`, value: progress });
    ops.push(file.view ? { op: "set", key: `view:${id}`, value: file.view } : { op: "delete", key: `view:${id}` });
  };

  for (const p of plan.projects) {
    const chosen = choices[p.id] ?? { choice: p.choice };
    const file = plan.backup.projects.find((f) => f.id === p.id)!;
    if (!p.choices.includes(chosen.choice)) throw new BackupError("invalid", `"${p.title}" cannot be restored that way.`);
    if (chosen.choice === "skip") {
      result.skipped.push(p.id);
      continue;
    }
    if (chosen.choice === "replace" && chosen.confirmReplace !== true) throw new BackupError("needs-confirmation", `Replacing "${p.title}" needs your explicit confirmation. Nothing was changed.`);
    const now = await localState(deps, p.id);
    if (chosen.choice === "add") {
      if (now) throw new BackupError("changed", `"${p.title}" appeared on this device while you were deciding. Nothing was changed; please review again.`);
      await write(file, p.id, p.pictureId);
      result.added.push(p.id);
    } else if (chosen.choice === "copy") {
      if (await deps.repo.get(p.copyId)) {
        result.alreadyRestored.push(p.id); // a retry: the copy is already there, and may have been colored since: leave it be
        continue;
      }
      await write(file, p.copyId, p.pictureId);
      result.copied.push({ from: p.id, to: p.copyId });
    } else {
      if (!now) throw new BackupError("changed", `"${p.title}" is no longer on this device. Nothing was changed; please review again.`);
      await write(file, p.id, p.pictureId);
      result.replaced.push(p.id);
    }
  }
  if (ops.length) await deps.repo.commitBatch(ops);
  for (const id of picturesWritten.values()) deps.catalog.forget(id);
  return result;
}
