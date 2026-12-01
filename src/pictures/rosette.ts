import { buildPage } from "../engine/page.js";
import type { ColoringPage, Point } from "../engine/types.js";
import { circle, rect } from "../engine/fixtures/shapes.js";

const PALETTE = [
  { id: 1, hex: "#f3e9d6", name: "Cream" },
  { id: 2, hex: "#3f8f8b", name: "Teal" },
  { id: 3, hex: "#e4795a", name: "Coral" },
  { id: 4, hex: "#f0b94a", name: "Gold" },
  { id: 5, hex: "#7c4a7d", name: "Plum" },
  { id: 6, hex: "#9cb98a", name: "Sage" },
  { id: 7, hex: "#2f4a6b", name: "Navy" },
  { id: 8, hex: "#f2b8b0", name: "Blush" },
];

/** A ring-and-petal rosette: precise shapes and repeating colors, for a calm, meditative page. */
export function buildRosettePage(): ColoringPage {
  const shapes: Array<{ paletteId: number; polygon: Point[] }> = [];
  const add = (paletteId: number, polygon: Point[]) => shapes.push({ paletteId, polygon });
  const C = 500;
  const sector = (r0: number, r1: number, a0: number, a1: number): Point[] => {
    const steps = Math.max(4, Math.ceil(((a1 - a0) * r1) / 18));
    const pts: Point[] = [];
    for (let i = 0; i <= steps; i++) pts.push({ x: C + Math.cos(a0 + ((a1 - a0) * i) / steps) * r1, y: C + Math.sin(a0 + ((a1 - a0) * i) / steps) * r1 });
    for (let i = steps; i >= 0; i--) pts.push({ x: C + Math.cos(a0 + ((a1 - a0) * i) / steps) * r0, y: C + Math.sin(a0 + ((a1 - a0) * i) / steps) * r0 });
    return pts;
  };

  add(1, rect(0, 0, 1000, 1000));
  for (const [x, y] of [[20, 20], [830, 20], [20, 830], [830, 830]] as const) {
    add(7, rect(x, y, 150, 150));
    add(4, circle(x + 75, y + 75, 40, 28));
  }
  const rings: Array<[number, number, number, (i: number) => number]> = [
    [70, 150, 8, (i) => (i % 2 ? 3 : 2)],
    [150, 240, 16, (i) => (i % 4 < 2 ? 4 : 5)],
    [240, 330, 16, (i) => (i % 2 ? 6 : 8)],
    [330, 410, 12, (i) => (i % 3 === 0 ? 3 : i % 3 === 1 ? 2 : 7)],
    [410, 470, 24, (i) => (i % 2 ? 4 : 5)],
  ];
  rings.forEach(([r0, r1, n, color], ring) => {
    for (let i = 0; i < n; i++) add(color(i), sector(r0, r1, (i / n) * Math.PI * 2 + ring * 0.1, ((i + 1) / n) * Math.PI * 2 + ring * 0.1));
  });
  add(7, circle(C, C, 70, 40));
  add(4, circle(C, C, 36, 32));
  for (let i = 0; i < 8; i++) add(1, circle(C + Math.cos((i / 8) * Math.PI * 2) * 150, C + Math.sin((i / 8) * Math.PI * 2) * 150, 13, 16));
  return buildPage({ id: "rosette", title: "Rosette", width: 1000, height: 1000, palette: PALETTE, shapes });
}
