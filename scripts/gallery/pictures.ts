// Draws every starter picture, numbered and finished, with the app's real renderer.
import { PICTURES, loadPage } from "/src/pictures/index.ts";
import { ColoringSession } from "/src/engine/session.ts";
import { fitViewport } from "/src/engine/viewport.ts";
import { drawPage } from "/src/ui/render.ts";

(window as unknown as { renderPictures: (w: number) => { width: number; height: number; counts: string[] } }).renderPictures = (W) => {
  const panels: HTMLCanvasElement[] = [];
  const counts: string[] = [];
  for (const picture of PICTURES) {
    const page = loadPage(picture.id)!;
    counts.push(`${picture.id}: ${page.regions.length} regions, ${page.palette.length} colors`);
    for (const full of [false, true]) {
      const session = new ColoringSession(page, null, { autoSelect: true, highlight: false });
      if (full) for (const r of page.regions) session.tapRegion(r.id);
      const H = Math.round((W * page.height) / page.width);
      const c = document.createElement("canvas");
      c.width = W;
      c.height = H;
      const size = { width: W, height: H };
      drawPage(c.getContext("2d")!, { page, session, viewport: fitViewport(size, { width: page.width, height: page.height }, 0), size, dpr: 1, now: 1e9, fills: new Map(), pulses: new Map(), ripples: [], reveal: full ? 0.5 : 0 });
      panels.push(c);
    }
  }
  const sheet = document.getElementById("sheet") as HTMLCanvasElement;
  const rowH = Math.max(...panels.map((p) => p.height)) + 10;
  sheet.width = W * 4 + 50;
  sheet.height = rowH * 3 + 10;
  const ctx = sheet.getContext("2d")!;
  ctx.fillStyle = "#f6efe3";
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  panels.forEach((p, i) => ctx.drawImage(p, 10 + (i % 4) * (W + 10), 10 + Math.floor(i / 4) * rowH));
  return { width: sheet.width, height: sheet.height, counts };
};
