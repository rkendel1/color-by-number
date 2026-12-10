import { ColoringSession, type SavedProgress } from "../engine/session";
import type { ColoringPage } from "../engine/types";
import { fitViewport, imageToScreen } from "../engine/viewport";
import { burst, buildReplay, liveParticles, mulberry32, replayDone, takeAppeared, twinkle, type Particle } from "../ui/celebrate";
import { monoPalette } from "../ui/mono";
import { drawPage } from "../ui/render";

const LOGICAL_WIDTH = 360;
const HOLD_MS = 900;
const SHIMMER_MS = 1500;

/**
 * Records the finished picture painting itself, color by color with sparkles, as a short video (the same animation as
 * "Watch it come to life", drawn offscreen at its own size). Real time: a few seconds. `type` is a container the browser
 * can record (see `pickVideoType`). Aborting stops and discards.
 */
export function renderReplayVideo(page: ColoringPage, options: { type: string; width?: number; fps?: number; mono?: boolean; onProgress?(fraction: number): void; signal?: AbortSignal }): Promise<Blob> {
  const width = options.width ?? 720;
  const size = { width: LOGICAL_WIDTH, height: Math.round((LOGICAL_WIDTH * page.height) / page.width) };
  const dpr = width / LOGICAL_WIDTH;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.round(size.height * dpr);
  const ctx = canvas.getContext("2d")!;
  const saved: SavedProgress = { v: 1, pageId: page.id, filled: page.regions.map((r) => r.id), selectedColorId: null, undo: [], redo: [], completedAt: null, updatedAt: "" };
  const session = new ColoringSession(page, saved, { highlight: false });
  const viewport = fitViewport(size, { width: page.width, height: page.height }, 0);
  const palette = options.mono ? monoPalette(page.palette) : page.palette;
  const colors = palette.map((c) => c.hex);
  const rng = mulberry32(7);
  const replay = buildReplay(page, 0, 450);

  return new Promise((resolve, reject) => {
    const recorder = new MediaRecorder(canvas.captureStream(options.fps ?? 30), { mimeType: options.type, videoBitsPerSecond: 2_500_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
    recorder.onerror = () => reject(new Error("The video could not be recorded."));
    let aborted = false;
    recorder.onstop = () => (aborted ? reject(Object.assign(new Error("cancelled"), { name: "AbortError" })) : resolve(new Blob(chunks, { type: options.type.split(";")[0] })));

    let particles: Particle[] = [];
    let finaleAt = 0;
    let raf = 0;
    const t0 = performance.now();
    const total = replay.t0 + replay.durationMs + SHIMMER_MS * 0.6 + HOLD_MS;

    const stop = () => {
      cancelAnimationFrame(raf);
      if (recorder.state !== "inactive") recorder.stop();
    };
    options.signal?.addEventListener("abort", () => ((aborted = true), stop()));

    const frame = () => {
      const now = performance.now() - t0;
      const replaying = !replayDone(replay, now);
      if (replaying) {
        const appeared = takeAppeared(replay, now);
        const stride = Math.max(1, Math.ceil(appeared.length / 4));
        for (let i = 0; i < appeared.length; i += stride) {
          const region = session.region(appeared[i]!);
          if (!region) continue;
          const at = imageToScreen(viewport, region.labelPosition.x, region.labelPosition.y);
          const color = palette.find((c) => c.id === region.paletteId)?.hex ?? "#ffffff";
          particles.push(twinkle(rng, at.x, at.y, color, now));
        }
      } else if (!finaleAt) {
        finaleAt = now;
        for (const [fx, fy] of [[0.3, 0.38], [0.7, 0.34], [0.5, 0.55]] as const) particles.push(...burst(rng, size.width * fx, size.height * fy, colors, 34, now));
      }
      particles = liveParticles(particles, now);
      drawPage(ctx, {
        page,
        session,
        viewport,
        size,
        dpr,
        now,
        fills: new Map(),
        pulses: new Map(),
        ripples: [],
        reveal: 1,
        mono: options.mono,
        replay: replaying ? replay : null,
        particles,
        shimmer: finaleAt ? Math.min(1, (now - finaleAt) / SHIMMER_MS) : 0,
      });
      options.onProgress?.(Math.min(1, now / total));
      if (now >= total) return stop();
      raf = requestAnimationFrame(frame);
    };
    recorder.start(250);
    raf = requestAnimationFrame(frame);
  });
}
