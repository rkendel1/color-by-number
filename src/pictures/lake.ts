import { buildPage } from "../engine/page.js";
import type { ColoringPage, Point } from "../engine/types.js";
import { blob, cloud, ellipse, landscape, poly, rect, circle } from "../engine/fixtures/shapes.js";

const PALETTE = [
  { id: 1, hex: "#7aa7d6", name: "High sky" },
  { id: 2, hex: "#a8c6e0", name: "Mid sky" },
  { id: 3, hex: "#f4c9a0", name: "Apricot sky" },
  { id: 4, hex: "#f7a98b", name: "Horizon glow" },
  { id: 5, hex: "#fbe18a", name: "Sun" },
  { id: 6, hex: "#f3d5d2", name: "Cloud" },
  { id: 7, hex: "#8a8fb8", name: "Far peaks" },
  { id: 8, hex: "#5f6b94", name: "Near peaks" },
  { id: 9, hex: "#f4f1ee", name: "Snow" },
  { id: 10, hex: "#5f8fb0", name: "Lake" },
  { id: 11, hex: "#8fb8cf", name: "Ripple" },
  { id: 12, hex: "#55845a", name: "Shore" },
  { id: 13, hex: "#2f5a45", name: "Pine dark" },
  { id: 14, hex: "#4f8a5e", name: "Pine light" },
  { id: 15, hex: "#8f8a84", name: "Stone" },
  { id: 16, hex: "#7a5a45", name: "Bark" },
];

/** A mountain lake at sunset: layered sky, snowy peaks, a rippled lake, pines on the shore. */
export function buildLakePage(): ColoringPage {
  const shapes: Array<{ paletteId: number; polygon: Point[] }> = [];
  const add = (paletteId: number, polygon: Point[]) => shapes.push({ paletteId, polygon });

  add(1, rect(0, 0, 1000, 260));
  add(2, rect(0, 260, 1000, 170));
  add(3, rect(0, 430, 1000, 310));
  add(4, circle(700, 560, 190, 48));
  add(5, circle(700, 560, 95, 40));
  add(6, cloud(250, 330, 150, 30));
  add(6, cloud(620, 250, 120, 26));
  add(6, cloud(850, 420, 90, 22));

  add(7, poly([0, 700], [0, 560], [120, 470], [210, 540], [330, 420], [450, 560], [560, 500], [700, 620], [820, 470], [940, 560], [1000, 520], [1000, 700]));
  add(9, poly([98, 488], [120, 470], [142, 490], [126, 484], [112, 494]));
  add(9, poly([300, 452], [330, 420], [362, 456], [340, 448], [325, 462], [312, 446]));
  add(9, poly([792, 492], [820, 470], [850, 496], [830, 488], [812, 500], [802, 490]));
  add(8, poly([0, 760], [0, 640], [160, 560], [300, 680], [480, 600], [640, 720], [800, 640], [1000, 740], [1000, 760]));
  add(9, poly([130, 586], [160, 560], [190, 590], [170, 582], [150, 592]));

  add(10, rect(0, 740, 1000, 300));
  for (const [x, y, rx] of [[220, 800, 150], [420, 850, 190], [180, 900, 130], [520, 930, 170], [300, 980, 140], [800, 970, 130]] as const) add(11, ellipse(x, y, rx, 9, 0, 28));
  for (const [y, rx] of [[790, 74], [830, 52], [870, 34]] as const) add(5, ellipse(700, y, rx, 7, 0, 28));
  add(12, landscape(1000, (x) => 1010 + 14 * Math.sin(x / 90), 1250));

  const pine = (x: number, base: number, s: number) => {
    add(16, rect(x - 9 * s, base - 10 * s, 18 * s, 44 * s));
    add(13, poly([x, base - 112 * s], [x + 62 * s, base - 14 * s], [x - 62 * s, base - 14 * s]));
    add(14, poly([x, base - 160 * s], [x + 46 * s, base - 70 * s], [x - 46 * s, base - 70 * s]));
    add(13, poly([x, base - 205 * s], [x + 32 * s, base - 128 * s], [x - 32 * s, base - 128 * s]));
  };
  for (const [x, b, s] of [[90, 1130, 1.3], [210, 1150, 1.5], [330, 1110, 0.9], [790, 1130, 1.3], [900, 1150, 1.1], [680, 1105, 0.85]] as const) pine(x, b, s);
  for (const [x, y, r] of [[470, 1180, 54], [560, 1200, 66], [650, 1170, 46]] as const) add(15, blob(x, y, r, x / 50, 5, 0.1));
  for (const [x, y] of [[300, 250], [380, 200], [820, 330]] as const) add(8, poly([x - 28, y - 8], [x - 8, y + 6], [x, y - 2], [x + 8, y + 6], [x + 28, y - 8], [x + 10, y + 14], [x, y + 8], [x - 10, y + 14]));
  return buildPage({ id: "mountain-lake", title: "Mountain lake", width: 1000, height: 1250, palette: PALETTE, shapes });
}
