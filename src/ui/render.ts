import type { ColoringPage } from "../engine/types.js";
import type { ColoringSession } from "../engine/session.js";
import { imageToScreen, type Size, type Viewport } from "../engine/viewport.js";
import { MONO_INK, MONO_PAPER, monoPalette, shades } from "./mono.js";
import { drawParticles, drawShimmer, replayAmount, type Particle, type Replay } from "./celebrate.js";

export const PAPER = "#fffdf8";
const INK = "#5b4a3f";
const FILL_MS = 260;
const PULSE_MS = 700;
const RIPPLE_MS = 520;
export const REVEAL_MS = 1600;

export interface Ripple {
  x: number;
  y: number;
  regionId: number;
  t0: number;
}

export interface RenderState {
  page: ColoringPage;
  session: ColoringSession;
  viewport: Viewport;
  size: Size;
  dpr: number;
  now: number;
  fills: Map<number, number>;
  pulses: Map<number, number>;
  ripples: Ripple[];
  /** 0 while coloring; eases to 1 when the page is finished, fading the outlines so the artwork shows. */
  reveal: number;
  /** While the finished picture paints itself again: when each region appears (presentation only). */
  replay?: Replay | null;
  particles?: readonly Particle[];
  /** 0..1 progress of the light that crosses the finished page; 0 = not running. */
  shimmer?: number;
  /** Black and white: greys instead of colors, black lines on white. */
  mono?: boolean;
  /** Looking at shades one at a time: only these palette ids are filled, whatever has been colored. */
  layers?: { shown: ReadonlySet<number>; lines: boolean } | null;
}

const paths = new WeakMap<ColoringPage, Map<number, Path2D>>();

function pathFor(page: ColoringPage, id: number): Path2D {
  let m = paths.get(page);
  if (!m) paths.set(page, (m = new Map()));
  let p = m.get(id);
  if (!p) {
    p = new Path2D();
    const poly = page.regions[id - 1]!.polygon;
    p.moveTo(poly[0]!.x, poly[0]!.y);
    for (let i = 1; i < poly.length; i++) p.lineTo(poly[i]!.x, poly[i]!.y);
    p.closePath();
    m.set(id, p);
  }
  return p;
}

const easeOut = (t: number) => 1 - (1 - t) * (1 - t);

/** True while something on screen is still moving, so the caller knows whether to ask for another frame. */
export function isAnimating(s: Pick<RenderState, "fills" | "pulses" | "ripples" | "reveal">, now: number): boolean {
  for (const t of s.fills.values()) if (now - t < FILL_MS) return true;
  for (const t of s.pulses.values()) if (now - t < PULSE_MS) return true;
  return s.ripples.some((r) => now - r.t0 < RIPPLE_MS);
}

export function prune(s: Pick<RenderState, "fills" | "pulses" | "ripples">, now: number): void {
  for (const [k, t] of s.fills) if (now - t >= FILL_MS) s.fills.delete(k);
  for (const [k, t] of s.pulses) if (now - t >= PULSE_MS) s.pulses.delete(k);
  s.ripples = s.ripples.filter((r) => now - r.t0 < RIPPLE_MS);
}

/**
 * Draws the page from region geometry at the current viewport. Vector paths are re-rasterised at the device resolution
 * for every zoom level, so edges stay crisp; line widths and numbers are sized in screen pixels, not image units.
 */
