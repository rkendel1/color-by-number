import { pictureFingerprintFor } from "./fingerprintFor.js";
import { canonicalJson, utf8 } from "./canonical.js";
import { fromBase64 } from "./base64.js";
import { APP_NAME, DATA_VERSION, FORMAT, FORMAT_VERSION, PICTURE_SCHEMA, PROJECT_SCHEMA, BackupError, picturePath, pictureAssetPath, projectPath, type Manifest, type ManifestFile, type ManifestPicture, type PictureFile, type ProjectFile } from "./format.js";
import { sha256 } from "./sha256.js";
import { writeZip, type ZipFile } from "./zip.js";
import type { SavedProgress } from "../engine/session.js";
import type { BatchStore } from "../engine/store.js";
import type { PictureCatalog } from "../pictures/catalog.js";
import type { ProjectRepository } from "../projects/repository.js";

export interface BackupContext {
  repo: ProjectRepository;
  store: BatchStore;
  catalog: PictureCatalog;
  now?: () => string;
}

export interface BuiltBackup {
  bytes: Uint8Array;
  filename: string;
  manifest: Manifest;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "picture";

/**
 * Builds a backup archive of the given projects (one project, or the whole library). Deterministic: the same data produces
 * the same bytes (apart from the manifest's createdAt). Everything user-created is included; built-in pictures are referenced.
 */
export async function buildBackup(ctx: BackupContext, projectIds: string[], kind: "project" | "library"): Promise<BuiltBackup> {
  const now = (ctx.now ?? (() => new Date().toISOString()))();
  await ctx.repo.settle(); // a save from the picture just closed must be in what we export
  const files: ZipFile[] = [];
  const projects: Manifest["projects"] = [];
  const pictureIds = new Set<string>();
  let firstTitle = "";

  for (const id of [...projectIds].sort()) {
    const meta = await ctx.repo.get(id);
    if (!meta) throw new BackupError("unavailable", `That picture is no longer on this device (${id}).`);
    const picture = await ctx.catalog.resolve(meta.pictureId);
    if (!picture) throw new BackupError("unavailable", `"${id}" uses a picture this app no longer has, so it cannot be backed up.`);
    firstTitle ||= picture.title;
    const saved = await ctx.store.get<SavedProgress>(`progress:${id}`);
    const view = await ctx.store.get<{ zoom: number; cx: number; cy: number }>(`view:${id}`).catch(() => undefined);
    const file: ProjectFile = {
      schema: PROJECT_SCHEMA,
      id,
      pictureId: meta.pictureId,
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
      favorite: meta.favorite,
      completedAt: meta.completedAt,
      progress: {
        filled: [...(saved?.filled ?? [])].sort((a, b) => a - b),
        selectedColorId: saved?.selectedColorId ?? null,
        undo: [...(saved?.undo ?? [])],
        redo: [...(saved?.redo ?? [])],
        completedAt: saved?.completedAt ?? meta.completedAt,
      },
      view: view && Number.isFinite(view.zoom) ? { zoom: view.zoom, cx: view.cx, cy: view.cy } : null,
    };
    files.push({ path: projectPath(id), data: utf8(canonicalJson(file)) });
    projects.push({ id, pictureId: meta.pictureId, path: projectPath(id) });
    pictureIds.add(meta.pictureId);
  }

  const pictures: ManifestPicture[] = [];
  for (const id of [...pictureIds].sort()) {
    const resolved = (await ctx.catalog.resolve(id))!;
    const definition = pictureFingerprintFor(resolved.page);
    if (resolved.kind === "builtin") {
      pictures.push({ id, kind: "builtin", version: resolved.version, definition });
      continue;
    }
    const rec = (await ctx.catalog.getUserRecord(id))!;
    const geometry = fromBase64(rec.geometry);
    const regionMap = fromBase64(rec.regionMap);
    const gPath = pictureAssetPath(id, "geometry.bin");
    const mPath = pictureAssetPath(id, "regionmap.bin");
    files.push({ path: gPath, data: geometry }, { path: mPath, data: regionMap });
    let sourcePath: string | null = null;
    if (rec.source) {
      sourcePath = pictureAssetPath(id, `source.${rec.source.type.includes("png") ? "png" : rec.source.type.includes("webp") ? "webp" : "jpg"}`);
      files.push({ path: sourcePath, data: fromBase64(rec.source.data) });
    }
    const pf: PictureFile = {
      schema: PICTURE_SCHEMA,
      id,
      title: rec.title,
      subject: rec.subject,
      createdAt: rec.createdAt,
      conversion: rec.document,
      assets: { geometry: gPath, regionMap: mPath, source: sourcePath, sourceType: rec.source?.type ?? null },
      ...(rec.crop ? { crop: rec.crop } : {}),
    };
    files.push({ path: picturePath(id), data: utf8(canonicalJson(pf)) });
    pictures.push({ id, kind: "user", version: 1, definition, path: picturePath(id) });
  }

  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  const inventory: ManifestFile[] = files.map((f) => ({ path: f.path, size: f.data.length, sha256: sha256(f.data) }));
  const manifest: Manifest = {
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    minReaderVersion: 1,
    kind,
    createdAt: now,
    app: { name: APP_NAME, dataVersion: DATA_VERSION },
    counts: { projects: projects.length, pictures: pictures.length },
    pictures,
    projects,
    files: inventory,
  };
  const bytes = writeZip([{ path: "manifest.json", data: utf8(canonicalJson(manifest)) }, ...files]);
  const day = now.slice(0, 10);
  const filename = kind === "library" ? `Color-Anything-backup-${day}.zip` : `Color-Anything-${slug(firstTitle)}-${day}.zip`;
  return { bytes, filename, manifest };
}
