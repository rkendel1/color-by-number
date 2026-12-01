import type { Rect } from "./types.js";

/** Maps image coordinates to screen (CSS pixel) coordinates: screen = image * scale + translate. */
export interface Viewport {
  scale: number;
  tx: number;
  ty: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Breathing room around the page at "fit", in CSS pixels. */
export const FIT_PADDING = 16;
/** Maximum zoom, as a multiple of the fit scale (the spec asks for at least 8x, 12x where feasible). */
export const MAX_ZOOM = 12;
/** Zoom preset used by double-tap, as a multiple of the fit scale. */
export const PRESET_ZOOM = 3.5;

export function fitScale(view: Size, content: Size, pad = FIT_PADDING): number {
  const s = Math.min((view.width - pad * 2) / content.width, (view.height - pad * 2) / content.height);
  return Math.max(s, 0.01);
}

export function zoomLimits(view: Size, content: Size, pad = FIT_PADDING): { min: number; max: number } {
  const min = fitScale(view, content, pad);
  return { min, max: min * MAX_ZOOM };
}

function clampAxis(t: number, viewLen: number, contentLen: number, pad: number): number {
  if (contentLen + pad * 2 <= viewLen) return (viewLen - contentLen) / 2;
  return Math.min(pad, Math.max(viewLen - contentLen - pad, t));
}

/** Keeps the zoom within limits and the page from being dragged away; a page smaller than the view stays centred. */
export function clampViewport(vp: Viewport, view: Size, content: Size, pad = FIT_PADDING): Viewport {
  const { min, max } = zoomLimits(view, content, pad);
  const scale = Math.min(max, Math.max(min, vp.scale));
  return {
    scale,
    tx: clampAxis(vp.tx, view.width, content.width * scale, pad),
    ty: clampAxis(vp.ty, view.height, content.height * scale, pad),
  };
}

export function fitViewport(view: Size, content: Size, pad = FIT_PADDING): Viewport {
  return clampViewport({ scale: fitScale(view, content, pad), tx: 0, ty: 0 }, view, content, pad);
}

export function screenToImage(vp: Viewport, sx: number, sy: number): { x: number; y: number } {
  return { x: (sx - vp.tx) / vp.scale, y: (sy - vp.ty) / vp.scale };
}

export function imageToScreen(vp: Viewport, ix: number, iy: number): { x: number; y: number } {
  return { x: ix * vp.scale + vp.tx, y: iy * vp.scale + vp.ty };
}

export function pan(vp: Viewport, dx: number, dy: number, view: Size, content: Size): Viewport {
  return clampViewport({ ...vp, tx: vp.tx + dx, ty: vp.ty + dy }, view, content);
}

/** Zoom by `factor`, keeping the image point under (sx, sy) where it is. */
export function zoomAt(vp: Viewport, sx: number, sy: number, factor: number, view: Size, content: Size): Viewport {
  const scale = vp.scale * factor;
  const anchor = screenToImage(vp, sx, sy);
  const next = clampViewport({ scale, tx: 0, ty: 0 }, view, content);
  // clamp scale first so the anchor maths uses the real new scale
  return clampViewport({ scale: next.scale, tx: sx - anchor.x * next.scale, ty: sy - anchor.y * next.scale }, view, content);
}

export interface PinchState {
  cx: number;
  cy: number;
  dist: number;
}

/** Two-finger gesture: scale by the change in finger distance and follow the midpoint, so pinch and pan work together. */
export function applyPinch(vp: Viewport, prev: PinchState, next: PinchState, view: Size, content: Size): Viewport {
  const ratio = next.dist / Math.max(prev.dist, 1);
  const anchor = screenToImage(vp, prev.cx, prev.cy);
  const { min, max } = zoomLimits(view, content);
  const scale = Math.min(max, Math.max(min, vp.scale * ratio));
  return clampViewport({ scale, tx: next.cx - anchor.x * scale, ty: next.cy - anchor.y * scale }, view, content);
}

/** Double-tap: zoom in around the tap, or back to fit when already zoomed in. */
export function zoomPreset(vp: Viewport, sx: number, sy: number, view: Size, content: Size): Viewport {
  const { min } = zoomLimits(view, content);
  if (vp.scale > min * 1.5) return fitViewport(view, content);
  return zoomAt(vp, sx, sy, (min * PRESET_ZOOM) / vp.scale, view, content);
}

/** Centre `rect` (image units) on screen, zoomed so it takes about `fraction` of the shorter screen side (never below fit). */
export function focusOn(rect: Rect, view: Size, content: Size, fraction = 0.3): Viewport {
  const { min, max } = zoomLimits(view, content);
  const target = Math.min(view.width, view.height) * fraction;
  const scale = Math.min(max, Math.max(min, target / Math.max(rect.width, rect.height, 1)));
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  return clampViewport({ scale, tx: view.width / 2 - cx * scale, ty: view.height / 2 - cy * scale }, view, content);
}
