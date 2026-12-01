import { toBase64 } from "../backup/base64.js";
import type { ConversionResult } from "../conversion/types.js";
import type { BatchStore } from "../engine/store.js";
import { userPictureKey, type UserPictureCrop, type UserPictureRecord } from "./catalog.js";

/** Ids match the backup format's `[A-Za-z0-9_-]{1,80}`. Random, so two devices never collide when restoring each other's backups. */
export function newPictureId(random: () => number = Math.random): string {
  const bytes = globalThis.crypto?.getRandomValues?.(new Uint8Array(9));
  const hex = bytes ? [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("") : Array.from({ length: 18 }, () => Math.floor(random() * 16).toString(16)).join("");
  return `u_${hex}`;
}

export interface NewUserPicture {
  id: string;
  title: string;
  result: ConversionResult;
  /** The original file exactly as the person chose it. It is only read, never altered or recompressed. */
  original: { type: string; bytes: Uint8Array } | null;
  crop: UserPictureCrop;
  createdAt: string;
}

/** The stored form of a picture made from a photo (see `UserPictureRecord`). */
export function buildUserRecord(input: NewUserPicture): UserPictureRecord {
  const { result } = input;
  return {
    v: 1,
    id: input.id,
    title: input.title,
    subject: "From my photo",
    createdAt: input.createdAt,
    document: result.document,
    geometry: toBase64(result.assets.geometry),
    regionMap: toBase64(result.assets.regionMap),
    source: input.original ? { type: input.original.type || "image/jpeg", data: toBase64(input.original.bytes) } : null,
    crop: input.crop,
  };
}

/** Writes the picture in one operation. Nothing else is touched, so a failure leaves the library as it was. */
export async function saveUserPicture(store: BatchStore, record: UserPictureRecord): Promise<void> {
  await store.set(userPictureKey(record.id), record);
}

/** A title to start from: "Photo, Dec 1". The person can change it before saving. */
export function defaultTitle(now: Date, existing: readonly string[] = []): string {
  const base = `Photo, ${now.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
  if (!existing.includes(base)) return base;
  for (let n = 2; ; n++) if (!existing.includes(`${base} (${n})`)) return `${base} (${n})`;
}
