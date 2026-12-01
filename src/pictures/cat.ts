import { buildPage } from "../engine/page.js";
import type { ColoringPage, Point } from "../engine/types.js";
import { circle, ellipse, poly, rect, ribbon } from "../engine/fixtures/shapes.js";

const PALETTE = [
  { id: 1, hex: "#e9dccb", name: "Wall" },
  { id: 2, hex: "#dccab3", name: "Wall stripe" },
  { id: 3, hex: "#b98e6a", name: "Floorboards" },
  { id: 4, hex: "#6f9ea8", name: "Cushion" },
  { id: 5, hex: "#4f7f89", name: "Piping" },
  { id: 6, hex: "#e39b52", name: "Ginger" },
  { id: 7, hex: "#c4762f", name: "Tabby stripe" },
  { id: 8, hex: "#f6e3c4", name: "Cream" },
  { id: 9, hex: "#4a3a33", name: "Ink" },
  { id: 10, hex: "#eba1a1", name: "Rose" },
  { id: 11, hex: "#35466e", name: "Night" },
  { id: 12, hex: "#f6e7a8", name: "Moon" },
  { id: 13, hex: "#8a6a52", name: "Frame" },
];

/** A ginger cat asleep on a cushion, with a blanket, a yarn ball and a moonlit window. */
export function buildCatPage(): ColoringPage {
  const shapes: Array<{ paletteId: number; polygon: Point[] }> = [];
  const add = (paletteId: number, polygon: Point[]) => shapes.push({ paletteId, polygon });

  add(1, rect(0, 0, 1000, 780));
  for (let i = 0; i < 5; i++) add(2, rect(i * 200 + 60, 0, 60, 780));
  add(3, rect(0, 780, 1000, 320));
  add(13, rect(620, 90, 300, 340));
  for (const [x, y] of [[636, 106], [776, 106], [636, 266], [776, 266]] as const) add(11, rect(x, y, 128, 148));
  add(12, circle(690, 180, 38, 32));
  add(11, circle(708, 170, 32, 32));
  for (const [x, y] of [[835, 175], [700, 340], [850, 350]] as const) add(12, circle(x, y, 9, 12));

  add(5, ellipse(500, 860, 420, 160, 0, 48));
  add(4, ellipse(500, 850, 390, 140, 0, 48));
  add(10, poly([80, 900], [560, 925], [600, 1060], [60, 1060]));
  for (const [x, y] of [[160, 960], [260, 985], [360, 1000], [460, 1025], [210, 1030], [330, 1040]] as const) add(8, circle(x, y, 14, 16));
  add(7, circle(880, 930, 62, 36));
  add(8, ellipse(880, 930, 50, 8, 0.6, 24));
  add(8, ellipse(880, 930, 50, 8, -0.5, 24));

  add(6, ribbon([740, 810], [910, 790], [868, 640], 46));
  add(7, circle(866, 642, 26, 20));
  add(6, ellipse(500, 730, 300, 170, 0, 48));
  for (const [x, y, rx, ry, rot] of [[440, 700, 22, 110, 0.2], [520, 690, 22, 115, 0], [600, 705, 22, 105, -0.2]] as const) add(7, ellipse(x, y, rx, ry, rot, 24));
  add(6, ellipse(650, 790, 120, 90, 0, 36));
  add(8, ellipse(330, 835, 70, 38, 0, 28));
  add(8, ellipse(430, 862, 60, 34, 0, 28));
  for (const x of [315, 345, 417, 443]) add(9, ellipse(x, x < 400 ? 840 : 866, 3.5, 14, 0, 12));

  add(6, poly([255, 570], [265, 440], [350, 525]));
  add(6, poly([380, 520], [470, 430], [480, 570]));
  add(10, poly([275, 545], [282, 478], [330, 530]));
  add(10, poly([402, 528], [455, 480], [460, 550]));
  add(6, circle(360, 640, 125, 48));
  for (const [x, y, rx, ry, rot] of [[360, 545, 10, 32, 0], [320, 552, 9, 26, -0.3], [400, 552, 9, 26, 0.3]] as const) add(7, ellipse(x, y, rx, ry, rot, 16));
  add(8, ellipse(360, 702, 62, 44, 0, 32));
  add(10, poly([344, 672], [376, 672], [360, 692]));
  add(9, ellipse(312, 640, 28, 8, -0.1, 20));
  add(9, ellipse(408, 640, 28, 8, 0.1, 20));
  add(10, circle(285, 692, 22, 20));
  add(10, circle(435, 692, 22, 20));
  for (const [a, b, c] of [[[300, 705], [262, 698], [218, 710]], [[300, 716], [262, 722], [222, 738]], [[420, 705], [458, 698], [502, 710]], [[420, 716], [458, 722], [498, 738]]] as const) add(9, ribbon(a as [number, number], b as [number, number], c as [number, number], 5, 8));
  return buildPage({ id: "cozy-cat", title: "Sleepy cat", width: 1000, height: 1100, palette: PALETTE, shapes });
}
