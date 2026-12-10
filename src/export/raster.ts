/**
 * Draws a page's shapes into plain arrays, with no canvas, so the same file export runs in a browser, on a phone and in a
 * test. Like the on-screen renderer, shapes are painted in order: a later one covers an earlier one.
 */
import type { ColoringPage } from "../engine/types.js";

export interface Raster {
  width: number;
  height: number;
  /** For each pixel, the id of the topmost region (0 = none). */
  ids: Uint16Array;
}

export function rasterizeRegions(page: ColoringPage, width: number): Raster {
  const scale = width / page.width;
  const height = Math.round(page.height * scale);
  const ids = new Uint16Array(width * height);
  for (const region of page.regions) {
    const pts = region.polygon;
    const top = Math.max(0, Math.floor(region.bbox.y * scale));
    const bottom = Math.min(height - 1, Math.ceil((region.bbox.y + region.bbox.height) * scale));
    const xs: number[] = [];
    for (let y = top; y <= bottom; y++) {
      const py = (y + 0.5) / scale; // sample at pixel centres
      xs.length = 0;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const a = pts[i]!;
        const b = pts[j]!;
        if (a.y > py !== b.y > py) xs.push((a.x + ((py - a.y) / (b.y - a.y)) * (b.x - a.x)) * scale);
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const from = Math.max(0, Math.ceil(xs[k]! - 0.5));
        const to = Math.min(width, Math.ceil(xs[k + 1]! - 0.5));
        if (to > from) ids.fill(region.id, y * width + from, y * width + to);
      }
    }
  }
  return { width, height, ids };
}

/**
 * Coverage (0..255) of the outlines, `lineWidth` pixels wide and anti-aliased. An outline is only drawn where no later
 * shape covers it, so lines hidden behind a shape stay hidden.
 */
export function lineMask(page: ColoringPage, raster: Raster, lineWidth: number): Uint8Array {
  const { width, height, ids } = raster;
  const scale = width / page.width;
  const mask = new Uint8Array(width * height);
  const half = lineWidth / 2;
  for (const region of page.regions) {
    const pts = region.polygon;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const ax = pts[j]!.x * scale;
      const ay = pts[j]!.y * scale;
      const dx = pts[i]!.x * scale - ax;
      const dy = pts[i]!.y * scale - ay;
      const len2 = dx * dx + dy * dy;
      const x0 = Math.max(0, Math.floor(Math.min(ax, ax + dx) - half - 1));
      const x1 = Math.min(width - 1, Math.ceil(Math.max(ax, ax + dx) + half + 1));
      const y0 = Math.max(0, Math.floor(Math.min(ay, ay + dy) - half - 1));
      const y1 = Math.min(height - 1, Math.ceil(Math.max(ay, ay + dy) + half + 1));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const at = y * width + x;
          if (ids[at]! > region.id) continue; // covered by a later shape
          const px = x + 0.5 - ax;
          const py = y + 0.5 - ay;
          const t = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
          const cover = half + 0.5 - Math.hypot(px - t * dx, py - t * dy);
          if (cover <= 0) continue;
          const value = cover >= 1 ? 255 : Math.round(cover * 255);
          if (value > mask[at]!) mask[at] = value;
        }
      }
    }
  }
  return mask;
}
