export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PaletteColor {
  id: number;
  hex: string;
  name: string;
  totalRegions: number;
}

/**
 * One enclosed, fillable area. `polygon` is geometry; regions later in a page's list are painted on top of earlier ones,
 * and a tap selects the topmost region under the finger, so a region may be only partly visible.
 */
export interface ColoringRegion {
  id: number;
  paletteId: number;
  area: number;
  /** A point inside the *visible* part of the region, where its number is drawn. */
  labelPosition: Point;
  /** Radius (image units) of the largest circle around labelPosition that stays inside the visible region. */
  clearance: number;
  polygon: Point[];
  bbox: Rect;
}

export interface ColoringPage {
  id: string;
  title: string;
  width: number;
  height: number;
  palette: PaletteColor[];
  regions: ColoringRegion[];
}
