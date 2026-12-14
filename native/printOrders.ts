/**
 * The person's print orders, as this device knows them: order id, its access token and a label, in a file in the
 * documents folder. The server is the authority for each order's state; this list is only how the app finds them
 * again (there is no account).
 *
 * Also the two uploads: a finished picture goes up as its shapes (the stored conversion plus which shapes are colored,
 * the same data the app colors from), and the server draws it at print size; a photo goes up as the original file,
 * byte for byte. Nothing is uploaded until the person taps to pay.
 */
import { useSyncExternalStore } from "react";
import { File, Paths } from "expo-file-system";
import { fetch as expoFetch } from "expo/fetch";
import type { ArtworkBundle } from "../feltkit/print/render";
import { loadProgress } from "./store";
import { isMono } from "./prefs";
import { originalPhoto, pictureRecord } from "./pictures";
import { readImageInfo } from "../shared/print/imageInfo";

export interface LocalOrder {
  orderId: string;
  token: string;
  label: string;
  pictureId: string;
  createdAt: string;
}

const file = () => new File(Paths.document, "print-orders.json");
const listeners = new Set<() => void>();
let cache: LocalOrder[] | null = null;

export function localOrders(): LocalOrder[] {
  if (cache) return cache;
  try {
    const f = file();
    cache = f.exists ? (JSON.parse(f.textSync()) as LocalOrder[]) : [];
  } catch {
    cache = [];
  }
  return cache;
}

/** Written before anything else happens with the order, so a crash can't lose the token of an order that may be paid. */
export async function rememberOrder(order: LocalOrder): Promise<void> {
  const next = [order, ...localOrders().filter((o) => o.orderId !== order.orderId)];
  cache = next;
  for (const l of listeners) l();
  const tmp = new File(Paths.document, "print-orders.json.tmp");
  if (tmp.exists) tmp.delete();
  tmp.create();
  await tmp.write(JSON.stringify(next));
  const target = file();
  if (target.exists) target.delete();
  await tmp.move(target);
}

export const findOrder = (orderId: string): LocalOrder | undefined => localOrders().find((o) => o.orderId === orderId);

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useLocalOrders = (): LocalOrder[] => useSyncExternalStore(subscribe, localOrders);

/** A key for "start this order": a retry of the same tap is the same order. Not a secret (the server issues the token). */
export function newClientKey(): string {
  const bytes = globalThis.crypto?.getRandomValues?.(new Uint8Array(16));
  const hex = bytes ? [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("") : Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return `ck_${Date.now().toString(36)}_${hex}`;
}

export type Source = "artwork" | "photo";

export interface SourceInfo {
  contentType: "application/json" | "image/jpeg" | "image/png";
  /** As the person sees it: for a photo, its true upright size read from the file (not the downscaled copy colored from). */
  width: number;
  height: number;
}

/** What will be uploaded for this picture and source, with its pixel size for the price/quality check. */
export async function sourceFor(pictureId: string, source: Source): Promise<SourceInfo | null> {
  const record = pictureRecord(pictureId);
  if (!record) return null;
  if (source === "artwork") {
    const page = record.document.page;
    return { contentType: "application/json", width: Math.round(page.width), height: Math.round(page.height) };
  }
  const photo = originalPhoto(pictureId);
  if (!photo) return null;
  try {
    const info = readImageInfo(await photo.file.bytes());
    return { contentType: info.type, width: info.upright.width, height: info.upright.height };
  } catch {
    return null; // not a JPEG or PNG (e.g. HEIC): offered as unavailable rather than guessed at
  }
}

/** The finished picture's shapes and colors: what the server draws the print from. */
export function artworkBundle(pictureId: string): ArtworkBundle | null {
  const record = pictureRecord(pictureId);
  const progress = loadProgress(pictureId);
  if (!record || !progress) return null;
  return { v: 1, kind: "artwork", title: record.title, document: record.document, geometry: record.geometry, filled: progress.filled, mono: isMono() };
}

export async function uploadSource(pictureId: string, source: Source, url: string, headers: Record<string, string>): Promise<void> {
  let body: string | Uint8Array<ArrayBuffer>;
  if (source === "artwork") {
    const bundle = artworkBundle(pictureId);
    if (!bundle) throw new Error("This picture can't be found on this device.");
    body = JSON.stringify(bundle);
  } else {
    const photo = originalPhoto(pictureId);
    if (!photo) throw new Error("The original photo isn't on this device.");
    // A fresh, unshared buffer; expo/fetch sends any ArrayBuffer view as-is (normalizeBodyInitAsync).
    body = (await photo.file.bytes()) as Uint8Array<ArrayBuffer>;
  }
  const res = await expoFetch(url, { method: "PUT", headers, body });
  if (res.status !== 200) throw new Error(`Upload failed (${res.status}). Try again.`);
}
