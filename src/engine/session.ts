import type { ColoringPage, ColoringRegion } from "./types";

/** How many fills can be undone. Older ones simply stay filled. */
export const HISTORY_LIMIT = 300;

export interface Settings {
  /** When a color's last region is filled, move on to the next color that still has regions. */
  autoAdvance: boolean;
  /** Tapping any region picks its color and fills it, so the right color never has to be chosen first. */
  autoSelect: boolean;
  /** Tint every unfilled region of the selected color. */
  highlight: boolean;
}

export const DEFAULT_SETTINGS: Settings = { autoAdvance: true, autoSelect: false, highlight: true };

/** What is stored for a page: small, versioned, and made only of ids so it can be validated against the page. */
export interface SavedProgress {
  v: 1;
  pageId: string;
  filled: number[];
  selectedColorId: number | null;
  undo: number[];
  redo: number[];
  completedAt: string | null;
  updatedAt: string;
}

export type TapResult =
  | { kind: "none" }
  | { kind: "already"; regionId: number }
  | { kind: "wrong"; regionId: number; correctColorId: number }
  /** A gate (setGate) said no: e.g. it is the other player's turn. Nothing changed. */
  | { kind: "blocked"; regionId: number }
  | { kind: "filled"; regionId: number; colorId: number; autoSelected: boolean; completedColor: boolean; completedPage: boolean };

/** All coloring state and rules. No DOM, no storage, no network: the UI and persistence observe it. */
export class ColoringSession {
  readonly settings: Settings;
  private readonly filled = new Set<number>();
  private undoStack: number[] = [];
  private redoStack: number[] = [];
  private selected: number | null = null;
  /** The selection is someone's doing (picked, restored or colored with), not just where the picture started. */
  private chosen = false;
  /** Palette ids in the order their numbers are shown: "the next color" means the next number. */
  private order: number[] = [];
  private completed: string | null = null;
  private readonly byId = new Map<number, ColoringRegion>();
  private readonly left = new Map<number, number>();
  private readonly listeners = new Set<() => void>();
  private ticks = 0;
  private gate: ((region: ColoringRegion) => boolean) | null = null;

  readonly page: ColoringPage;
  private readonly now: () => string;

  constructor(page: ColoringPage, saved?: SavedProgress | null, settings?: Partial<Settings>, now: () => string = () => new Date().toISOString()) {
    this.page = page;
    this.now = now;
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
    for (const r of page.regions) this.byId.set(r.id, r);
    for (const c of page.palette) this.left.set(c.id, c.totalRegions);
    this.order = page.palette.map((c) => c.id);
    if (saved && saved.v === 1 && saved.pageId === page.id) this.restore(saved);
    if (this.selected === null || !this.left.has(this.selected)) this.selected = this.firstColorWithRegions();
  }

  // ---- reading

