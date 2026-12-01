// Browser-side measurements: how badly does a conversion disturb a page that is animating, inline vs in a worker?
import { convertInWorker } from "/src/conversion/client.ts";
import { decodeImage } from "/src/conversion/decode.ts";
import { convert } from "/src/conversion/engine.ts";
import { checksum } from "/src/conversion/hash.ts";
import { fixture, largeImage } from "/src/conversion/fixtures/synthetic.ts";
import type { Complexity, ImageSource } from "/src/conversion/types.ts";

function image(kind: string): ImageSource {
  if (kind.startsWith("large")) {
    const [w, h] = kind.slice(5).split("x").map(Number);
    return largeImage(w!, h!);
  }
  return fixture(kind).image;
}

async function frames<T>(work: () => Promise<T>): Promise<{ result: T; ms: number; gaps: number[] }> {
  const gaps: number[] = [];
  let last = performance.now();
  let running = true;
  const spin = document.getElementById("spin")!;
  const tick = () => {
    // When the callback actually ran, not the frame's nominal time: a blocked main thread must show as a long gap.
    const t = performance.now();
    gaps.push(t - last);
    last = t;
    spin.style.transform = `translateX(${(t / 4) % 300}px)`;
    if (running) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  await new Promise((r) => setTimeout(r, 300));
  const from = gaps.length;
  const t0 = performance.now();
  const result = await work();
  const ms = performance.now() - t0;
  running = false;
  await new Promise((r) => setTimeout(r, 50));
  // Frame gaps from the moment the work began (the first one after it includes any blocking).
  return { result, ms, gaps: gaps.slice(from, from + Math.max(2, Math.ceil(ms / 16) + 2)) };
}

(window as unknown as Record<string, unknown>).runJank = async (kind: string, complexity: Complexity, mode: "inline" | "worker", yields = true) => {
  const img = image(kind);
  const { result, ms, gaps } = await frames(() => (mode === "worker" ? convertInWorker({ image: img, complexity }) : convert({ image: img, complexity }, { yieldToEventLoop: yields })));
  const sorted = [...gaps].sort((a, b) => a - b);
  return {
    kind, complexity, mode, yields, totalMs: Math.round(ms), frames: gaps.length,
    medianGapMs: Math.round(sorted[sorted.length >> 1]! * 10) / 10,
    p95GapMs: Math.round(sorted[Math.floor(sorted.length * 0.95)]! * 10) / 10,
    maxGapMs: Math.round(Math.max(...gaps) * 10) / 10,
    framesOver50ms: gaps.filter((g) => g > 50).length,
    docChecksum: checksum(new TextEncoder().encode(JSON.stringify(result.document))),
    geometryChecksum: result.document.assets.geometry.checksum,
  };
};

(window as unknown as Record<string, unknown>).decodeCheck = async (pngDataUrl: string) => {
  const blob = await (await fetch(pngDataUrl)).blob();
  const img = await decodeImage(blob);
  let bad: string | null = null;
  try { await decodeImage(new Blob(["not an image"])); } catch (e: any) { bad = `${e.code}/${e.stage}`; }
  return { width: img.width, height: img.height, checksum: checksum(img.data, 4), badFile: bad };
};
