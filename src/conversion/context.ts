import { ConversionError, type ConvertOptions, type Stage, type StageEvent } from "./types.js";

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

function yieldNow(): Promise<void> {
  if (typeof MessageChannel !== "undefined") {
    return new Promise((resolve) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        ch.port1.close();
        resolve();
      };
      ch.port2.postMessage(0);
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Carries cancellation and stage reporting through the pipeline. Work is cooperative: long loops call `pulse()`, which
 * checks for cancellation and, every few milliseconds, hands the thread back so an abort (or the UI) can get in.
 */
export class Context {
  stage: Stage = "normalize";
  readonly timings: Partial<Record<Stage, number>> = {};
  private readonly signal?: AbortSignal;
  private readonly onStage?: (e: StageEvent) => void;
  private readonly yields: boolean;
  private last = now();

  constructor(options: ConvertOptions) {
    this.signal = options.signal;
    this.onStage = options.onStage;
    this.yields = options.yieldToEventLoop !== false;
  }

  throwIfCancelled(): void {
    if (this.signal?.aborted) throw new ConversionError("cancelled", this.stage, "cancelled");
  }

  async pulse(): Promise<void> {
    this.throwIfCancelled();
    if (!this.yields || now() - this.last < 12) return;
    await yieldNow();
    this.last = now();
    this.throwIfCancelled();
  }

  report(detail: Record<string, number | string>): void {
    this.onStage?.({ stage: this.stage, phase: "start", detail });
  }

  /** Runs one stage: reports start and done, times it, and turns stray exceptions into errors that name the stage. */
  async run<T>(stage: Stage, work: () => Promise<T> | T, describe?: (result: T) => Record<string, number | string>): Promise<T> {
    this.stage = stage;
    this.throwIfCancelled();
    this.onStage?.({ stage, phase: "start" });
    const t0 = now();
    try {
      const result = await work();
      const ms = now() - t0;
      this.timings[stage] = ms;
      this.onStage?.({ stage, phase: "done", ms, detail: describe?.(result) });
      this.last = now();
      await this.pulse();
      return result;
    } catch (error) {
      if (error instanceof ConversionError) throw error;
      throw new ConversionError("internal", stage, error instanceof Error ? error.message : String(error), { cause: error });
    }
  }
}