export function drawPage(ctx: CanvasRenderingContext2D, s: RenderState): void {
  const { page, session, viewport: vp, size, dpr, now } = s;
  const scale = vp.scale;
  const paper = s.mono ? MONO_PAPER : PAPER;
  const ink = s.mono ? MONO_INK : INK;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size.width, size.height);

  // The sheet of paper
  const tl = imageToScreen(vp, 0, 0);
  ctx.save();
  ctx.shadowColor = "rgba(90, 70, 50, 0.20)";
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 5;
  ctx.fillStyle = paper;
  ctx.fillRect(tl.x, tl.y, page.width * scale, page.height * scale);
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.rect(tl.x, tl.y, page.width * scale, page.height * scale);
  ctx.clip();
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * vp.tx, dpr * vp.ty);
  ctx.lineJoin = "round";

  if (s.layers) {
    // Painter's order, fill and line together, so a line hidden behind a later shape stays hidden. No numbers.
    const hex = new Map((s.mono ? monoPalette(page.palette) : page.palette).map((c) => [c.id, c.hex]));
    for (const region of page.regions) {
      const path = pathFor(page, region.id);
      const on = s.layers.shown.has(region.paletteId);
      ctx.fillStyle = on ? hex.get(region.paletteId)! : paper;
      ctx.fill(path);
      ctx.strokeStyle = s.layers.lines ? ink : on ? hex.get(region.paletteId)! : paper;
      ctx.lineWidth = 1 / scale;
      ctx.stroke(path);
    }
    ctx.restore();
    return;
  }

  const selected = session.selectedColorId;
  const highlight = session.settings.highlight;
  const colors = new Map((s.mono ? monoPalette(page.palette) : page.palette).map((c) => [c.id, c.hex]));
  const outlineAlpha = 1 - 0.82 * s.reveal;

  // How colored a region looks right now: the person's real fills (with their short fade-in), or the celebratory replay.
  const amountOf = (id: number): number => {
    if (s.replay) return replayAmount(s.replay, id, now);
    if (!session.isFilled(id)) return 0;
    const started = s.fills.get(id);
    return started === undefined ? 1 : easeOut(Math.min(1, Math.max(0, (now - started) / FILL_MS)));
  };
  const amounts = new Float32Array(page.regions.length);

  for (const region of page.regions) {
    const path = pathFor(page, region.id);
    const amount = amountOf(region.id);
    amounts[region.id - 1] = amount;
    const lit = highlight && !s.replay && amount === 0 && region.paletteId === selected;
    // Paper first: a region painted over earlier ones must hide them until it is coloured.
    ctx.fillStyle = paper;
    ctx.fill(path);
    if (amount > 0) {
      ctx.globalAlpha = amount;
      ctx.fillStyle = colors.get(region.paletteId)!;
      ctx.fill(path);
      ctx.globalAlpha = 1;
    } else if (lit) {
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = colors.get(region.paletteId)!;
      ctx.fill(path);
      ctx.globalAlpha = 1;
    }
    const pulse = s.pulses.get(region.id);
    if (pulse !== undefined) {
      const p = Math.min(1, Math.max(0, (now - pulse) / PULSE_MS));
      ctx.globalAlpha = 0.34 * Math.sin(Math.PI * p);
      ctx.fillStyle = s.mono ? "#6f6f6f" : "#e0a63c";
      ctx.fill(path);
      ctx.globalAlpha = 1;
    }
    if (amount > 0) {
      // A coloured region has no outline: its edge is stroked in its own colour so neighbouring
      // fills meet without a hairline of paper showing through.
      ctx.globalAlpha = amount;
      ctx.strokeStyle = colors.get(region.paletteId)!;
      ctx.lineWidth = 1.3 / scale;
      ctx.stroke(path);
      ctx.globalAlpha = 1;
    }
  }

  // Outlines come last so an uncoloured region keeps a crisp edge even beside a coloured one; the line fades as the colour arrives.
  ctx.strokeStyle = ink;
  for (const region of page.regions) {
    const amount = amounts[region.id - 1]!;
    const alpha = outlineAlpha * (1 - amount);
    if (alpha <= 0.01) continue;
    const lit = highlight && !s.replay && amount === 0 && region.paletteId === selected;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = (lit ? 2.2 : 1.3) / scale;
    ctx.stroke(pathFor(page, region.id));
  }
  ctx.globalAlpha = 1;

  // A soft ring spreading from where a region was filled, kept inside that region
  for (const r of s.ripples) {
    // `now` is the frame's timestamp, which can be a hair earlier than a tap made during that same frame.
    const p = Math.min(1, Math.max(0, (now - r.t0) / RIPPLE_MS));
    const region = page.regions[r.regionId - 1]!;
    ctx.save();
    ctx.clip(pathFor(page, r.regionId));
    ctx.globalAlpha = 0.5 * (1 - p);
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(r.x, r.y, easeOut(p) * (Math.max(region.bbox.width, region.bbox.height) * 0.75 + 12), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  // Numbers: drawn in screen space so they stay legible, sized to the room each region has at this zoom
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const numbers = new Map(shades(page.palette, !!s.mono).map((c) => [c.id, c.number]));
  for (const region of page.regions) {
    if (amounts[region.id - 1]! > 0) continue;
    const label = String(numbers.get(region.paletteId) ?? region.paletteId);
    const room = region.clearance * scale;
    const px = Math.min(18, room * 1.3, (room * 2.4) / label.length);
    if (px < 7.5) continue;
    const at = imageToScreen(vp, region.labelPosition.x, region.labelPosition.y);
    if (at.x < -20 || at.y < -20 || at.x > size.width + 20 || at.y > size.height + 20) continue;
    const lit = highlight && !s.replay && region.paletteId === selected;
    ctx.font = `${lit ? 700 : 600} ${px.toFixed(1)}px ui-rounded, "SF Pro Rounded", system-ui, sans-serif`;
    ctx.fillStyle = ink;
    ctx.globalAlpha = lit ? 1 : 0.78;
    ctx.fillText(label, at.x, at.y + px * 0.04);
  }
  ctx.globalAlpha = 1;
  if (s.shimmer) drawShimmer(ctx, { x: tl.x, y: tl.y, width: page.width * scale, height: page.height * scale }, s.shimmer);
  if (s.particles?.length) drawParticles(ctx, s.particles, now);
}
