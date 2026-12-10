/**
 * Black and white ("black and grey"): the same picture and numbers, with every color replaced by a shade of grey.
 * Presentation only: progress is stored as region ids, so switching never changes anyone's work.
 */
import type { PaletteColor } from "../engine/types.js";

export const MONO_PAPER = "#ffffff";
export const MONO_INK = "#141414";

const DARKEST = 0.1;
const LIGHTEST = 0.92;
/** How much the shades are spread evenly (so two colors of similar brightness stay apart) rather than copied from the color. */
const SPREAD = 0.6;

const brightness = (hex: string): number => {
  const n = parseInt(hex.slice(1), 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
};

const cache = new WeakMap<readonly PaletteColor[], PaletteColor[]>();

/** The palette in greys, in the same order with the same ids. A darker color always stays a darker grey. */
export function monoPalette(palette: readonly PaletteColor[]): PaletteColor[] {
  let out = cache.get(palette);
  if (out) return out;
  const ranked = [...palette].sort((a, b) => brightness(a.hex) - brightness(b.hex) || a.id - b.id);
  const shades = new Map(
    ranked.map((c, i) => {
      const even = ranked.length > 1 ? DARKEST + (LIGHTEST - DARKEST) * (i / (ranked.length - 1)) : brightness(c.hex);
      return [c.id, brightness(c.hex) * (1 - SPREAD) + even * SPREAD] as const;
    }),
  );
  out = palette.map((c) => {
    const v = shades.get(c.id)!;
    const byte = Math.round(v * 255).toString(16).padStart(2, "0");
    return { ...c, hex: `#${byte}${byte}${byte}`, name: `${Math.round((1 - v) * 100)}% black` };
  });
  cache.set(palette, out);
  return out;
}
