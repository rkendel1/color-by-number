/**
 * What goes to Procreate: a layered PSD (line art on top, one layer per shade, white paper underneath, so each shade can be
 * shown or hidden in Procreate's Layers panel) and a matching palette (.swatches). Pure: no canvas and no DOM.
 */
import { writeZip } from "../backup/zip.js";
import type { ColoringPage, PaletteColor } from "../engine/types.js";
import { shades } from "../ui/mono";
import { writePsd, type PsdLayer } from "./psd";
import { lineMask, rasterizeRegions } from "./raster";

export const PSD_TYPE = "image/vnd.adobe.photoshop";
const LINE_GREY = 20;

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};

/** Every row of a pixel plane as [length, value, …]: the pixels are looked at once, however many layers there are. */
function rowRuns(width: number, height: number, plane: ArrayLike<number>): number[][] {
  const rows: number[][] = [];
  for (let y = 0; y < height; y++) {
    const out: number[] = [];
    const base = y * width;
    let value = plane[base]!;
    let from = 0;
    for (let x = 1; x < width; x++) {
      const v = plane[base + x]!;
      if (v !== value) {
        out.push(x - from, value);
        value = v;
        from = x;
      }
    }
    out.push(width - from, value);
    rows.push(out);
  }
  return rows;
}

/** Runs with each value replaced, joining neighbours that become equal. */
function mapRuns(runs: number[], to: (value: number) => number): number[] {
  const out: number[] = [];
  for (let i = 0; i < runs.length; i += 2) {
    const v = to(runs[i + 1]!);
    if (out.length && out[out.length - 1] === v) out[out.length - 2]! += runs[i]!;
    else out.push(runs[i]!, v);
  }
  return out;
}

/** `top` painted over `base` where `top` holds a coverage 0..255: both are runs over the same width. */
function overlay(base: number[], top: number[], ink: number): number[] {
  const out: number[] = [];
  let i = 0;
  let j = 0;
  let a = base[0]!;
  let b = top[0]!;
  while (i < base.length && j < top.length) {
    const n = Math.min(a, b);
    const cover = top[j + 1]!;
    out.push(n, cover ? Math.round(base[i + 1]! + ((ink - base[i + 1]!) * cover) / 255) : base[i + 1]!);
    if ((a -= n) === 0) a = base[(i += 2)]!;
    if ((b -= n) === 0) b = top[(j += 2)]!;
  }
  return out;
}

export const layerName = (shade: { number: number; name: string }): string => `${shade.number} - ${shade.name}`;

export function buildProcreatePsd(page: ColoringPage, mono: boolean, width = 2400): Uint8Array {
  const raster = rasterizeRegions(page, width);
  const { height, ids } = raster;
  const regions = rowRuns(width, height, ids);
  const lines = rowRuns(width, height, lineMask(page, raster, width / 600));
  const key = shades(page.palette, mono);
  // pixel → palette id
  const colorOfRegion = new Uint16Array(page.regions.length + 1);
  for (const r of page.regions) colorOfRegion[r.id] = r.paletteId;

  const value = (shade: (typeof key)[number]): PsdLayer => ({
    name: layerName(shade),
    color: rgb(shade.hex),
    alphaRuns: (y) => mapRuns(regions[y]!, (region) => (colorOfRegion[region] === shade.id ? 255 : 0)),
  });
  const layers: PsdLayer[] = [
    { name: "Paper", color: [255, 255, 255], alphaRuns: () => [width, 255] },
    ...[...key].reverse().map(value), // so that 1 sits at the top of the list in Procreate
    { name: "Line art", color: [LINE_GREY, LINE_GREY, LINE_GREY], alphaRuns: (y) => lines[y]! },
  ];

  const table = ([0, 1, 2] as const).map((channel) => {
    const byColor = new Uint8Array(Math.max(...key.map((s) => s.id)) + 1).fill(255);
    for (const s of key) byColor[s.id] = rgb(s.hex)[channel];
    return byColor;
  });
  return writePsd({
    width,
    height,
    layers,
    compositeRuns: (channel, y) => overlay(mapRuns(regions[y]!, (region) => table[channel]![colorOfRegion[region]!]!), lines[y]!, LINE_GREY),
  });
}

function hsb(hex: string): { hue: number; saturation: number; brightness: number } {
  const [r, g, b] = rgb(hex).map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { hue: h / 6, saturation: max === 0 ? 0 : d / max, brightness: max };
}

/** A Procreate palette file: the shades in number order. Procreate keeps at most 30. */
export function buildSwatches(name: string, palette: readonly PaletteColor[], mono: boolean): Uint8Array {
  const swatches = shades(palette, mono)
    .slice(0, 30)
    .map((s) => ({ ...hsb(s.hex), alpha: 1, colorSpace: 0 }));
  return writeZip([{ path: "Swatches.json", data: new TextEncoder().encode(JSON.stringify([{ name, swatches }])) }]);
}
