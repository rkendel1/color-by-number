/**
 * Looking at a picture one shade at a time: shade n by itself, or everything from 1 up to n (the way it is built up).
 * A way of viewing only: nothing about anyone's progress changes.
 */
import type { PaletteColor } from "../engine/types.js";
import { shades } from "./mono.js";

export interface LayerView {
  /** Which number: 1 up to the number of shades. */
  step: number;
  /** Show 1 through `step` together instead of `step` alone. */
  build: boolean;
  /** Draw the outlines of every shape too. */
  lines: boolean;
}

export const FIRST_VIEW: LayerView = { step: 1, build: false, lines: true };

export const clampStep = (step: number, count: number): number => Math.min(Math.max(1, Math.round(step)), count);

/** The palette ids whose shapes are filled in this view. */
export function shownColors(palette: readonly PaletteColor[], mono: boolean, view: LayerView): Set<number> {
  const step = clampStep(view.step, palette.length);
  return new Set(shades(palette, mono).filter((c) => (view.build ? c.number <= step : c.number === step)).map((c) => c.id));
}

/** "2 only" or "1 to 3", for the screen and for screen readers. */
export const describeView = (view: LayerView): string => (view.build && view.step > 1 ? `Showing 1 to ${view.step}` : `Showing ${view.step} only`);
