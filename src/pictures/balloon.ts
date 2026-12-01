import { buildPage } from "../engine/page.js";
import type { ColoringPage, Point } from "../engine/types.js";
import { circle, cloud, landscape, poly, rect, ribbon } from "../engine/fixtures/shapes.js";

const PALETTE = [
  { id: 1, hex: "#a9d6ea", name: "Sky" },
  { id: 2, hex: "#cfe8f0", name: "Low sky" },
  { id: 3, hex: "#f7d9d9", name: "Cloud" },
  { id: 4, hex: "#e2574c", name: "Poppy" },
  { id: 5, hex: "#f5c04a", name: "Honey" },
  { id: 6, hex: "#3e9c9a", name: "Lagoon" },
  { id: 7, hex: "#a9774a", name: "Wicker" },
  { id: 8, hex: "#7d5535", name: "Walnut" },
  { id: 9, hex: "#5b4a3f", name: "Rope" },
  { id: 10, hex: "#7fb069", name: "Meadow" },
  { id: 11, hex: "#4f8a58", name: "Far hills" },
  { id: 12, hex: "#f3e2c4", name: "Plaster" },
  { id: 13, hex: "#c4694a", name: "Tile" },
  { id: 14, hex: "#3f7d4e", name: "Tree" },
  { id: 15, hex: "#f9d56e", name: "Sun" },
];

/** A striped hot-air balloon over a patchwork village. */
export function buildBalloonPage(): ColoringPage {
  const shapes: Array<{ paletteId: number; polygon: Point[] }> = [];
  const add = (paletteId: number, polygon: Point[]) => shapes.push({ paletteId, polygon });

  add(1, rect(0, 0, 1000, 920));
  add(2, rect(0, 380, 1000, 540));
  add(15, circle(840, 160, 70, 40));
  add(3, cloud(220, 230, 120, 40));
  add(3, cloud(780, 430, 110, 34));
  add(3, cloud(120, 520, 90, 28));
  add(11, landscape(1000, (x) => 900 + 50 * Math.sin(x / 160 + 1), 1300));
  add(10, landscape(1000, (x) => 980 + 36 * Math.sin(x / 110 + 2), 1300));

  for (const [x, y] of [[180, 1060], [380, 1090], [640, 1070], [850, 1050]] as const) {
    add(12, rect(x - 55, y, 110, 80));
    add(13, poly([x - 68, y + 2], [x, y - 52], [x + 68, y + 2]));
    add(8, rect(x - 12, y + 34, 24, 46));
    add(2, rect(x + 22, y + 18, 22, 20));
  }
  for (const [x, y] of [[80, 1090], [290, 1120], [520, 1110], [750, 1130], [950, 1100]] as const) {
    add(8, rect(x - 7, y + 10, 14, 40));
    add(14, circle(x, y - 8, 36, 28));
  }

  // The balloon: eight vertical slices of a pear-shaped envelope
  const cx = 500;
  const cy = 460;
  const rx = 230;
  const ry = 270;
  const top = (u: number) => cy - ry * Math.sqrt(Math.max(0, 1 - u * u));
  const bottom = (u: number) => cy + ry * Math.sqrt(Math.max(0, 1 - u * u)) * (1 + 0.22 * (1 - Math.abs(u)));
  const colors = [4, 5, 6, 4, 5, 6, 4, 5];
  for (let k = 0; k < 8; k++) {
    const u0 = -1 + k * 0.25;
    const u1 = u0 + 0.25;
    const pts: Point[] = [];
    for (let i = 0; i <= 6; i++) {
      const u = u0 + ((u1 - u0) * i) / 6;
      pts.push({ x: cx + u * rx, y: top(u) });
    }
    for (let i = 6; i >= 0; i--) {
      const u = u0 + ((u1 - u0) * i) / 6;
      pts.push({ x: cx + u * rx, y: bottom(u) });
    }
    add(colors[k]!, pts);
  }
  add(9, ribbon([500, 190], [500, 160], [500, 130], 5, 6));
  add(5, poly([500, 130], [562, 148], [500, 166]));
  for (const [a, b] of [[[400, 735], [440, 880]], [[460, 782], [480, 880]], [[540, 782], [520, 880]], [[600, 735], [560, 880]]] as const) add(9, ribbon(a as [number, number], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b as [number, number], 6, 6));
  add(7, rect(430, 880, 140, 90));
  add(8, rect(430, 905, 140, 14));
  add(8, rect(430, 940, 140, 12));
  add(15, poly([490, 880], [500, 846], [510, 880]));
  for (const [x, y] of [[250, 340], [760, 600]] as const) add(9, poly([x - 28, y - 8], [x - 8, y + 6], [x, y - 2], [x + 8, y + 6], [x + 28, y - 8], [x + 10, y + 14], [x, y + 8], [x - 10, y + 14]));
  return buildPage({ id: "balloon-village", title: "Balloon over the village", width: 1000, height: 1300, palette: PALETTE, shapes });
}
