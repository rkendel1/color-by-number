import { computeLabel, polygonArea, polygonBBox, RegionIndex } from "./geometry.js";
import type { ColoringPage, ColoringRegion, PaletteColor, Point } from "./types.js";

export interface PageSpec {
  id: string;
  title: string;
  width: number;
  height: number;
  palette: Array<{ id: number; hex: string; name: string }>;
  /** Painted in order: later shapes sit on top of earlier ones. */
  shapes: Array<{ paletteId: number; polygon: Point[] }>;
}

/** Turns shapes into a page: assigns region ids, areas and label positions, and counts regions per palette color. */
export function buildPage(spec: PageSpec): ColoringPage {
  const known = new Set(spec.palette.map((p) => p.id));
  const draft = spec.shapes.map((shape, i) => {
    if (!known.has(shape.paletteId)) throw new Error(`Shape ${i + 1} uses unknown palette color ${shape.paletteId}.`);
    return { id: i + 1, paletteId: shape.paletteId, polygon: shape.polygon, bbox: polygonBBox(shape.polygon), area: polygonArea(shape.polygon) };
  });
  const index = new RegionIndex(draft);
  const regions: ColoringRegion[] = draft.map((r) => {
    const label = computeLabel(r, index);
    return { ...r, labelPosition: label.position, clearance: label.clearance };
  });
  const palette: PaletteColor[] = spec.palette.map((p) => ({ ...p, totalRegions: regions.filter((r) => r.paletteId === p.id).length }));
  return { id: spec.id, title: spec.title, width: spec.width, height: spec.height, palette, regions };
}
