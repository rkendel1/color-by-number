import type { ImageSource } from "../conversion/types";
import { ConversionError } from "../conversion/types";
import { workingSize, type Rect } from "./crop";

/** A chosen photo, opened for framing. The file itself is never changed. */
export interface OpenPhoto {
  file: Blob;
  bitmap: ImageBitmap;
  /** Upright size (the camera's rotation is applied). */
  width: number;
  height: number;
}

/** Opens a picture file with its rotation applied. Throws a ConversionError with a plain message if it cannot be read. */
export async function openPhoto(file: Blob): Promise<OpenPhoto> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { file, bitmap, width: bitmap.width, height: bitmap.height };
  } catch (cause) {
    throw new ConversionError("invalid-image", "normalize", "this file could not be read as a picture. Try a JPEG or PNG.", { cause });
  }
}

/** Draws the cropped part of the photo into a canvas, scaled to fill it. */
export function drawCrop(canvas: HTMLCanvasElement, photo: OpenPhoto, rect: Rect): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(photo.bitmap, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height);
}

/** The pixels the engine converts: the crop, scaled down so its long side is at most `maxSide`. */
export function cropToImageSource(photo: OpenPhoto, rect: Rect, maxSide = 1280): ImageSource {
  const size = workingSize(rect, maxSide);
  const canvas = Object.assign(document.createElement("canvas"), { width: size.width, height: size.height });
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(photo.bitmap, rect.x, rect.y, rect.width, rect.height, 0, 0, size.width, size.height);
  const { data, width, height } = ctx.getImageData(0, 0, size.width, size.height);
  return { width, height, data };
}
