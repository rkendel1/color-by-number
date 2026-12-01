import { toColoringPage } from "../conversion/adapter.js";
import type { ConversionDocument } from "../conversion/types.js";
import { fromBase64 } from "../backup/base64.js";
import type { BatchStore } from "../engine/store.js";
import type { ColoringPage } from "../engine/types.js";
import { PICTURES, getPicture, loadPage } from "./index.js";

/** A picture someone made (from their own photo): the conversion result plus the original, stored as plain JSON-safe data. */
export interface UserPictureRecord {
  v: 1;
  id: string;
  title: string;
  subject: string;
  createdAt: string;
  document: ConversionDocument;
  /** base64 of the geometry and region-map assets (see src/conversion/assets.ts). */
  geometry: string;
  regionMap: string;
  /** The original photo, kept so the picture can be regenerated; null if not stored. */
  source: { type: string; data: string } | null;
  /** How the original was cropped to make this picture (so another version can start from the same framing). */
  crop?: UserPictureCrop;
}

/** The framing chosen for a photo: a preset, the pan/zoom inside it, and the resulting rectangle in the original's pixels. */
export interface UserPictureCrop {
  preset: "whole" | "square" | "landscape" | "portrait" | "wide";
  zoom: number;
  cx: number;
  cy: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export const userPictureKey = (id: string) => `upicture:${id}`;

export interface ResolvedPicture {
  id: string;
  title: string;
  subject: string;
  version: number;
  kind: "builtin" | "user";
  page: ColoringPage;
}

/** One place to find a picture by id, whether it ships with the app or was made by the person. */
export class PictureCatalog {
  private readonly store: BatchStore;
  private readonly cache = new Map<string, ResolvedPicture>();

  constructor(store: BatchStore) {
    this.store = store;
  }

  builtins() {
    return PICTURES;
  }

  async getUserRecord(id: string): Promise<UserPictureRecord | null> {
    const rec = await this.store.get<UserPictureRecord>(userPictureKey(id)).catch(() => undefined);
    return rec && rec.v === 1 && rec.id === id ? rec : null;
  }

  async listUser(): Promise<UserPictureRecord[]> {
    const ids = (await this.store.keys("upicture:")).map((k) => k.slice("upicture:".length));
    return (await Promise.all(ids.map((id) => this.getUserRecord(id)))).filter((r): r is UserPictureRecord => r !== null);
  }

  /** Forget a cached picture (after it was written, replaced or deleted). */
  forget(id: string): void {
    this.cache.delete(id);
  }

  async resolve(id: string): Promise<ResolvedPicture | null> {
    const hit = this.cache.get(id);
    if (hit) return hit;
    const built = getPicture(id);
    if (built) {
      const r: ResolvedPicture = { id, title: built.title, subject: built.subject, version: built.version, kind: "builtin", page: loadPage(id)! };
      this.cache.set(id, r);
      return r;
    }
    const rec = await this.getUserRecord(id);
    if (!rec) return null;
    try {
      const page = toColoringPage(rec.document, fromBase64(rec.geometry), { id: rec.id, title: rec.title });
      const r: ResolvedPicture = { id, title: rec.title, subject: rec.subject, version: 1, kind: "user", page };
      this.cache.set(id, r);
      return r;
    } catch {
      return null; // damaged record: treated as unavailable rather than crashing the library
    }
  }
}
