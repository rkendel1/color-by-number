import type { Complexity } from "./types.js";

export interface Profile {
  paletteSize: number;
  /** Where merging stops (the middle of the spec's range, nudged up because cleanup removes a few more). */
  regionTarget: number;
  regionMin: number;
  regionMax: number;
  /** Longest side, in pixels, of the working copy the algorithm runs on. */
  processLongSide: number;
  /** Smallest region as a fraction of the page area. */
  minAreaFraction: number;
  denoisePasses: number;
  /**
   * Watershed region former: how many raw regions to ask VTracer for (the detail setting is searched to hit this, so a
   * busy photo and a plain one both land near the same page density), and its speckle filter in pixels. Cleanup and
   * joining same-colored neighbours then remove a third to a half of them.
   */
  watershedRegions: number;
  /** The watershed pages' own palette size, working size and expected region range (joining every same-colored neighbour makes far fewer, larger regions). */
  watershedPalette: number;
  watershedLongSide: number;
  watershedMin: number;
  watershedMax: number;
  watershedSpeckle: number;
}

/** Initial tuning targets from the spec (palette and region ranges), refined against the fixtures; see docs/conversion. */
export const PROFILES: Record<Complexity, Profile> = {
  simple: { paletteSize: 10, regionTarget: 230, regionMin: 100, regionMax: 350, processLongSide: 260, minAreaFraction: 0.0015, denoisePasses: 2, watershedRegions: 500, watershedPalette: 12, watershedLongSide: 260, watershedMin: 30, watershedMax: 250, watershedSpeckle: 4 },
  standard: { paletteSize: 18, regionTarget: 760, regionMin: 350, regionMax: 1200, processLongSide: 360, minAreaFraction: 0.0004, denoisePasses: 2, watershedRegions: 2000, watershedPalette: 24, watershedLongSide: 360, watershedMin: 120, watershedMax: 800, watershedSpeckle: 4 },
  detailed: { paletteSize: 26, regionTarget: 1900, regionMin: 1000, regionMax: 3000, processLongSide: 480, minAreaFraction: 0.00018, denoisePasses: 1, watershedRegions: 6000, watershedPalette: 32, watershedLongSide: 560, watershedMin: 200, watershedMax: 2000, watershedSpeckle: 4 },
};

/** Page width in canvas units. The canvas fits whatever size a page has; this fixes the unit scale. */
export const PAGE_WIDTH = 1000;
/** Refuse images beyond this many pixels (a 100-megapixel RGBA buffer alone is 400 MB). */
export const MAX_SOURCE_PIXELS = 100_000_000;
export const MIN_SOURCE_SIDE = 8;

/**
 * Algorithm constants. Exposed (and mutable) only so the tuning script can sweep them against the fixtures; the values
 * here are the shipped defaults, and any change to them is a change of algorithm and must bump its version in ALGORITHMS.
 */
export const TUNING = {
  /** Merging stops at regionTarget × this: some later steps (joining same-colored neighbours) only ever reduce the count. */
  mergeTargetFactor: 3,
  /** Same-colored neighbours may be joined while the result stays below this many times the average region area. */
  consolidateFactor: 1.5,
  /** Neighbours this close in color that share a palette color are one flat patch. */
  flatDeltaE: 0.6,
  /** Palette colors closer than this (Lab ΔE) are indistinguishable and are merged. */
  paletteSeparation: 5,
  /** Edge-preserving smoothing: differences smaller than this (Lab ΔE) are treated as noise. */
  denoiseRange: 14,
  /** How strongly merging prefers compact shapes over long thin ones (0 = ignore shape). */
  compactness: 2,
  /** Watershed pages: same-colored neighbours are joined unless the result would be thinner than this (4πA/P²); the rest get different numbers. */
  watershedJoinCompactness: 0.15,
  /** Joined same-colored regions must stay at least this compact (4πA/P², 4-connected perimeter). */
  minCompactness: 0.4,
  /** Boundary simplification tolerance, in working-copy pixels. */
  boundaryTolerance: 1.0,
  /** Color axes (a, b) count this many times as much as lightness when choosing and assigning palette colors. */
  chromaStretch: 1,
  /** 0 = palette by pixel count; 1 = every distinct color counts the same. In between, rarer colors count for more. */
  paletteBalance: 0.8,
  /** Watershed regions: thinner than this (half-width, working pixels) a region is absorbed. Contour-following cells include diagonal slivers the outline smoothing would collapse. */
  watershedMinRadius: 1.2,
  /** EXPERIMENT (0 = off, the shipped behaviour): cleanup protects small regions whose boundaries lie on strong picture edges. */
  cleanupProtect: 0,
  /** With cleanupProtect on: the smallest fraction of the minimum area/thickness a fully protected region must still reach. */
  cleanupMinProtect: 0.3,
};
