import { GestureRecognizer } from "../engine/gestures.js";
import { RegionIndex } from "../engine/geometry.js";
import type { ColoringSession, TapResult } from "../engine/session.js";
import {
  applyPinch,
  clampViewport,
  fitScale,
  fitViewport,
  focusOn,
  imageToScreen,
  pan,
  screenToImage,
  zoomAt,
  zoomPreset,
  type Viewport,
} from "../engine/viewport.js";
import { shownColors, type LayerView } from "./layers.js";
import { monoPalette } from "./mono.js";
import { REVEAL_MS, drawPage, isAnimating, prune, type RenderState } from "./render.js";
import { burst, buildReplay, liveParticles, mulberry32, replayDone, takeAppeared, twinkle, type Particle, type Replay } from "./celebrate.js";

const SHIMMER_MS = 1500;

export interface SavedView {
  /** Zoom as a multiple of the fit scale. */
  zoom: number;
  /** The image point at the centre of the screen. */
  cx: number;
  cy: number;
}

export interface ControllerHooks {
  onTap(result: TapResult): void;
  onViewChange(): void;
  /** The finish animation began or ended (it can also be skipped with a tap). */
  onCelebration?(phase: "start" | "end"): void;
}

/**
 * Owns the canvas: sizing, the viewport, pointer input, animation and drawing. All rules live in the engine; this only
 * translates between the screen and it.
 */
export class CanvasController {
  viewport: Viewport = { scale: 1, tx: 0, ty: 0 };
  private size = { width: 0, height: 0 };
  private dpr = 1;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly index: RegionIndex;
  private readonly gestures: GestureRecognizer;
  private readonly state: Pick<RenderState, "fills" | "pulses" | "ripples" | "reveal" | "replay" | "particles" | "shimmer"> = { fills: new Map(), pulses: new Map(), ripples: [], reveal: 0, replay: null, particles: [], shimmer: 0 };
  private shimmerStart = 0;
  private mono = false;
  private view: LayerView | null = null;
  private rng = mulberry32(20240601);
  private raf = 0;
  private tween: { from: Viewport; to: Viewport; t0: number; ms: number } | null = null;
  private wasComplete: boolean;
  private revealStart = 0;
  private pendingView: SavedView | null;
  private sized = false;
  private lastTapRegion: number | null = null;
  private readonly cleanups: Array<() => void> = [];
  private readonly canvas: HTMLCanvasElement;
  private readonly session: ColoringSession;
  private readonly hooks: ControllerHooks;

