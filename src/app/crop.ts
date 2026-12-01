/**
 * Framing a photo: a preset shape, then pan and zoom inside it. Pure geometry (no DOM), so the rules are testable.
 * Positions are in the original photo's pixels; `cx, cy` is the middle of the frame and `zoom` 1 shows as much of the
 * photo as the preset shape allows.
 */
export type CropPreset = "whole" | "square" | "landscape" | "portrait" | "wide";

export const PRESETS: readonly { id: CropPreset; label: string }[] = [
  { id: "whole", label: "Whole photo" },
  { id: "square", label: "Square" },
  { id: "landscape", label: "Landscape" },
  { id: "portrait", label: "Portrait" },
  { id: "wide", label: "Wide" },
];

/** Width ÷ height of each preset (the whole photo keeps its own shape). */
export function aspectOf(preset: CropPreset, imageWidth: number, imageHeight: number): number {
  switch (preset) {
    case "square":
      return 1;
    case "landscape":
      return 4 / 3;
    case "portrait":
      return 3 / 4;
    case "wide":
      return 16 / 9;
    default:
      return imageWidth / imageHeight;
  }
}

export const MAX_ZOOM = 6;

export interface CropView {
  zoom: number;
  cx: number;
  cy: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The largest rectangle of this shape that fits inside the photo. */
function fitted(imageWidth: number, imageHeight: number, aspect: number): { width: number; height: number } {
  return imageWidth / imageHeight > aspect ? { width: imageHeight * aspect, height: imageHeight } : { width: imageWidth, height: imageWidth / aspect };
}

/** Keeps the zoom in range and the frame inside the photo. */
export function clampView(imageWidth: number, imageHeight: number, aspect: number, view: CropView): CropView {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, Number.isFinite(view.zoom) ? view.zoom : 1));
  const f = fitted(imageWidth, imageHeight, aspect);
  const w = f.width / zoom;
  const h = f.height / zoom;
  const cx = Math.min(imageWidth - w / 2, Math.max(w / 2, Number.isFinite(view.cx) ? view.cx : imageWidth / 2));
  const cy = Math.min(imageHeight - h / 2, Math.max(h / 2, Number.isFinite(view.cy) ? view.cy : imageHeight / 2));
  return { zoom, cx, cy };
}

export const centeredView = (imageWidth: number, imageHeight: number): CropView => ({ zoom: 1, cx: imageWidth / 2, cy: imageHeight / 2 });

/** The photo pixels shown in the frame, as whole pixels inside the photo. */
export function cropRect(imageWidth: number, imageHeight: number, aspect: number, view: CropView): Rect {
  const v = clampView(imageWidth, imageHeight, aspect, view);
  const f = fitted(imageWidth, imageHeight, aspect);
  const w = f.width / v.zoom;
  const h = f.height / v.zoom;
  const x = Math.max(0, Math.min(imageWidth - 1, Math.round(v.cx - w / 2)));
  const y = Math.max(0, Math.min(imageHeight - 1, Math.round(v.cy - h / 2)));
  return { x, y, width: Math.max(1, Math.min(imageWidth - x, Math.round(w))), height: Math.max(1, Math.min(imageHeight - y, Math.round(h))) };
}

/** Dragging the picture by (dx, dy) screen pixels moves what is shown the opposite way. `frameWidth` is the frame's on-screen width. */
export function panBy(imageWidth: number, imageHeight: number, aspect: number, view: CropView, dx: number, dy: number, frameWidth: number): CropView {
  const v = clampView(imageWidth, imageHeight, aspect, view);
  const f = fitted(imageWidth, imageHeight, aspect);
  const perPixel = f.width / v.zoom / frameWidth;
  return clampView(imageWidth, imageHeight, aspect, { zoom: v.zoom, cx: v.cx - dx * perPixel, cy: v.cy - dy * perPixel });
}

/** Zooms by a factor, keeping the point under the finger (`fx, fy` as 0..1 across the frame) where it is. */
export function zoomBy(imageWidth: number, imageHeight: number, aspect: number, view: CropView, factor: number, fx = 0.5, fy = 0.5): CropView {
  const v = clampView(imageWidth, imageHeight, aspect, view);
  const f = fitted(imageWidth, imageHeight, aspect);
  const zoom = Math.min(MAX_ZOOM, Math.max(1, v.zoom * factor));
  const oldW = f.width / v.zoom;
  const oldH = f.height / v.zoom;
  const newW = f.width / zoom;
  const newH = f.height / zoom;
  const px = v.cx - oldW / 2 + fx * oldW;
  const py = v.cy - oldH / 2 + fy * oldH;
  return clampView(imageWidth, imageHeight, aspect, { zoom, cx: px - fx * newW + newW / 2, cy: py - fy * newH + newH / 2 });
}

/** Switching shape keeps the middle of what you framed and the zoom, as far as the new shape allows. */
export function changePreset(imageWidth: number, imageHeight: number, aspect: number, view: CropView): CropView {
  return clampView(imageWidth, imageHeight, aspect, view);
}

/** Size of the picture to give the engine: the crop scaled so its long side is at most `maxSide` (the engine works smaller still). */
export function workingSize(rect: Rect, maxSide = 1280): { width: number; height: number } {
  const k = Math.min(1, maxSide / Math.max(rect.width, rect.height));
  return { width: Math.max(1, Math.round(rect.width * k)), height: Math.max(1, Math.round(rect.height * k)) };
}
