/**
 * Getting a picture out of the app. One place decides what this browser can do (system share sheet, save, copy, print,
 * video) and does it; the screens only ask. Everything takes the browser environment as a parameter so the decisions can
 * be tested with a fake.
 */
export type ExportFormat = "picture" | "page" | "lineart" | "procreate" | "animation";

export interface ShareEnv {
  navigator?: Partial<Pick<Navigator, "share" | "canShare">> & { clipboard?: { write?: (items: unknown[]) => Promise<void>; writeText?: (text: string) => Promise<void> } };
  ClipboardItem?: unknown;
  MediaRecorder?: { isTypeSupported(type: string): boolean };
  /** Can a canvas be recorded? (`HTMLCanvasElement.prototype.captureStream`) */
  canCaptureCanvas?: boolean;
}

export const browserEnv = (): ShareEnv => ({
  navigator: typeof navigator === "undefined" ? undefined : (navigator as unknown as ShareEnv["navigator"]),
  ClipboardItem: (globalThis as { ClipboardItem?: unknown }).ClipboardItem,
  MediaRecorder: (globalThis as { MediaRecorder?: ShareEnv["MediaRecorder"] }).MediaRecorder,
  canCaptureCanvas: typeof HTMLCanvasElement !== "undefined" && typeof (HTMLCanvasElement.prototype as { captureStream?: unknown }).captureStream === "function",
});

/** Video containers to try, best first: MP4 plays everywhere a share sheet can send it; WebM is the fallback for Chrome and Firefox. */
export const VIDEO_TYPES = ["video/mp4;codecs=avc1.42E01E", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"] as const;

export function pickVideoType(env: ShareEnv = browserEnv()): string | null {
  if (!env.canCaptureCanvas || !env.MediaRecorder) return null;
  return VIDEO_TYPES.find((t) => env.MediaRecorder!.isTypeSupported(t)) ?? null;
}

export interface Capabilities {
  /** The system share sheet will take this file. */
  share: boolean;
  /** The image can go on the clipboard. */
  copy: boolean;
  /** An image can be printed. */
  print: boolean;
  /** A video of the picture coloring itself can be made. */
  animation: boolean;
}

/** What this browser can do with `file` (pass the real file: share support depends on its type). */
export function capabilities(file: File | null, env: ShareEnv = browserEnv()): Capabilities {
  let share = false;
  try {
    share = !!file && typeof env.navigator?.share === "function" && typeof env.navigator?.canShare === "function" && env.navigator.canShare({ files: [file] });
  } catch {
    share = false;
  }
  // A Photoshop file is a drawing to open in an app, not a picture the browser can show, copy or print.
  const isImage = !!file && file.type.startsWith("image/") && !file.type.includes("photoshop");
  return {
    share,
    copy: isImage && !!env.ClipboardItem && typeof env.navigator?.clipboard?.write === "function",
    print: isImage,
    animation: pickVideoType(env) !== null,
  };
}

/** A safe file name: "Sleepy cat" -> "sleepy-cat". */
export function fileName(title: string, format: ExportFormat, type: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "picture";
  const ext = type.includes("photoshop") ? "psd" : type.includes("mp4") ? "mp4" : type.includes("webm") ? "webm" : type.includes("jpeg") ? "jpg" : "png";
  return `${slug}${format === "page" ? "-coloring-page" : format === "lineart" ? "-line-art" : format === "animation" ? "-animation" : ""}.${ext}`;
}

export type ShareResult = "shared" | "cancelled";

/** Opens the system share sheet. Closing it is not an error. Throws for real failures (the caller offers Save instead). */
export async function shareBlob(blob: Blob, name: string, title: string, env: ShareEnv = browserEnv()): Promise<ShareResult> {
  const file = new File([blob], name, { type: blob.type });
  try {
    await env.navigator!.share!({ files: [file], title });
    return "shared";
  } catch (e) {
    if ((e as Error).name === "AbortError") return "cancelled";
    throw e;
  }
}

/** Puts the image on the clipboard, ready to paste into a message or a document. */
export async function copyImage(blob: Blob, env: ShareEnv = browserEnv()): Promise<void> {
  const Item = env.ClipboardItem as (new (items: Record<string, Blob>) => unknown) | undefined;
  if (!Item || !env.navigator?.clipboard?.write) throw new Error("Copying images isn't supported here.");
  await env.navigator.clipboard.write([new Item({ [blob.type]: blob })]);
}

/** Puts text (a link) on the clipboard. Falls back to the old way where there is no clipboard API, e.g. over plain http. */
export async function copyText(text: string, env: ShareEnv = browserEnv()): Promise<void> {
  if (env.navigator?.clipboard?.writeText) {
    try {
      return await env.navigator.clipboard.writeText(text);
    } catch {
      // not allowed here: try the old way
    }
  }
  if (typeof document === "undefined") throw new Error("Copying isn't supported here.");
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.cssText = "position:fixed;opacity:0";
  document.body.appendChild(field);
  field.select();
  const ok = document.execCommand("copy");
  field.remove();
  if (!ok) throw new Error("Copying isn't supported here.");
}

/** Opens the print dialog with just the image on the page. */
export function printImage(blob: Blob, title: string): void {
  const url = URL.createObjectURL(blob);
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  frame.srcdoc = `<!doctype html><title>${title.replace(/[<&>]/g, "")}</title><style>@page{margin:10mm}html,body{margin:0}img{display:block;max-width:100%;max-height:100vh;margin:auto;object-fit:contain}</style><img src="${url}" onload="setTimeout(function(){print()},50)">`;
  document.body.appendChild(frame);
  const cleanup = () => {
    frame.remove();
    URL.revokeObjectURL(url);
  };
  frame.contentWindow?.addEventListener("afterprint", cleanup);
  setTimeout(cleanup, 120_000);
}
