/**
 * Web Worker host for the engine. The engine is plain computation, so it runs unchanged in a worker: the page stays at
 * full frame rate, and cancelling is simply terminating the worker (instant, even in the middle of a long loop).
 * Messages: in { id, request }; out { id, type: "stage" | "done" | "error", ... }.
 */
import { convert } from "./engine";
import { loadWatershed } from "./watershed";
import { ConversionError, type ConversionRequest } from "./types";

interface Scope {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<{ id: number; request: ConversionRequest; warm?: boolean }>) => void) | null;
}
const scope = self as unknown as Scope;

scope.onmessage = async (e) => {
  const { id, request, warm } = e.data;
  if (warm) {
    // Load the WebAssembly now (and so get it into the offline cache) without converting anything.
    try {
      await loadWatershed();
      scope.postMessage({ id, type: "warm" });
    } catch (error) {
      scope.postMessage({ id, type: "warm-failed", message: error instanceof Error ? error.message : String(error) });
    }
    return;
  }
  try {
    // No yielding: nothing else runs on this thread, and cancellation is by terminate().
    const result = await convert(request, { yieldToEventLoop: false, onStage: (event) => scope.postMessage({ id, type: "stage", event }) });
    scope.postMessage({ id, type: "done", result }, [result.assets.geometry.buffer, result.assets.regionMap.buffer]);
  } catch (error) {
    const err = error instanceof ConversionError ? error : new ConversionError("internal", "normalize", error instanceof Error ? error.message : String(error));
    scope.postMessage({ id, type: "error", error: { code: err.code, stage: err.stage, message: err.message, retryWith: err.retryWith, report: err.report } });
  }
};
