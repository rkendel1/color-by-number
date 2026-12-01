// Runs in the browser (served by Vite). Draws conversion results with the app's real renderer and session, so what the
// gallery shows is what the Slice 1A canvas would show.
import { ColoringSession } from "/src/engine/session.ts";
import type { ColoringPage } from "/src/engine/types.ts";
import { fitViewport } from "/src/engine/viewport.ts";
import { drawPage } from "/src/ui/render.ts";

interface Job {
  title: string;
  page: ColoringPage;
  sourcePng: string;
  panelWidth: number;
}

function panel(page: ColoringPage, session: ColoringSession, width: number): HTMLCanvasElement {
  const height = Math.round((width * page.height) / page.width);
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const size = { width, height };
  const viewport = fitViewport(size, { width: page.width, height: page.height }, 0);
  drawPage(c.getContext("2d")!, { page, session, viewport, size, dpr: 1, now: 1e9, fills: new Map(), pulses: new Map(), ripples: [], reveal: 0 });
  return c;
}

(window as unknown as { renderSheet: (job: Job) => Promise<{ width: number; height: number; drawMs: number }> }).renderSheet = async (job) => {
  const { page, panelWidth: W } = job;
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
    img.src = job.sourcePng;
  });
  const empty = new ColoringSession(page, null, { highlight: false });
  const full = new ColoringSession(page, null, { autoSelect: true, highlight: false });
  for (const r of page.regions) full.tapRegion(r.id);
  const t0 = performance.now();
  const numbered = panel(page, empty, W);
  const colored = panel(page, full, W);
  const drawMs = (performance.now() - t0) / 2;
  const H = numbered.height;
  const sheet = document.getElementById("sheet") as HTMLCanvasElement;
  sheet.width = W * 3 + 40;
  sheet.height = H + 20;
  const ctx = sheet.getContext("2d")!;
  ctx.fillStyle = "#f6efe3";
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.drawImage(img, 10, 10, W, H);
  ctx.drawImage(numbered, 20 + W, 10);
  ctx.drawImage(colored, 30 + 2 * W, 10);
  return { width: sheet.width, height: sheet.height, drawMs };
};
