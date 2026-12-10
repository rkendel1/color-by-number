import { ConversionError, type ConversionRequest, type ConversionResult, type ConvertOptions, type Stage, type StageEvent } from "./types";

export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
}

let makeWorker = (): WorkerLike => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike;
const defaultWorker = (): WorkerLike => makeWorker();

/** For a host that cannot load the worker from a URL (the single-file page inside the phone app, src/studio). */
export function setWorkerFactory(factory: () => WorkerLike): void {
  makeWorker = factory;
}

/**
 * Runs a conversion in a Web Worker. The picture is copied to the worker (the caller's pixels are never detached or
 * modified), progress events come back as they happen, and aborting terminates the worker at once. Each call gets its
 * own worker, so a cancelled or failed run cannot affect the next.
 */
export function convertInWorker(request: ConversionRequest, options: Omit<ConvertOptions, "yieldToEventLoop"> & { createWorker?: () => WorkerLike } = {}): Promise<ConversionResult> {
  return new Promise((resolve, reject) => {
    const worker = (options.createWorker ?? defaultWorker)();
    let stage: Stage = "normalize";
    const finish = () => {
      options.signal?.removeEventListener("abort", onAbort);
      worker.terminate();
    };
    const onAbort = () => {
      finish();
      reject(new ConversionError("cancelled", stage, "cancelled"));
    };
    if (options.signal?.aborted) return onAbort();
    options.signal?.addEventListener("abort", onAbort);
    worker.onmessage = (e) => {
      const m = e.data as { type: string; event?: StageEvent; result?: ConversionResult; error?: { code: never; stage: Stage; message: string; retryWith?: never; report?: never } };
      if (m.type === "stage") {
        stage = m.event!.stage;
        options.onStage?.(m.event!);
      } else if (m.type === "done") {
        finish();
        resolve(m.result!);
      } else {
        finish();
        const er = m.error!;
        reject(new ConversionError(er.code, er.stage, er.message.replace(/^[a-z]+: /, ""), { retryWith: er.retryWith, report: er.report }));
      }
    };
    worker.onerror = (e) => {
      finish();
      reject(new ConversionError("internal", stage, e.message || "the worker failed"));
    };
    const { data, ...rest } = request.image;
    worker.postMessage({ id: 1, request: { ...request, image: { ...rest, data: new Uint8ClampedArray(data) } } });
  });
}

/**
 * Loads the conversion worker and its WebAssembly ahead of time (so the first conversion starts at once, and a service
 * worker has them cached for offline use). Resolves true when ready, false if it could not be loaded; never throws.
 */
export function warmUpConversion(createWorker: () => WorkerLike = defaultWorker): Promise<boolean> {
  return new Promise((resolve) => {
    let worker: WorkerLike;
    try {
      worker = createWorker();
    } catch {
      return resolve(false);
    }
    const done = (ok: boolean) => {
      worker.terminate();
      resolve(ok);
    };
    worker.onmessage = (e) => done((e.data as { type?: string }).type === "warm");
    worker.onerror = () => done(false);
    worker.postMessage({ id: 0, warm: true });
  });
}
