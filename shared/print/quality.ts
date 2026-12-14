/**
 * Will this picture print well at this size? Decided from real pixel counts, never from a preview.
 *
 * Two sources, kept distinct end to end:
 * - "photo": the person's original photo, exactly as they chose it. Its pixels are what they are: it is cropped to the
 *   print's shape and never upscaled. Quality follows its effective resolution at the print size.
 * - "artwork": their finished Color Anything picture. It is vector shapes (polygons with fills), so it is drawn
 *   directly at the print's pixel size: edges stay sharp at any size. That is not upscaling a raster; the detail of the
 *   shapes themselves was fixed when the photo was converted, which is a property of the artwork, not a defect.
 *
 * Thresholds, in effective pixels per inch at the printed size: Prodigi recommends 300 dpi as ideal
 * (https://www.prodigi.com/faq/images/). Below 150 a photo looks soft at arm's length; below 100 it is visibly
 * pixelated, so we refuse it rather than sell it.
 */
export type SourceKind = "photo" | "artwork";

export type QualityLevel = "great" | "good" | "low" | "too-low";

export interface Size {
  width: number;
  height: number;
}

export interface Rect extends Size {
  x: number;
  y: number;
}

export interface PrintTarget {
  /** Recommended pixel size of the print area, in the product's own orientation. */
  area: Size;
  /** Physical size of the print area in inches, same orientation as `area`. */
  inches: Size;
  /**
   * Whether the print may be turned to suit the picture (wall art: a landscape picture makes a landscape print).
   * False for objects with a fixed way up: a phone case, a mug, a cushion. Default true.
   */
  turnable?: boolean;
}

/**
 * How the one picture goes on the product.
 * - "face": it fills the print area, which is one flat face (a print, a phone case, a mouse mat).
 * - "both-sides": the print area is two faces side by side (a mug's wrap, a double-sided cushion's front and back), and
 *   the picture fills each half. Both halves are the same picture, so it shows whichever way the product is turned,
 *   and nothing depends on which half the vendor treats as the front.
 */
export type Layout = "face" | "both-sides";

export const copiesFor = (layout: Layout): number => (layout === "both-sides" ? 2 : 1);

/** The part of the print area one copy of the picture fills, in pixels and inches. */
export function pictureTarget(area: Size, inches: Size, layout: Layout, turnable: boolean): PrintTarget {
  const n = copiesFor(layout);
  return { area: { width: Math.floor(area.width / n), height: area.height }, inches: { width: inches.width / n, height: inches.height }, turnable };
}

/**
 * The physical size of a vendor's print area, oriented like the area, from the product's stated size; or null when the
 * area does not have the shape this layout expects, so a vendor change is refused, never printed on a guess.
 *
 * - "face": the area must be the product's own shape (isPlainFace): a print, a phone case, a coaster.
 * - "both-sides": the area must be a strip at least 1.5 times as wide as tall, and the product's stated size must be
 *   either the whole strip (Prodigi's 11oz mug: a 22.9 × 9.5 cm wrap, 2670 × 1110 px) or one of its two halves
 *   (Prodigi's double-sided cushion: 14 × 14 in, 4650 × 2325 px for front and back side by side).
 */
export function areaInches(area: Size, product: Size, layout: Layout): Size | null {
  const along = (s: Size, like: Size): Size => ((s.width >= s.height) === (like.width >= like.height) ? s : { width: s.height, height: s.width });
  if (layout === "face") return isPlainFace(area, product) ? along(product, area) : null;
  if (area.width < area.height * 1.5) return null;
  if (isPlainFace(area, product)) return along(product, area);
  const half = { width: area.width / 2, height: area.height };
  if (!isPlainFace(half, product)) return null;
  const face = along(product, half);
  return { width: face.width * 2, height: face.height };
}

export interface Assessment {
  level: QualityLevel;
  /** Whether it may be ordered at all, and whether the person must first acknowledge a warning. */
  orderable: boolean;
  needsAcknowledgement: boolean;
  /** Effective pixels per inch on the printed piece (for a photo: its own pixels; for artwork: the render). */
  ppi: number;
  /** The print area turned to match the picture: portrait pictures print portrait. */
  landscape: boolean;
  /** The part of the source that is printed, in source pixels (centred crop to the print's shape). */
  crop: Rect;
  /** Share of the source cut away by that crop, 0..1. */
  cropLoss: number;
  /** Pixel size of the file to send: the crop itself for a photo (never enlarged), the print area for artwork. */
  output: Size;
  /** One sentence for the person. */
  message: string;
}

