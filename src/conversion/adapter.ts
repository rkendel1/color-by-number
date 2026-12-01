import { polygonBBox } from "../engine/geometry.js";
import type { ColoringPage, ColoringRegion } from "../engine/types.js";
import { decodeGeometry } from "./assets.js";
import { checksum } from "./hash.js";
import { DOCUMENT_FORMAT, DOCUMENT_VERSION, type ConversionDocument } from "./types.js";

/** Builds the exact structure the Slice 1A canvas consumes. Region ids are 1..N in painting order. */
export function buildColoringPage(doc: Pick<ConversionDocument, "page" | "palette" | "regions">, polygons: Float64Array[], id: string, title: string): ColoringPage {
  const regions: ColoringRegion[] = doc.regions.map((r, i) => {
    const flat = polygons[i]!;
    const polygon = Array.from({ length: flat.length / 2 }, (_, k) => ({ x: flat[k * 2]!, y: flat[k * 2 + 1]! }));
    return { id: r.id, paletteId: r.paletteId, area: r.area, labelPosition: { ...r.labelPosition }, clearance: r.clearance, polygon, bbox: polygonBBox(polygon) };
  });
  return {
    id,
    title,
    width: doc.page.width,
    height: doc.page.height,
    palette: doc.palette.map((c) => ({ id: c.id, hex: c.hex, name: c.name, totalRegions: c.totalRegions })),
    regions,
  };
}

/**
 * The adapter between a stored conversion and the canvas. Checks the format version and the geometry asset's size and
 * checksum first, so a damaged or mismatched asset fails here with a clear message instead of drawing nonsense.
 */
export function toColoringPage(doc: ConversionDocument, geometry: Uint8Array, meta: { id: string; title: string }): ColoringPage {
  if (doc.format !== DOCUMENT_FORMAT || doc.version !== DOCUMENT_VERSION) throw new Error(`unsupported conversion document ${String(doc.format)} v${String(doc.version)}`);
  const ref = doc.assets.geometry;
  if (geometry.length !== ref.byteLength || checksum(geometry) !== ref.checksum) throw new Error("the geometry asset does not match its document (damaged or from another conversion)");
  const polygons = decodeGeometry(geometry);
  if (polygons.length !== doc.regions.length) throw new Error(`the document lists ${doc.regions.length} regions but the geometry has ${polygons.length}`);
  return buildColoringPage(doc, polygons, meta.id, meta.title);
}
