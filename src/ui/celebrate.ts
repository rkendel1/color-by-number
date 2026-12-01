/**
 * The finish: when a picture is complete it paints itself again, color by color in palette order, with sparkles, then a
 * shimmer of light crosses the page. Everything here is presentation only: it never touches the person's progress.
 *
 * The scheduling and particle maths are plain functions (no DOM, a seeded random source) so they can be tested; the
 * canvas drawing at the bottom is the only part that needs a context.
 */
import type { ColoringPage } from "../engine/types.js";

/** How long a region takes to fade in during the replay. */
export const REPLAY_FADE_MS = 280;

export interface Replay {
  /** When the replay began (performance.now clock). */
  t0: number;
  /** Milliseconds after t0 at which each region starts to appear, indexed by region id - 1. */
  start: Float32Array;
  /** Region ids in the order they appear. */
  order: Int32Array;
  /** Total time until the last region is fully in. */
  durationMs: number;
  /** How many of `order` already had their sparkle (so each frame only spawns for new ones). */
  cursor: number;
}

/**
 * Regions appear one color at a time, in palette order (the numbers on the page), each color sweeping across the page in
 * painting order. Time is shared out so a color with few regions is still a visible beat and a huge one is not endless.
 */
export function buildReplay(page: ColoringPage, now: number, delayMs = 350): Replay {
  const n = page.regions.length;
  const groups = page.palette.map((c) => page.regions.filter((r) => r.paletteId === c.id).map((r) => r.id)).filter((g) => g.length > 0);
  // A calm total: roughly 3 s for a small page, never more than 7 s however large it is.
  const total = Math.max(2800, Math.min(7000, 2200 + n * 6));
  const weight = (g: number[]) => 8 + g.length; // every color gets a beat of its own
  const weightSum = groups.reduce((s, g) => s + weight(g), 0);
  const start = new Float32Array(n);
  const order: number[] = [];
  let at = 0;
  for (const g of groups) {
    const slice = (total * weight(g)) / weightSum;
    // Leave the tail of each slice empty so the next color starts after this one has landed.
    const span = slice * 0.8;
    g.forEach((id, i) => {
      start[id - 1] = at + (g.length === 1 ? 0 : (span * i) / (g.length - 1));
      order.push(id);
    });
    at += slice;
  }
  return { t0: now + delayMs, start, order: Int32Array.from(order), durationMs: at + REPLAY_FADE_MS, cursor: 0 };
}

/** 0 = not shown yet, 1 = fully in. */
export function replayAmount(replay: Replay, regionId: number, now: number): number {
  const t = now - replay.t0 - replay.start[regionId - 1]!;
  if (t <= 0) return 0;
  const p = Math.min(1, t / REPLAY_FADE_MS);
  return 1 - (1 - p) * (1 - p);
}

export const replayDone = (replay: Replay, now: number): boolean => now - replay.t0 >= replay.durationMs;

/** The regions whose appearance moment has been reached since the last call (advances the cursor). Used to place sparkles. */
export function takeAppeared(replay: Replay, now: number): number[] {
  const out: number[] = [];
  const t = now - replay.t0;
  while (replay.cursor < replay.order.length && replay.start[replay.order[replay.cursor]! - 1]! <= t) out.push(replay.order[replay.cursor++]!);
  return out;
}

// ---- particles

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  t0: number;
  life: number;
  size: number;
  color: string;
  kind: "spark" | "confetti";
  spin: number;
  rot: number;
}

/** Small seeded generator so tests (and a replay) are repeatable. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const MAX_PARTICLES = 260;
const GOLD = "#f6c94e";

/** A burst of sparkles and confetti from a point (screen pixels). */
export function burst(rng: () => number, x: number, y: number, colors: readonly string[], count: number, now: number): Particle[] {
  const out: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const angle = rng() * Math.PI * 2;
    const speed = 40 + rng() * 200;
    const confetti = rng() < 0.45;
    out.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 60,
      t0: now,
      life: 700 + rng() * 800,
      size: confetti ? 4 + rng() * 4 : 5 + rng() * 8,
      color: rng() < 0.3 ? GOLD : colors[Math.floor(rng() * colors.length)] ?? GOLD,
      kind: confetti ? "confetti" : "spark",
      spin: (rng() - 0.5) * 12,
      rot: rng() * Math.PI,
    });
  }
  return out;
}

/** A single twinkle that stays put and fades (the sparkle left where a region just appeared). */
export function twinkle(rng: () => number, x: number, y: number, color: string, now: number): Particle {
  return { x, y, vx: 0, vy: -10 - rng() * 14, t0: now, life: 420 + rng() * 280, size: 6 + rng() * 6, color: rng() < 0.5 ? "#ffffff" : color, kind: "spark", spin: 0, rot: 0 };
}

/** Removes expired particles and keeps the list bounded. */
export function liveParticles(list: Particle[], now: number): Particle[] {
  const alive = list.filter((p) => now - p.t0 < p.life);
  return alive.length > MAX_PARTICLES ? alive.slice(alive.length - MAX_PARTICLES) : alive;
}

export const particleProgress = (p: Particle, now: number) => Math.min(1, Math.max(0, (now - p.t0) / p.life));

/** Draws particles in screen space. */
export function drawParticles(ctx: CanvasRenderingContext2D, list: readonly Particle[], now: number): void {
  for (const p of list) {
    const k = particleProgress(p, now);
    if (k >= 1) continue;
    const t = (now - p.t0) / 1000;
    const x = p.x + p.vx * t * (1 - 0.35 * k);
    const y = p.y + p.vy * t + (p.kind === "confetti" ? 260 : 90) * t * t;
    ctx.save();
    ctx.globalAlpha = Math.min(1, (1 - k) * 1.6);
    ctx.translate(x, y);
    ctx.fillStyle = p.color;
    if (p.kind === "confetti") {
      ctx.rotate(p.rot + p.spin * t);
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
    } else {
      // A four-point sparkle that swells and shrinks.
      const s = p.size * (0.4 + 0.9 * Math.sin(Math.PI * Math.min(1, k * 1.15)));
      ctx.rotate(Math.PI / 4 * (k > 0.5 ? 1 : 0));
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.quadraticCurveTo(s * 0.12, -s * 0.12, s, 0);
      ctx.quadraticCurveTo(s * 0.12, s * 0.12, 0, s);
      ctx.quadraticCurveTo(-s * 0.12, s * 0.12, -s, 0);
      ctx.quadraticCurveTo(-s * 0.12, -s * 0.12, 0, -s);
      ctx.fill();
    }
    ctx.restore();
  }
}

/** A band of light that crosses the page once. `k` runs 0..1; the rectangle is the paper in screen pixels. */
export function drawShimmer(ctx: CanvasRenderingContext2D, rect: { x: number; y: number; width: number; height: number }, k: number): void {
  if (k <= 0 || k >= 1) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.clip();
  const span = rect.width + rect.height;
  const centre = -0.2 * span + k * 1.4 * span;
  const g = ctx.createLinearGradient(rect.x + centre - span * 0.12, rect.y, rect.x + centre + span * 0.12 - rect.height * 0.4, rect.y + rect.height * 0.4);
  g.addColorStop(0, "rgba(255,255,255,0)");
  g.addColorStop(0.5, `rgba(255,255,255,${0.5 * Math.sin(Math.PI * k)})`);
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
}
