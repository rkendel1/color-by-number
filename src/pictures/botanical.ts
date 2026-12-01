import { buildPage } from "../engine/page.js";
import type { ColoringPage, Point } from "../engine/types.js";
import { circle, ellipse, poly, rect, ribbon, transform } from "../engine/fixtures/shapes.js";

const PALETTE = [
  { id: 1, hex: "#f1e4d0", name: "Plaster" },
  { id: 2, hex: "#b98b63", name: "Oak" },
  { id: 3, hex: "#cdb89f", name: "Shadow" },
  { id: 4, hex: "#5b87a6", name: "Glaze blue" },
  { id: 5, hex: "#a9c7d8", name: "Pale glaze" },
  { id: 6, hex: "#5f9a63", name: "Leaf" },
  { id: 7, hex: "#3f7a4f", name: "Stem" },
  { id: 8, hex: "#f2a7b8", name: "Petal pink" },
  { id: 9, hex: "#fbf3e6", name: "Cream" },
  { id: 10, hex: "#f4c64d", name: "Saffron" },
  { id: 11, hex: "#d9534f", name: "Tulip red" },
  { id: 12, hex: "#8a63b5", name: "Violet" },
];

/** Flowers in a glazed vase: daisies, tulips and a layered dahlia on an oak table. */
export function buildBotanicalPage(): ColoringPage {
  const shapes: Array<{ paletteId: number; polygon: Point[] }> = [];
  const add = (paletteId: number, polygon: Point[]) => shapes.push({ paletteId, polygon });

  add(1, rect(0, 0, 1000, 900));
  add(2, rect(0, 900, 1000, 400));
  add(3, ellipse(500, 945, 280, 42, 0, 40));

  const flowers: Array<[number, number]> = [[360, 330], [650, 300], [505, 480], [290, 560], [720, 580]];
  for (const [x, y] of flowers) add(7, ribbon([500, 780], [(500 + x) / 2 + (x < 500 ? -30 : 30), (780 + y) / 2], [x, y], 14));
  for (const [x, y, rx, ry, rot] of [[430, 640, 66, 20, -0.6], [575, 650, 66, 20, 0.6], [400, 540, 58, 18, -0.9], [610, 520, 58, 18, 0.9], [350, 700, 60, 18, -0.3], [660, 710, 60, 18, 0.3], [470, 400, 52, 16, -1.2], [545, 380, 52, 16, 1.2]] as const) add(6, ellipse(x, y, rx, ry, rot, 28));

  add(4, poly([450, 760], [550, 760], [556, 800], [600, 840], [650, 900], [640, 960], [360, 960], [350, 900], [400, 840], [444, 800]));
  add(5, rect(352, 892, 296, 28));
  for (const x of [402, 467, 533, 598]) add(9, circle(x, 906, 8, 16));
  for (const [x, y] of [[250, 990], [760, 1010], [620, 1060], [380, 1040]] as const) add(8, ellipse(x, y, 30, 14, x / 300, 20));

  // Tulips: two side petals behind a central one
  for (const [cx, cy] of [[360, 330], [650, 300]] as const) {
    add(11, transform(poly([-62, -58], [-20, -8], [-24, 48], [-64, 22]), cx, cy));
    add(11, transform(poly([-62, -58], [-20, -8], [-24, 48], [-64, 22]), cx, cy, 1, true));
    add(8, transform(poly([0, -96], [36, -34], [30, 44], [-30, 44], [-36, -34]), cx, cy));
  }
  // Dahlia: two rings of petals
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2;
    add(8, ellipse(505 + Math.cos(a) * 74, 480 + Math.sin(a) * 74, 54, 30, a, 24));
  }
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + 0.2;
    add(9, ellipse(505 + Math.cos(a) * 40, 480 + Math.sin(a) * 40, 34, 19, a, 24));
  }
  add(10, circle(505, 480, 22, 24));
  // Daisies
  for (const [cx, cy, petal] of [[290, 560, 12], [720, 580, 9]] as const) {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      add(petal, ellipse(cx + Math.cos(a) * 48, cy + Math.sin(a) * 48, 46, 18, a, 24));
    }
    add(10, circle(cx, cy, 22, 24));
  }
  return buildPage({ id: "botanical-vase", title: "Flowers in a vase", width: 1000, height: 1300, palette: PALETTE, shapes });
}