  constructor(canvas: HTMLCanvasElement, session: ColoringSession, hooks: ControllerHooks, savedView: SavedView | null) {
    this.canvas = canvas;
    this.session = session;
    this.hooks = hooks;
    this.ctx = canvas.getContext("2d")!;
    this.index = new RegionIndex(session.page.regions);
    this.pendingView = savedView;
    this.wasComplete = session.isComplete;
    this.state.reveal = session.isComplete ? 1 : 0;

    this.gestures = new GestureRecognizer({
      onTap: (x, y) => this.tap(x, y),
      onDoubleTap: (x, y) => {
        // Quick taps on different regions are just fast coloring. Only a second tap on the same spot means "zoom".
        const p = screenToImage(this.viewport, x, y);
        if (this.index.hitTest(p.x, p.y) !== this.lastTapRegion) this.tap(x, y);
        else this.moveTo(zoomPreset(this.viewport, x, y, this.size, this.content), 220);
      },
      onPan: (dx, dy) => this.set(pan(this.viewport, dx, dy, this.size, this.content)),
      onPinch: (a, b) => this.set(applyPinch(this.viewport, a, b, this.size, this.content)),
    });

    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      canvas.addEventListener(type, fn as EventListener, opts);
      this.cleanups.push(() => canvas.removeEventListener(type, fn as EventListener));
    };
    const local = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    on("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      this.tween = null;
      if (this.state.replay) this.finishCelebration(performance.now());
      canvas.setPointerCapture(e.pointerId);
      const p = local(e);
      this.gestures.pointerDown(e.pointerId, p.x, p.y, e.timeStamp, e.pointerType);
    });
    on("pointermove", (e) => {
      const p = local(e);
      this.gestures.pointerMove(e.pointerId, p.x, p.y, e.timeStamp);
    });
    on("pointerup", (e) => {
      const p = local(e);
      this.gestures.pointerUp(e.pointerId, p.x, p.y, e.timeStamp);
    });
    on("pointercancel", (e) => this.gestures.pointerCancel(e.pointerId));
    on("contextmenu", (e) => e.preventDefault());
    on(
      "wheel",
      (e) => {
        e.preventDefault();
        this.tween = null;
        const r = canvas.getBoundingClientRect();
        // Pinch on a trackpad arrives as ctrl+wheel with small deltas; a mouse wheel arrives in big steps.
        const k = e.ctrlKey ? 0.01 : 0.0018;
        this.set(zoomAt(this.viewport, e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * k), this.size, this.content));
      },
      { passive: false },
    );
    const unsub = session.subscribe(() => this.onSession());
    this.cleanups.push(unsub);

    const ro = new ResizeObserver(() => this.resize());
    ro.observe(canvas);
    this.cleanups.push(() => ro.disconnect());
    this.resize();
  }

  private get content() {
    return { width: this.session.page.width, height: this.session.page.height };
  }

  /** Where the number-bearing view is now, for saving. */
  getSavedView(): SavedView {
    const c = screenToImage(this.viewport, this.size.width / 2, this.size.height / 2);
    return { zoom: this.viewport.scale / fitScale(this.size, this.content), cx: c.x, cy: c.y };
  }

  /** Where a region is on screen right now (used by tests and the debug hook). */
  regionScreenPoint(id: number): { x: number; y: number } {
    const r = this.session.region(id)!;
    return imageToScreen(this.viewport, r.labelPosition.x, r.labelPosition.y);
  }

  /** Show the picture in black and white, or in color. */
  setMono(mono: boolean): void {
    this.mono = mono;
    this.requestRender();
  }

  /** Look at the picture one shade at a time (null: back to coloring). While looking, taps don't color. */
  setLayers(view: LayerView | null): void {
    if (view && this.state.replay) this.finishCelebration(performance.now());
    if (view) (this.state.particles = []), (this.shimmerStart = 0);
    this.view = view;
    this.requestRender();
  }

  private get palette() {
    return this.mono ? monoPalette(this.session.page.palette) : this.session.page.palette;
  }

  fit(): void {
    this.moveTo(fitViewport(this.size, this.content), 260);
  }

  /** Brings a region into the middle of the screen, zoomed enough to tap it comfortably. */
  zoomToRegion(id: number): void {
    const r = this.session.region(id);
    if (!r) return;
    const grown = { x: r.labelPosition.x - 30, y: r.labelPosition.y - 30, width: 60, height: 60 };
    this.moveTo(focusOn(Math.max(r.bbox.width, r.bbox.height) < 60 ? grown : r.bbox, this.size, this.content, 0.45), 380);
  }

  /** The nearest remaining region of the selected color to the middle of the screen. */
  findRemaining(): number | null {
    const colorId = this.session.selectedColorId;
    if (colorId === null) return null;
    const mid = screenToImage(this.viewport, this.size.width / 2, this.size.height / 2);
    let best: { id: number; d: number } | null = null;
    for (const r of this.session.remainingRegions(colorId)) {
      const d = Math.hypot(r.labelPosition.x - mid.x, r.labelPosition.y - mid.y);
      if (!best || d < best.d) best = { id: r.id, d };
    }
    return best?.id ?? null;
  }

  get isCelebrating(): boolean {
    return this.state.replay !== null;
  }

  /**
   * The finished picture paints itself again, color by color, with sparkles, then a shimmer crosses it. Presentation only:
   * the person's progress is untouched. With reduced motion set, just a brief shimmer.
   */
  celebrate(): void {
    if (!this.session.isComplete) return;
    const now = performance.now();
    this.state.particles = [];
    this.shimmerStart = 0;
    this.fit();
    if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.shimmerStart = now + 200;
      this.hooks.onCelebration?.("start");
      this.hooks.onCelebration?.("end");
    } else {
      this.state.replay = buildReplay(this.session.page, now);
      this.hooks.onCelebration?.("start");
    }
    this.requestRender();
  }

  private finishCelebration(now: number): void {
    if (!this.state.replay) return;
    this.state.replay = null;
    const w = this.size.width;
    const h = this.size.height;
    const colors = this.palette.map((c) => c.hex);
    for (const [fx, fy] of [[0.3, 0.38], [0.7, 0.34], [0.5, 0.55]] as const) this.state.particles = [...(this.state.particles ?? []), ...burst(this.rng, w * fx, h * fy, colors, 34, now)];
    this.shimmerStart = now;
    try {
      navigator.vibrate?.(30);
    } catch {
      /* not supported */
    }
    this.hooks.onCelebration?.("end");
    this.requestRender();
  }

  requestRender(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame((t) => {
      this.raf = 0;
      this.frame(t);
    });
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    for (const c of this.cleanups.splice(0)) c();
  }

  // ---- internals

  private tap(x: number, y: number): void {
    if (this.view) return;
    const p = screenToImage(this.viewport, x, y);
    const hit = this.index.hitTest(p.x, p.y);
    this.lastTapRegion = hit;
    const result = this.session.tapRegion(hit);
    const now = performance.now();
    if (result.kind === "filled") {
      this.state.fills.set(result.regionId, now);
      this.state.ripples.push({ x: p.x, y: p.y, regionId: result.regionId, t0: now });
    } else if (result.kind === "wrong") {
      this.state.pulses.set(result.regionId, now);
    }
    this.hooks.onTap(result);
    this.requestRender();
  }

  private onSession(): void {
    const complete = this.session.isComplete;
    if (complete && !this.wasComplete) {
      this.revealStart = performance.now();
      this.celebrate();
    }
    if (!complete) this.state.reveal = 0;
    this.wasComplete = complete;
    this.requestRender();
  }

  private set(vp: Viewport): void {
    this.viewport = vp;
    this.hooks.onViewChange();
    this.requestRender();
  }

  private moveTo(to: Viewport, ms: number): void {
    this.tween = { from: this.viewport, to, t0: performance.now(), ms };
    this.requestRender();
  }

  private resize(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w === 0 || h === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const hadSize = this.sized;
    const before = hadSize ? this.getSavedView() : null;
    this.size = { width: w, height: h };
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.sized = true;

    const saved = this.pendingView ?? before;
    this.pendingView = null;
    if (saved && Number.isFinite(saved.zoom) && Number.isFinite(saved.cx) && Number.isFinite(saved.cy)) {
      // Keep what the person was looking at when the screen changes shape (rotation, keyboard, split view)
      const scale = fitScale(this.size, this.content) * saved.zoom;
      this.viewport = clampViewport({ scale, tx: w / 2 - saved.cx * scale, ty: h / 2 - saved.cy * scale }, this.size, this.content);
    } else {
      this.viewport = fitViewport(this.size, this.content);
    }
    this.hooks.onViewChange();
    this.requestRender();
  }

  private frame(now: number): void {
    const t = this.tween;
    if (t) {
      const p = Math.min(1, (now - t.t0) / t.ms);
      const e = 1 - Math.pow(1 - p, 3);
      // Interpolate zoom geometrically so it feels even, and the translation to match
      const scale = t.from.scale * Math.pow(t.to.scale / t.from.scale, e);
      this.viewport = { scale, tx: t.from.tx + (t.to.tx - t.from.tx) * e, ty: t.from.ty + (t.to.ty - t.from.ty) * e };
      if (p >= 1) this.tween = null;
      this.hooks.onViewChange();
    }
    const replay: Replay | null = this.state.replay ?? null;
    if (replay) {
      const appeared = takeAppeared(replay, now);
      const stride = Math.max(1, Math.ceil(appeared.length / 4)); // a burst of many regions becomes a few twinkles, not a blizzard
      let spawned: Particle[] = [];
      for (let i = 0; i < appeared.length; i += stride) {
        const region = this.session.region(appeared[i]!);
        if (!region) continue;
        const at = imageToScreen(this.viewport, region.labelPosition.x, region.labelPosition.y);
        if (at.x < 0 || at.y < 0 || at.x > this.size.width || at.y > this.size.height) continue;
        const color = this.palette.find((c) => c.id === region.paletteId)?.hex ?? "#ffffff";
        spawned.push(twinkle(this.rng, at.x, at.y, color, now));
      }
      if (spawned.length) this.state.particles = [...(this.state.particles ?? []), ...spawned];
      if (replayDone(replay, now)) this.finishCelebration(now);
    }
    this.state.shimmer = this.shimmerStart && now >= this.shimmerStart ? (now - this.shimmerStart) / SHIMMER_MS : 0;
    if (this.state.shimmer >= 1) (this.state.shimmer = 0, (this.shimmerStart = 0));
    if (this.state.particles?.length) this.state.particles = liveParticles(this.state.particles as Particle[], now);
    if (this.session.isComplete) this.state.reveal = Math.min(1, this.revealStart ? (now - this.revealStart) / REVEAL_MS : 1);
    drawPage(this.ctx, { page: this.session.page, session: this.session, viewport: this.viewport, size: this.size, dpr: this.dpr, now, mono: this.mono, layers: this.view && { shown: shownColors(this.session.page.palette, this.mono, this.view), lines: this.view.lines }, ...this.state });
    prune(this.state, now);
    if (this.tween || isAnimating(this.state, now) || (this.session.isComplete && this.state.reveal < 1) || this.state.replay || this.state.particles?.length || this.shimmerStart) this.requestRender();
  }
}
