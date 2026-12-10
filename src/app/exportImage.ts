import { ColoringSession, type SavedProgress } from "../engine/session";
import type { ColoringPage } from "../engine/types";
import { fitViewport } from "../engine/viewport";
import { MONO_INK, MONO_PAPER, monoPalette } from "../ui/mono";
import { drawPage } from "../ui/render";

/** Pages are drawn at this logical width and scaled up, so numbers and line widths keep the proportions they have on a phone screen. */
const LOGICAL_WIDTH = 600;

function drawToCanvas(page: ColoringPage, filled: readonly number[], width: number, mono: boolean): HTMLCanvasElement {
  const saved: SavedProgress = { v: 1, pageId: page.id, filled: [...filled], selectedColorId: null, undo: [], redo: [], completedAt: null, updatedAt: "" };
  const session = new ColoringSession(page, saved, { highlight: false });
  const size = { width: LOGICAL_WIDTH, height: Math.round((LOGICAL_WIDTH * page.height) / page.width) };
  const dpr = width / LOGICAL_WIDTH;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.round(size.height * dpr);
  drawPage(canvas.getContext("2d")!, {
    page,
    session,
    viewport: fitViewport(size, { width: page.width, height: page.height }, 0),
    size,
    dpr,
    now: 1e9,
    fills: new Map(),
    pulses: new Map(),
    ripples: [],
    reveal: session.isComplete ? 1 : 0,
    mono,
  });
  return canvas;
}

const toPng = (canvas: HTMLCanvasElement): Promise<Blob> => new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("could not make the image"))), "image/png"));

/**
 * Renders a picture to a PNG at output resolution from the page's geometry and the saved fills, with the same renderer as
 * the canvas but its own canvas at its own size. This is not a screenshot: it does not depend on what is on screen, the
 * zoom, or the device's pixel ratio. A finished picture is drawn with no outlines, as it looks when you finish.
 */
export async function renderArtworkPng(page: ColoringPage, filled: readonly number[] | "all", width = 2400, mono = false): Promise<Blob> {
  return toPng(drawToCanvas(page, filled === "all" ? page.regions.map((r) => r.id) : filled, width, mono));
}

/**
 * A coloring page to print or send to a friend: the blank numbered outlines with the key (each number and its color, by
 * name) underneath, so it can be colored with pencils or pasted into another app.
 */
export async function renderColoringSheetPng(page: ColoringPage, title: string, width = 2400, mono = false): Promise<Blob> {
  const art = drawToCanvas(page, [], width - 240, mono);
  const cols = 6;
  const cell = (width - 240) / cols;
  const rows = Math.ceil(page.palette.length / cols);
  const head = 190;
  const keyTop = head + art.height + 90;
  const height = Math.round(keyTop + 80 + rows * 240 + 130);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const font = (px: number, weight = 600) => `${weight} ${px}px ui-rounded, "SF Pro Rounded", system-ui, sans-serif`;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#4a3d34";
  ctx.textBaseline = "alphabetic";
  ctx.font = font(84, 700);
  ctx.fillText(title, 120, 130, width - 240);
  ctx.drawImage(art, 120, head);
  ctx.strokeStyle = "#e3d7c5";
  ctx.lineWidth = 4;
  ctx.strokeRect(120, head, art.width, art.height);
  ctx.font = font(54, 650);
  ctx.fillStyle = "#8b7a6c";
  ctx.fillText("Color key", 120, keyTop);
  (mono ? monoPalette(page.palette) : page.palette).forEach((c, i) => {
    const x = 120 + (i % cols) * cell + cell / 2;
    const y = keyTop + 60 + Math.floor(i / cols) * 240 + 70;
    ctx.fillStyle = c.hex;
    ctx.beginPath();
    ctx.arc(x, y, 62, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(70,50,35,0.35)";
    ctx.lineWidth = 4;
    ctx.stroke();
    // The number goes beside the swatch, not on it: dark colors and light colors are equally readable.
    ctx.fillStyle = "#4a3d34";
    ctx.font = font(60, 700);
    ctx.textAlign = "center";
    ctx.fillText(String(c.id), x, y + 112);
    ctx.font = font(32, 500);
    ctx.fillStyle = "#8b7a6c";
    ctx.fillText(c.name, x, y + 152, cell - 20);
    ctx.textAlign = "left";
  });
  ctx.font = font(36, 500);
  ctx.fillStyle = "#b8a999";
  ctx.fillText("Made with Color Anything", 120, height - 50);
  return toPng(canvas);
}

/**
 * Outlines only: solid black lines on white, no numbers, key or title. For a stencil, a transfer or drawing over. Regions
 * are painted in order, so a line hidden behind a later shape stays hidden.
 */
export async function renderLineArtPng(page: ColoringPage, width = 2400): Promise<Blob> {
  const scale = width / page.width;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.round(page.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = MONO_PAPER;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.lineJoin = "round";
  ctx.fillStyle = MONO_PAPER;
  ctx.strokeStyle = MONO_INK;
  ctx.lineWidth = width / 480 / scale;
  for (const region of page.regions) {
    ctx.beginPath();
    region.polygon.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  return toPng(canvas);
}

export const pngName = (title: string) => `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "picture"}.png`;
