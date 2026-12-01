import { buildPage } from "../page.js";
import type { ColoringPage, Point } from "../types.js";
import { blob, circle, cloud, ellipse, landscape, poly, rect, ribbon, transform } from "./shapes.js";

const W = 1000;
const H = 1400;

export const COTTAGE_ID = "cottage-garden";

const PALETTE = [
  { id: 1, hex: "#a8d3ea", name: "Sky" },
  { id: 2, hex: "#f4bfcb", name: "Blush" },
  { id: 3, hex: "#f6d065", name: "Sunshine" },
  { id: 4, hex: "#9ccb7e", name: "Meadow" },
  { id: 5, hex: "#5d9b6c", name: "Fern" },
  { id: 6, hex: "#c4694a", name: "Terracotta" },
  { id: 7, hex: "#ecd9b0", name: "Linen" },
  { id: 8, hex: "#86624b", name: "Bark" },
  { id: 9, hex: "#b49ad8", name: "Lavender" },
  { id: 10, hex: "#ee8f6a", name: "Coral" },
  { id: 11, hex: "#6f87b5", name: "Slate" },
  { id: 12, hex: "#cfc3b2", name: "Stone" },
];

/**
 * A small cottage garden: about ninety regions from big skies to door knobs, with concave clouds and butterflies, a
 * fence and window panes that are only a few units wide, and flowers whose petals overlap. Built from code so it is
 * deterministic and needs no assets; real pages from the conversion engine will have the same shape.
 */
export function buildCottagePage(): ColoringPage {
  const shapes: Array<{ paletteId: number; polygon: Point[] }> = [];
  const add = (paletteId: number, polygon: Point[]) => shapes.push({ paletteId, polygon });

  // Sky, sun and clouds
  add(1, rect(0, 0, W, 800));
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4 + Math.PI / 8;
    const at = (r: number, da: number): [number, number] => [790 + Math.cos(a + da) * r, 200 + Math.sin(a + da) * r];
    add(3, poly(at(104, -0.11), at(172, 0), at(104, 0.11)));
  }
  add(3, circle(790, 200, 92));
  add(2, cloud(230, 170, 120, 50));
  add(2, cloud(520, 310, 150, 58));
  add(2, cloud(905, 440, 90, 36));

  // Hills and meadow
  add(11, landscape(W, (x) => 650 + 38 * Math.sin(x / 150 + 0.8) + 22 * Math.sin(x / 60), 900));
  add(5, landscape(W, (x) => 720 + 45 * Math.sin(x / 190 + 2.4) + 14 * Math.sin(x / 70 + 1), 900));
  add(4, landscape(W, (x) => 800 + 16 * Math.sin(x / 120), H));

  // Cottage
  add(6, rect(425, 470, 55, 100));
  add(8, rect(418, 455, 69, 18));
  add(7, rect(220, 590, 290, 240));
  add(6, poly([185, 610], [365, 440], [545, 610]));
  add(8, circle(365, 535, 30));
  add(11, circle(365, 535, 21));
  const arch: Point[] = [{ x: 322, y: 830 }, { x: 322, y: 700 }];
  for (let i = 1; i < 16; i++) arch.push({ x: 362 - Math.cos((i / 16) * Math.PI) * 40, y: 700 - Math.sin((i / 16) * Math.PI) * 40 });
  arch.push({ x: 402, y: 700 }, { x: 402, y: 830 });
  add(8, arch);
  add(3, circle(386, 768, 5.5, 16));
  add(12, rect(310, 826, 104, 14));
  add(8, rect(245, 650, 90, 80));
  for (const [x, y] of [[252, 656], [293, 656], [252, 692], [293, 692]] as const) add(11, rect(x, y, 36, 31));
  add(8, rect(430, 650, 60, 80));
  for (const [x, y] of [[436, 656], [462, 656], [436, 692], [462, 692]] as const) add(11, rect(x, y, 22, 31));
  add(8, rect(240, 736, 100, 18));
  for (const [x, c] of [[258, 2], [285, 9], [312, 10], [334, 3]] as const) add(c, circle(x, 731, 8, 20));

  // Tree
  add(8, poly([700, 860], [715, 700], [712, 640], [740, 640], [745, 700], [765, 860]));
  add(5, blob(725, 560, 130, 0.4, 7, 0.06));
  add(4, blob(650, 600, 80, 1.2, 6, 0.07));
  add(4, blob(800, 612, 85, 2.1, 6, 0.07));
  add(4, blob(725, 470, 78, 0.9, 5, 0.08));
  add(5, ellipse(730, 612, 62, 40, 0.1, 48));
  for (const [x, y] of [[665, 610], [745, 545], [800, 650], [705, 500], [735, 640]] as const) add(10, circle(x, y, 12, 20));

  // Fence and path
  add(8, rect(0, 945, 258, 18));
  for (let i = 0; i < 7; i++) {
    const x = 12 + i * 34;
    add(7, poly([x, 990], [x, 930], [x + 13, 912], [x + 26, 930], [x + 26, 990]));
  }
  add(12, poly([318, 840], [300, 900], [252, 1000], [190, 1130], [95, 1400], [610, 1400], [490, 1130], [440, 1000], [420, 900], [410, 840]));
  for (const [x, y, rx, ry] of [[360, 885, 38, 15], [350, 955, 34, 13], [385, 1015, 40, 15], [335, 1085, 44, 16], [395, 1155, 46, 17], [310, 1225, 40, 15]] as const) add(7, ellipse(x, y, rx, ry, 0, 32));

  // Flowers: stem, two leaves, five petals, a centre
  const flower = (cx: number, cy: number, lean: number, petal: number) => {
    add(5, ribbon([cx, cy], [cx + lean, cy + (H - cy) / 2], [cx + lean * 0.4, H], 10));
    const my = cy + 70;
    const mx = cx + lean * 0.45;
    add(4, ellipse(mx - 30, my, 30, 10, -0.5, 24));
    add(4, ellipse(mx + 30, my + 40, 30, 10, 0.5, 24));
    for (let k = 0; k < 5; k++) {
      const a = (k * Math.PI * 2) / 5 - Math.PI / 2;
      add(petal, ellipse(cx + Math.cos(a) * 30, cy + Math.sin(a) * 30, 30, 18, a, 28));
    }
    add(3, circle(cx, cy, 15, 24));
  };
  flower(110, 1160, 30, 2);
  flower(650, 1230, -40, 9);
  flower(870, 1090, 20, 10);

  // Butterflies: one concave wing, mirrored
  const wing = poly([0, 0], [14, -14], [34, -34], [58, -38], [70, -24], [62, -6], [46, 6], [60, 18], [58, 34], [40, 38], [20, 26], [8, 12]);
  const butterfly = (x: number, y: number, s: number, rot: number, color: number) => {
    add(color, transform(wing, x, y, s, false, rot));
    add(color, transform(wing, x, y, s, true, rot));
    add(8, ellipse(x, y + 2, 4.5 * s, 24 * s, rot, 20));
  };
  butterfly(640, 440, 1, -0.2, 9);
  butterfly(150, 440, 0.8, 0.25, 10);

  return buildPage({ id: COTTAGE_ID, title: "Cottage garden", width: W, height: H, palette: PALETTE, shapes });
}
