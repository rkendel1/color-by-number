import { ColoringSession, type SavedProgress } from "../engine/session";
import type { ColoringPage } from "../engine/types";
import { fitViewport } from "../engine/viewport";
import { drawPage } from "../ui/render";
import { isMono } from "./monoPreference";

const cache = new Map<string, string>();

/**
 * A small picture of a page with some regions colored, drawn by the same renderer as the canvas. Computed from the
 * geometry and the saved fills, so it is never stale and nothing extra has to be stored. `filled` = "all" gives the
 * finished artwork (what the picture picker shows); a number of ids gives a project's current state.
 */
export function thumbnailUrl(page: ColoringPage, filled: readonly number[] | "all", width = 280, mono = isMono()): string {
  const ids = filled === "all" ? page.regions.map((r) => r.id) : filled;
  const key = `${page.id}|${width}|${mono ? "bw" : "color"}|${filled === "all" ? "all" : ids.length + ":" + ids.reduce((s, v) => (s * 31 + v) % 1000003, 7)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const saved: SavedProgress = { v: 1, pageId: page.id, filled: [...ids], selectedColorId: null, undo: [], redo: [], completedAt: null, updatedAt: "" };
  const session = new ColoringSession(page, saved, { highlight: false });
  const height = Math.round((width * page.height) / page.width);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const size = { width, height };
  const complete = ids.length >= page.regions.length;
  drawPage(canvas.getContext("2d")!, {
    page,
    session,
    viewport: fitViewport(size, { width: page.width, height: page.height }, 0),
    size,
    dpr: 1,
    now: 1e9,
    fills: new Map(),
    pulses: new Map(),
    ripples: [],
    reveal: complete ? 0.6 : 0,
    mono,
  });
  const url = canvas.toDataURL("image/jpeg", 0.85);
  if (cache.size > 60) cache.clear();
  cache.set(key, url);
  return url;
}