export const PPI_GREAT = 250;
export const PPI_GOOD = 150;
export const PPI_MIN = 100;

/** The centred rectangle of `source` with the aspect ratio of `shape`. */
export function centredCrop(source: Size, shape: Size): Rect {
  const target = shape.width / shape.height;
  const actual = source.width / source.height;
  if (actual > target) {
    const width = Math.max(1, Math.round(source.height * target));
    return { x: Math.floor((source.width - width) / 2), y: 0, width, height: source.height };
  }
  const height = Math.max(1, Math.round(source.width / target));
  return { x: 0, y: Math.floor((source.height - height) / 2), width: source.width, height };
}

/** Turns the print area to the picture's orientation (a square print area, or one that can't turn, stays as it is). */
export function orient(target: PrintTarget, source: Size): { area: Size; inches: Size; landscape: boolean } {
  if (target.turnable === false) return { area: target.area, inches: target.inches, landscape: target.area.width > target.area.height };
  const pictureLandscape = source.width > source.height;
  const areaLandscape = target.area.width > target.area.height;
  const square = target.area.width === target.area.height;
  if (square || pictureLandscape === areaLandscape) return { area: target.area, inches: target.inches, landscape: areaLandscape };
  return { area: { width: target.area.height, height: target.area.width }, inches: { width: target.inches.height, height: target.inches.width }, landscape: !areaLandscape };
}

export function assess(kind: SourceKind, source: Size, target: PrintTarget): Assessment {
  if (!(source.width > 0 && source.height > 0)) throw new Error("source has no size");
  if (!(target.area.width > 0 && target.area.height > 0 && target.inches.width > 0 && target.inches.height > 0)) throw new Error("print target has no size");
  const { area, inches, landscape } = orient(target, source);
  const crop = centredCrop(source, area);
  const cropLoss = 1 - (crop.width * crop.height) / (source.width * source.height);

  if (kind === "artwork") {
    const ppi = Math.round(Math.min(area.width / inches.width, area.height / inches.height));
    return {
      level: "great",
      orderable: true,
      needsAcknowledgement: false,
      ppi,
      landscape,
      crop,
      cropLoss,
      output: area,
      message: cropLoss > 0.02 ? `Drawn sharp at full print size. The edges are trimmed a little to fit this shape.` : `Drawn sharp at full print size.`,
    };
  }

  const ppi = Math.floor(Math.min(crop.width / inches.width, crop.height / inches.height));
  const output = { width: crop.width, height: crop.height };
  const trim = cropLoss > 0.02 ? " The edges are trimmed to fit this shape." : "";
  if (ppi >= PPI_GREAT) return { level: "great", orderable: true, needsAcknowledgement: false, ppi, landscape, crop, cropLoss, output, message: `Your photo has plenty of detail for this size.${trim}` };
  if (ppi >= PPI_GOOD) return { level: "good", orderable: true, needsAcknowledgement: false, ppi, landscape, crop, cropLoss, output, message: `Your photo will print well at this size.${trim}` };
  if (ppi >= PPI_MIN)
    return {
      level: "low",
      orderable: true,
      needsAcknowledgement: true,
      ppi,
      landscape,
      crop,
      cropLoss,
      output,
      message: `This photo is small for this size and may look soft up close. A smaller size will look sharper.${trim}`,
    };
  return {
    level: "too-low",
    orderable: false,
    needsAcknowledgement: false,
    ppi,
    landscape,
    crop,
    cropLoss,
    output,
    message: `This photo doesn't have enough detail to print well at this size. Choose a smaller size or another product.`,
  };
}

/**
 * Whether a print area is one flat face of the product, so the picture can be cropped to it. A fold, a spread or a wrap
 * has a different shape from the product (Prodigi's 7×5 greeting card: a 6118×2161 px area, the outside back and front
 * side by side, on a 7×5 in card). Those need a layout we have not verified, so they are refused, never cropped.
 */
export function isPlainFace(area: Size, inches: Size, tolerance = 0.03): boolean {
  const ratio = (s: Size) => Math.max(s.width, s.height) / Math.min(s.width, s.height);
  return Math.abs(ratio(area) / ratio(inches) - 1) <= tolerance;
}
