import { ConversionError, type ImageSource } from "./types";

/**
 * Browser-side decoding: a picture file (JPEG, PNG, WebP, HEIC where the browser supports it) to raw RGBA, upright.
 * `imageOrientation: "from-image"` applies the EXIF rotation during decoding, so the result needs no orientation flag.
 * Kept apart from the engine, which only ever sees pixels.
 */
export async function decodeImage(file: Blob): Promise<ImageSource> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image", premultiplyAlpha: "none", colorSpaceConversion: "default" });
  } catch (cause) {
    throw new ConversionError("invalid-image", "normalize", "this file could not be read as a picture. Try a JPEG or PNG.", { cause });
  }
  try {
    const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(bitmap.width, bitmap.height) : Object.assign(document.createElement("canvas"), { width: bitmap.width, height: bitmap.height });
    const ctx = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) throw new Error("no 2d canvas");
    ctx.drawImage(bitmap, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    return { width, height, data };
  } catch (cause) {
    throw new ConversionError("too-large", "normalize", "this picture is too large for this device to open. Try a smaller copy.", { cause });
  } finally {
    bitmap.close();
  }
}
