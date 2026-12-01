/**
 * "Beat the clock": an optional, gentle countdown for one picture. It is a game, not a test: running out of time costs
 * nothing (the clock just shows how far over you are and you keep coloring), and finishing earns 1-3 stars by how much
 * time was left. All the rules live here with no DOM, no timers and no storage, so they can be tested exactly; the UI
 * feeds it elapsed time and the storage layer saves its state.
 */

export type Pace = "relaxed" | "steady" | "quick";

/** Seconds allowed per region at each pace. */
export const PACE_SECONDS: Record<Pace, number> = { relaxed: 6, steady: 4, quick: 2.5 };
export const PACE_LABEL: Record<Pace, string> = { relaxed: "Relaxed", steady: "Steady", quick: "Quick" };
/** Time added whenever a color is finished: finishing a color is a small win. */
export const COLOR_BONUS_MS = 4000;
const MIN_BUDGET_S = 60;
const MAX_BUDGET_S = 3600;

/** The time allowed for a page of `regions` regions at a pace, in whole 5-second steps, never under a minute or over an hour. */
export function budgetMsFor(regions: number, pace: Pace): number {
  const seconds = Math.round((regions * PACE_SECONDS[pace]) / 5) * 5;
  return Math.max(MIN_BUDGET_S, Math.min(MAX_BUDGET_S, seconds)) * 1000;
}

export interface CountdownResult {
  /** Time the picture took, counting only time spent coloring. */
  elapsedMs: number;
  /** Time left on the clock when the last region was colored (0 if it had run out). */
  remainingMs: number;
  budgetMs: number;
  stars: 1 | 2 | 3;
}

/** What is stored for a picture's challenge (versioned, validated on load). */
export interface CountdownState {
  v: 1;
  pace: Pace;
  budgetMs: number;
  remainingMs: number;
  /** Time spent so far (also what is counted after the clock reaches zero). */
  elapsedMs: number;
  bonusMs: number;
  /** The clock only starts on the first colored region, so opening the picture never costs time. */
  started: boolean;
  result: CountdownResult | null;
}

export const starsFor = (remainingMs: number, budgetMs: number): 1 | 2 | 3 => (remainingMs >= budgetMs * 0.5 ? 3 : remainingMs >= budgetMs * 0.2 ? 2 : 1);

export class Countdown {
  private s: CountdownState;

  constructor(state: CountdownState) {
    this.s = { ...state, result: state.result ? { ...state.result } : null };
  }

  static start(regions: number, pace: Pace): Countdown {
    const budgetMs = budgetMsFor(regions, pace);
    return new Countdown({ v: 1, pace, budgetMs, remainingMs: budgetMs, elapsedMs: 0, bonusMs: 0, started: false, result: null });
  }

  get state(): Readonly<CountdownState> {
    return this.s;
  }
  get running(): boolean {
    return this.s.started && this.s.result === null;
  }
  get finished(): boolean {
    return this.s.result !== null;
  }
  /** True once the allowed time is used up (the game goes on, quietly). */
  get timeUp(): boolean {
    return this.s.started && this.s.remainingMs <= 0;
  }
  /** How far past zero, in ms (0 while there is time left). */
  get overMs(): number {
    return Math.max(0, this.s.elapsedMs - (this.s.budgetMs + this.s.bonusMs));
  }

  /** The first colored region starts the clock. */
  begin(): void {
    if (this.s.result === null) this.s.started = true;
  }

  /** Time passed while the person was coloring. Ignored before the clock starts and after the picture is finished. */
  tick(ms: number): void {
    if (!this.running || !(ms > 0)) return;
    this.s.elapsedMs += ms;
    this.s.remainingMs = Math.max(0, this.s.remainingMs - ms);
  }

  /** A finished color adds a few seconds. */
  bonus(ms = COLOR_BONUS_MS): void {
    if (!this.running) return;
    this.s.bonusMs += ms;
    this.s.remainingMs += ms;
  }

  /** The last region was colored. */
  finish(): CountdownResult {
    if (this.s.result) return this.s.result;
    this.s.started = true;
    const result: CountdownResult = { elapsedMs: this.s.elapsedMs, remainingMs: this.s.remainingMs, budgetMs: this.s.budgetMs + this.s.bonusMs, stars: starsFor(this.s.remainingMs, this.s.budgetMs + this.s.bonusMs) };
    this.s.result = result;
    return result;
  }

  /** The person undid the last fill of a finished picture: the clock opens again (the result is not kept). */
  reopen(): void {
    this.s.result = null;
  }
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** Reads stored state; anything that does not make sense is refused (the picture simply has no challenge). */
export function parseCountdown(raw: unknown): Countdown | null {
  const r = raw as Partial<CountdownState> | null | undefined;
  if (!r || r.v !== 1 || !(r.pace && r.pace in PACE_SECONDS) || !isNum(r.budgetMs) || !isNum(r.remainingMs) || !isNum(r.elapsedMs) || !isNum(r.bonusMs) || typeof r.started !== "boolean") return null;
  let result: CountdownResult | null = null;
  if (r.result) {
    const x = r.result;
    if (!isNum(x.elapsedMs) || !isNum(x.remainingMs) || !isNum(x.budgetMs) || ![1, 2, 3].includes(x.stars as number)) return null;
    result = { elapsedMs: x.elapsedMs, remainingMs: x.remainingMs, budgetMs: x.budgetMs, stars: x.stars as 1 | 2 | 3 };
  }
  return new Countdown({ v: 1, pace: r.pace, budgetMs: r.budgetMs, remainingMs: r.remainingMs, elapsedMs: r.elapsedMs, bonusMs: r.bonusMs, started: r.started, result });
}

/** 4:05, or 0:07; hours are not needed (the longest challenge is an hour). */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