  /** Changes whenever anything observable changes: the snapshot for `useSyncExternalStore`. */
  get version(): number {
    return this.ticks;
  }
  get selectedColorId(): number | null {
    return this.selected;
  }
  get completedAt(): string | null {
    return this.completed;
  }
  get isComplete(): boolean {
    return this.filled.size === this.page.regions.length;
  }
  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }
  isFilled(regionId: number): boolean {
    return this.filled.has(regionId);
  }
  region(regionId: number): ColoringRegion | undefined {
    return this.byId.get(regionId);
  }
  remaining(colorId: number): number {
    return this.left.get(colorId) ?? 0;
  }
  remainingRegions(colorId: number): ColoringRegion[] {
    return this.page.regions.filter((r) => r.paletteId === colorId && !this.filled.has(r.id));
  }
  progress(): { done: number; total: number; fraction: number } {
    const total = this.page.regions.length;
    return { done: this.filled.size, total, fraction: total ? this.filled.size / total : 1 };
  }

  // ---- changing

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * The order the color key is numbered in. Black and grey numbers the shades from dark to light, which is not the
   * palette's own order. Until a color has been chosen, the selection moves to number 1 of the new order.
   */
  setNumberOrder(ids: readonly number[]): void {
    this.order = ids.filter((id) => this.left.has(id));
    const first = this.firstColorWithRegions();
    if (this.chosen || first === this.selected) return;
    this.selected = first;
    this.emit();
  }

  selectColor(colorId: number): void {
    if (!this.left.has(colorId)) return;
    this.chosen = true;
    if (colorId === this.selected) return;
    this.selected = colorId;
    this.emit();
  }

  setSettings(patch: Partial<Settings>): void {
    Object.assign(this.settings, patch);
    this.emit();
  }

  /**
   * Decides whether a fill may happen at all (playing with a friend: only on your turn, at most a turn's worth). Applies
   * to taps and redo; undo is always allowed. Null removes it.
   */
  setGate(gate: ((region: ColoringRegion) => boolean) | null): void {
    this.gate = gate;
  }

  /** A tap on the page. `regionId` is whatever hit testing found there (or null for the margin). Safe to repeat. */
  tapRegion(regionId: number | null): TapResult {
    const region = regionId === null ? undefined : this.byId.get(regionId);
    if (!region) return { kind: "none" };
    if (this.filled.has(region.id)) return { kind: "already", regionId: region.id };
    if (this.gate && !this.gate(region)) return { kind: "blocked", regionId: region.id };
    let autoSelected = false;
    if (this.settings.autoSelect && this.selected !== region.paletteId) {
      this.selected = region.paletteId;
      autoSelected = true;
    }
    if (this.selected !== region.paletteId) return { kind: "wrong", regionId: region.id, correctColorId: region.paletteId };

    this.chosen = true;
    this.fill(region);
    this.undoStack.push(region.id);
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    const completedColor = this.remaining(region.paletteId) === 0;
    const completedPage = this.isComplete;
    if (completedPage) this.completed = this.now();
    else if (completedColor && this.settings.autoAdvance) this.selected = this.nextColorWithRegions(region.paletteId) ?? this.selected;
    this.emit();
    return { kind: "filled", regionId: region.id, colorId: region.paletteId, autoSelected, completedColor, completedPage };
  }

  /** Undoes the latest fill and selects its color, so the next tap puts it back or fills something else. Returns the region. */
  undo(): number | null {
    const id = this.undoStack.pop();
    if (id === undefined) return null;
    const region = this.byId.get(id)!;
    this.filled.delete(id);
    this.left.set(region.paletteId, this.remaining(region.paletteId) + 1);
    this.redoStack.push(id);
    this.selected = region.paletteId;
    this.completed = null;
    this.emit();
    return id;
  }

  redo(): number | null {
    const id = this.redoStack.pop();
    if (id === undefined) return null;
    const region = this.byId.get(id)!;
    if (this.gate && !this.gate(region)) return (this.redoStack.push(id), null);
    this.fill(region);
    this.undoStack.push(id);
    this.selected = region.paletteId;
    if (this.isComplete) this.completed = this.now();
    this.emit();
    return id;
  }

  /** Clears the page to start again. */
  reset(): void {
    this.filled.clear();
    this.undoStack = [];
    this.redoStack = [];
    this.completed = null;
    this.chosen = false;
    for (const c of this.page.palette) this.left.set(c.id, c.totalRegions);
    this.selected = this.firstColorWithRegions();
    this.emit();
  }

  snapshot(): SavedProgress {
    return {
      v: 1,
      pageId: this.page.id,
      filled: [...this.filled],
      selectedColorId: this.selected,
      undo: [...this.undoStack],
      redo: [...this.redoStack],
      completedAt: this.completed,
      updatedAt: this.now(),
    };
  }

  // ---- internals

  private fill(region: ColoringRegion): void {
    this.filled.add(region.id);
    this.left.set(region.paletteId, this.remaining(region.paletteId) - 1);
  }

  private emit(): void {
    this.ticks++;
    for (const l of [...this.listeners]) l();
  }

  private firstColorWithRegions(): number | null {
    return this.order.find((id) => this.remaining(id) > 0) ?? this.order[0] ?? null;
  }

  private nextColorWithRegions(after: number): number | null {
    const start = this.order.indexOf(after);
    for (let i = 1; i <= this.order.length; i++) {
      const id = this.order[(start + i) % this.order.length]!;
      if (this.remaining(id) > 0) return id;
    }
    return null;
  }

  /** Accepts only what is consistent with this page; anything else is dropped rather than trusted. */
  private restore(saved: SavedProgress): void {
    const ids = Array.isArray(saved.filled) ? saved.filled : [];
    for (const id of ids) {
      const region = Number.isInteger(id) ? this.byId.get(id) : undefined;
      if (region && !this.filled.has(id)) this.fill(region);
    }
    const arr = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n)) : []);
    this.undoStack = arr(saved.undo).filter((id) => this.filled.has(id)).slice(-HISTORY_LIMIT);
    this.redoStack = arr(saved.redo).filter((id) => this.byId.has(id) && !this.filled.has(id));
    if (typeof saved.selectedColorId === "number" && this.left.has(saved.selectedColorId)) {
      this.selected = saved.selectedColorId;
      this.chosen = true;
    }
    this.completed = this.isComplete ? (typeof saved.completedAt === "string" ? saved.completedAt : this.now()) : null;
  }
}
