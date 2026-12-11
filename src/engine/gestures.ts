import type { PinchState } from "./viewport";

export interface GestureHandlers {
  onTap(x: number, y: number): void;
  onDoubleTap(x: number, y: number): void;
  onPan(dx: number, dy: number): void;
  onPinch(prev: PinchState, next: PinchState): void;
}

export interface GestureOptions {
  /** Movement (CSS px) before a touch or pen press becomes a pan instead of a tap. */
  touchSlop: number;
  mouseSlop: number;
  /** A press held longer than this is not a tap. */
  tapMaxMs: number;
  doubleTapMs: number;
  doubleTapDistance: number;
}

const DEFAULTS: GestureOptions = { touchSlop: 10, mouseSlop: 4, tapMaxMs: 500, doubleTapMs: 320, doubleTapDistance: 40 };

interface Tracked {
  x: number;
  y: number;
  startX: number;
  startY: number;
  startT: number;
  slop: number;
}

/**
 * Turns pointer events into taps, pans, pinches and double-taps. No DOM: feed it pointer positions.
 *
 * The rule that keeps coloring safe: a tap fires only when a single finger lifts having barely moved. Once a gesture has
 * involved a second finger, or has moved beyond the slop, it can never become a tap, however it ends.
 */
export class GestureRecognizer {
  private readonly o: GestureOptions;
  private readonly pointers = new Map<number, Tracked>();
  private tainted = false;
  private panning = false;
  private pinchIds: [number, number] | null = null;
  private pinchPrev: PinchState | null = null;
  private lastTap: { x: number; y: number; t: number } | null = null;

  private readonly h: GestureHandlers;

  constructor(handlers: GestureHandlers, options: Partial<GestureOptions> = {}) {
    this.h = handlers;
    this.o = { ...DEFAULTS, ...options };
  }

  /** True while a pan or pinch is in progress or a multi-finger gesture has not fully ended. */
  get active(): boolean {
    return this.tainted;
  }

  pointerDown(id: number, x: number, y: number, t: number, kind: string = "touch"): void {
    if (this.pointers.size === 0) {
      this.tainted = false;
      this.panning = false;
    }
    this.pointers.set(id, { x, y, startX: x, startY: y, startT: t, slop: kind === "mouse" ? this.o.mouseSlop : this.o.touchSlop });
    if (this.pointers.size >= 2) {
      this.tainted = true;
      this.lastTap = null;
      if (!this.pinchIds) {
        const [a, b] = [...this.pointers.keys()];
        this.pinchIds = [a!, b!];
        this.pinchPrev = this.metrics();
      }
    }
  }

  pointerMove(id: number, x: number, y: number, _t: number): void {
    const p = this.pointers.get(id);
    if (!p) return;
    const dx = x - p.x;
    const dy = y - p.y;
    p.x = x;
    p.y = y;
    if (this.pinchIds && this.pinchIds.includes(id)) {
      const next = this.metrics();
      if (this.pinchPrev && next) this.h.onPinch(this.pinchPrev, next);
      this.pinchPrev = next;
      return;
    }
    if (this.pointers.size !== 1) return;
    if (!this.panning) {
      if (Math.hypot(x - p.startX, y - p.startY) <= p.slop) return;
      this.panning = true;
      this.tainted = true;
      this.lastTap = null;
      // Carry the distance already travelled so the page doesn't lurch when the pan starts.
      this.h.onPan(x - p.startX, y - p.startY);
      return;
    }
    this.h.onPan(dx, dy);
  }

  pointerUp(id: number, x: number, y: number, t: number): void {
    const p = this.pointers.get(id);
    if (!p) return;
    this.pointers.delete(id);
    if (this.pinchIds && this.pinchIds.includes(id)) {
      this.pinchIds = null;
      this.pinchPrev = null;
      // One finger may remain: let it keep panning from where it is, never tap.
      this.panning = this.pointers.size > 0;
    }
    if (this.pointers.size > 0) return;
    const wasTainted = this.tainted;
    this.tainted = false;
    this.panning = false;
    if (wasTainted || t - p.startT > this.o.tapMaxMs) return;
    if (Math.hypot(x - p.startX, y - p.startY) > p.slop) return;
    const prev = this.lastTap;
    if (prev && t - prev.t <= this.o.doubleTapMs && Math.hypot(x - prev.x, y - prev.y) <= this.o.doubleTapDistance) {
      this.lastTap = null;
      this.h.onDoubleTap(x, y);
      return;
    }
    this.lastTap = { x, y, t };
    this.h.onTap(x, y);
  }

  pointerCancel(id: number): void {
    this.pointers.delete(id);
    if (this.pinchIds && this.pinchIds.includes(id)) {
      this.pinchIds = null;
      this.pinchPrev = null;
    }
    if (this.pointers.size === 0) {
      this.tainted = false;
      this.panning = false;
    }
  }

  private metrics(): PinchState | null {
    if (!this.pinchIds) return null;
    const a = this.pointers.get(this.pinchIds[0]);
    const b = this.pointers.get(this.pinchIds[1]);
    if (!a || !b) return null;
    return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, dist: Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1) };
  }
}

export interface TouchPoint {
  id: number;
  x: number;
  y: number;
}

/**
 * Feeds a recognizer from touch events (React Native, DOM TouchEvent), which report lists of fingers rather than one
 * pointer at a time. `touches` is every finger on the screen, `changed` the ones this event is about. A finger that
 * lifts is reported once, often while others stay down, so every kind of event has to be passed on: a missed lift
 * leaves a finger "down" for good and no later press can be a tap.
 */
export class TouchFeed {
  private readonly down = new Map<number, TouchPoint>();
  private readonly recognizer: GestureRecognizer;

  constructor(recognizer: GestureRecognizer) {
    this.recognizer = recognizer;
  }

  /** New fingers. Only these are followed, not ones already resting elsewhere on the screen. */
  start(changed: readonly TouchPoint[], t: number): void {
    for (const p of changed) {
      if (this.down.has(p.id)) continue;
      this.down.set(p.id, p);
      this.recognizer.pointerDown(p.id, p.x, p.y, t);
    }
  }

  move(touches: readonly TouchPoint[], t: number): void {
    for (const p of touches) {
      if (!this.down.has(p.id)) continue;
      this.down.set(p.id, p);
      this.recognizer.pointerMove(p.id, p.x, p.y, t);
    }
    // Safety net: a finger no longer reported has gone without saying so. Forget it, and never count it as a tap.
    const present = new Set(touches.map((p) => p.id));
    for (const id of [...this.down.keys()]) if (!present.has(id)) this.cancelOne(id);
  }

  end(changed: readonly TouchPoint[], t: number): void {
    for (const p of changed) if (this.down.delete(p.id)) this.recognizer.pointerUp(p.id, p.x, p.y, t);
  }

  cancel(): void {
    for (const id of [...this.down.keys()]) this.cancelOne(id);
  }

  private cancelOne(id: number): void {
    this.down.delete(id);
    this.recognizer.pointerCancel(id);
  }
}
