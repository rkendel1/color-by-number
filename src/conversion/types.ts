/**
 * Public contract of the image-to-coloring engine. Plain data in, plain data out: nothing here knows about the UI,
 * storage, a server or a model.
 */

export type Complexity = "simple" | "standard" | "detailed";
export type RegionFormer = "watershed" | "slic";
export type ShadeChoice = 3 | 5 | 7 | "lines";

/** Raw pixels, 8-bit RGBA, row-major, as decoded from a photo. The engine never modifies it. */
export interface ImageSource {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
  /** EXIF orientation (1-8) of `data`. Defaults to 1. Browser decoders that already apply it should leave it unset. */
  orientation?: number;
}

export interface ConversionRequest {
  image: ImageSource;
  complexity: Complexity;
  options?: {
    /** Keep boundaries that follow strong edges in the picture (default true). */
    preserveEdges?: boolean;
    /** Smallest allowed region, in page units² (the page is 1000 units wide). Default depends on complexity. */
    minimumRegionArea?: number;
    /** Number of palette colors (3-32). Default depends on complexity. */
    paletteSize?: number;
    /**
     * Make a value study instead: this many greys (3, 5 or 7), 1 darkest, or "lines" for a drawing (ink and paper).
     * See values.ts. Ignores the color settings.
     */
    values?: ShadeChoice;
    /** How the picture is cut into regions: "watershed" (contour-following, default) or "slic" (the original superpixel engine). */
    regionFormer?: RegionFormer;
  };
}

export type Stage =
  | "normalize"
  | "resize"
  | "quantize"
  | "segment"
  | "adjacency"
  | "merge"
  | "cleanup"
  | "assign"
  | "boundaries"
  | "labels"
  | "validate";

export const STAGES: readonly Stage[] = ["normalize", "resize", "quantize", "segment", "adjacency", "merge", "cleanup", "assign", "boundaries", "labels", "validate"];

export interface StageEvent {
  stage: Stage;
  phase: "start" | "done";
  /** Present on "done". */
  ms?: number;
  /** Real counts for that stage (regions found, colors chosen, iteration reached, ...). Never an invented percentage. */
  detail?: Record<string, number | string>;
}

export interface ConvertOptions {
  signal?: AbortSignal;
  onStage?: (event: StageEvent) => void;
  /** Yield to the event loop between slices of work so a main-thread caller stays responsive. Default true. */
  yieldToEventLoop?: boolean;
  /**
   * Diagnostics only: receives the engine's intermediate state so quality can be analysed (region budgets per stage, edge
   * strength, ...). Read-only; it never changes the result.
   */
  trace?: (name: "resize" | "segment" | "merge" | "cleanup" | "assign", data: TraceData) => void;
  /**
   * EXPERIMENT: replace the engine's own region forming (superpixels + merging) with an external segmenter. It receives the
   * working copy and must return a region index per pixel; everything after it (cleanup, palette, boundaries, labels,
   * validation, the canvas contract) is unchanged, so segmenters can be compared on equal terms. Not used by the app.
   */
  segment?: (input: SegmentInput) => Promise<{ labels: Int32Array }> | { labels: Int32Array };
}

export interface SegmentInput {
  width: number;
  height: number;
  /** The working copy, 8-bit RGB. */
  rgb: Uint8Array;
  labRaw: Float32Array;
  labSmooth: Float32Array;
  gradient: Float32Array;
  /** How many regions the profile is aiming for (a hint). */
  targetRegions: number;
}

export interface TraceData {
  width: number;
  height: number;
  /** Region index per working pixel at this stage (absent for "resize"). */
  labels?: Int32Array;
  count?: number;
  /** "resize" only: unsmoothed and smoothed Lab (L,a,b interleaved) and the edge-strength image. */
  labRaw?: Float32Array;
  labSmooth?: Float32Array;
  gradient?: Float32Array;
  /** "assign" only: palette id (1-based) of each region. */
  regionPalette?: Int32Array;
}

export type ErrorCode = "invalid-image" | "too-large" | "too-small" | "cancelled" | "validation-failed" | "internal";

export interface ValidationIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
  regionId?: number;
}

export interface ValidationReport {
  ok: boolean;
  issues: ValidationIssue[];
  metrics: Record<string, number>;
}

/** Every failure names the stage it happened in and, where useful, a lower setting worth retrying. */
export class ConversionError extends Error {
  readonly code: ErrorCode;
  readonly stage: Stage;
  readonly retryWith?: Complexity;
  readonly report?: ValidationReport;

  constructor(code: ErrorCode, stage: Stage, message: string, extra: { retryWith?: Complexity; report?: ValidationReport; cause?: unknown } = {}) {
    super(`${stage}: ${message}`, extra.cause === undefined ? undefined : { cause: extra.cause });
    this.name = "ConversionError";
    this.code = code;
    this.stage = stage;
    this.retryWith = extra.retryWith;
    this.report = extra.report;
  }
}

export interface AssetRef {
  role: "geometry" | "regionMap";
  format: string;
  byteLength: number;
  /** FNV-based integrity checksum (detects corruption; not cryptographic). */
  checksum: string;
}

export const DOCUMENT_FORMAT = "color-anything.conversion";
export const DOCUMENT_VERSION = 1;
/** Each region former is a different algorithm with its own version: pinned outputs and stored documents name which made them. */
export const ALGORITHMS: Record<RegionFormer, { name: string; version: string }> = {
  slic: { name: "slic-ward", version: "1.0.0" },
  watershed: { name: "watershed-vtracer", version: "2.1.0" },
};
export const VALUE_ALGORITHM = { name: "value-study", version: "1.0.0" };

export interface DocumentRegion {
  id: number;
  paletteId: number;
  /** Visible area in page units². */
  area: number;
  labelPosition: { x: number; y: number };
  /** Radius (page units) of the largest circle around the label that stays inside the visible region. */
  clearance: number;
  bbox: { x: number; y: number; width: number; height: number };
}

export interface DocumentPaletteEntry {
  id: number;
  hex: string;
  name: string;
  totalRegions: number;
}

/**
 * The serializable result. Small enough to live in ordinary project metadata: geometry and the region raster are
 * separate binary assets, referenced here with a size and checksum.
 */
export interface ConversionDocument {
  format: typeof DOCUMENT_FORMAT;
  version: typeof DOCUMENT_VERSION;
  algorithm: { name: string; version: string };
  settings: {
    complexity: Complexity;
    paletteSize: number;
    minimumRegionArea: number;
    preserveEdges: boolean;
    targetRegions: number;
    superpixels: number;
    processingLongSide: number;
  };
  source: { width: number; height: number; orientationApplied: number; fingerprint: string };
  processing: { width: number; height: number };
  /** Coordinate system the canvas uses: x right, y down, 1000 units wide. */
  page: { width: number; height: number; scale: number };
  palette: DocumentPaletteEntry[];
  regions: DocumentRegion[];
  assets: { geometry: AssetRef; regionMap: AssetRef };
  stats: Record<string, number>;
  validation: ValidationReport;
}

export interface ConversionResult {
  document: ConversionDocument;
  assets: { geometry: Uint8Array; regionMap: Uint8Array };
  /** Wall-clock per stage. Kept out of the document because it differs run to run. */
  timings: Partial<Record<Stage, number>>;
}
