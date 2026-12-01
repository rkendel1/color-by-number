/**
 * The Color Anything backup format: a durable, documented, external contract (see docs/backup-format.md). It is a ZIP
 * archive of a manifest, small JSON records and raw binary assets. It is deliberately NOT the IndexedDB layout: the app can
 * change how it stores things without breaking old backups.
 */
export const FORMAT = "color-anything.backup";
/** The version this build writes. */
export const FORMAT_VERSION = 1;
/** The newest format version this build can read. Older readers must refuse anything newer than they know. */
export const MAX_READABLE_VERSION = 1;
export const PROJECT_SCHEMA = "color-anything.project/1";
export const PICTURE_SCHEMA = "color-anything.picture/1";
export const APP_NAME = "Color Anything";
/** Version of the app's logical data model (projects, progress, pictures) that produced the backup. */
export const DATA_VERSION = 1;

export const ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;

export interface ManifestFile {
  path: string;
  size: number;
  sha256: string;
}

export type ManifestPicture =
  | { id: string; kind: "builtin"; version: number; definition: string }
  | { id: string; kind: "user"; version: number; definition: string; path: string };

export interface ManifestProject {
  id: string;
  pictureId: string;
  path: string;
}

export interface Manifest {
  format: typeof FORMAT;
  formatVersion: number;
  /** The oldest reader that can understand this archive. A reader older than this must refuse it. */
  minReaderVersion: number;
  kind: "project" | "library";
  createdAt: string;
  app: { name: string; dataVersion: number };
  counts: { projects: number; pictures: number };
  pictures: ManifestPicture[];
  projects: ManifestProject[];
  /** Every file in the archive except manifest.json itself, with size and SHA-256. */
  files: ManifestFile[];
}

export interface ProjectFile {
  schema: typeof PROJECT_SCHEMA;
  id: string;
  pictureId: string;
  createdAt: string;
  updatedAt: string;
  favorite: boolean;
  completedAt: string | null;
  progress: { filled: number[]; selectedColorId: number | null; undo: number[]; redo: number[]; completedAt: string | null };
  view: { zoom: number; cx: number; cy: number } | null;
}

export interface PictureFile {
  schema: typeof PICTURE_SCHEMA;
  id: string;
  title: string;
  subject: string;
  createdAt: string;
  /** The conversion document exactly as the engine produced it (docs/conversion). */
  conversion: unknown;
  assets: { geometry: string; regionMap: string; source: string | null; sourceType: string | null };
  /** How the original photo was cropped (optional: older backups have none). */
  crop?: unknown;
}

export class BackupError extends Error {
  readonly code: "not-a-backup" | "corrupt" | "checksum" | "missing-file" | "unsupported-version" | "invalid" | "changed" | "needs-confirmation" | "unavailable";
  constructor(code: BackupError["code"], message: string) {
    super(message);
    this.name = "BackupError";
    this.code = code;
  }
}

export const projectPath = (id: string) => `projects/${id}/project.json`;
export const picturePath = (id: string) => `pictures/${id}/picture.json`;
export const pictureAssetPath = (id: string, name: string) => `pictures/${id}/${name}`;
