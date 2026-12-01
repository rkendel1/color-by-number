// Draws a probe sheet: [source | numbered | colored | where the regions are (area heat map) | subject proxy], with the app's renderer.
import { ColoringSession } from "/src/engine/session.ts";
import type { ColoringPage } from "/src/engine/types.ts";
import { fitViewport } from "/src/engine/viewport.ts";
import { drawPage } from "/src/ui/render.ts";

interface Job { page: ColoringPage; heat: ColoringPage; sourcePng: string; maskPng: string; panelWidth: number; caption: string }

function panel(page: ColoringPage, full: boolean, width: number): HTMLCanvasElement {
  const session = new ColoringSession(page, null, { autoSelect: true, highlight: false });
  if (full) for (const r of page.regions) session.tapRegion(r.id);
  const height = Math.round((width * page.height) / page.width);
  const c = document.createElement("canvas");
  c.width = width; c.height = height;
  const size = { width, height };
  drawPage(c.getContext("2d")!, { page, session, viewport: fitViewport(size, { width: page.width, height: page.height }, 0), size, dpr: 1, now: 1e9, fills: new Map(), pulses: new Map(), ripples: [], reveal: full ? 0.4 : 0 });
  return c;
}
const load = (src: string) => new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });

(window as unknown as { renderProbe: (j: Job) => Promise<{ width: number; height: number }> }).renderProbe = async (job) => {
  const W = job.panelWidth;
  const [src, mask] = await Promise.all([load(job.sourcePng), load(job.maskPng)]);
  const panels = [panel(job.page, false, W), panel(job.page, true, W), panel(job.heat, true, W)];
  const H = panels[0]!.height;
  const sheet = document.getElementById("sheet") as HTMLCanvasElement;
  sheet.width = W * 5 + 60; sheet.height = H + 44;
  const ctx = sheet.getContext("2d")!;
  ctx.fillStyle = "#f6efe3"; ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.fillStyle = "#4a3d34"; ctx.font = "16px system-ui"; ctx.fillText(job.caption, 10, 22);
  ctx.drawImage(src, 10, 34, W, H);
  ctx.drawImage(panels[0]!, 20 + W, 34);
  ctx.drawImage(panels[1]!, 30 + 2 * W, 34);
  ctx.drawImage(panels[2]!, 40 + 3 * W, 34);
  ctx.drawImage(src, 50 + 4 * W, 34, W, H);
  ctx.globalAlpha = 0.55; ctx.drawImage(mask, 50 + 4 * W, 34, W, H); ctx.globalAlpha = 1;
  return { width: sheet.width, height: sheet.height };
};
