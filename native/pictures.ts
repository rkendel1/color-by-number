/**
 * Pictures made from the person's own photos, on the phone. Each is the same record the web app keeps
 * (src/pictures/catalog.ts) in a file in the documents folder, with the original photo beside it rather than inside it,
 * so listing pictures does not read every original. Progress is kept per picture like any other (native/store.ts).
 */
import { useSyncExternalStore } from "react";
import { Directory, File, Paths } from "expo-file-system";
import { toColoringPage } from "../src/conversion/adapter";
import type { ColoringPage } from "../src/engine/types";
import type { UserPictureRecord } from "../src/pictures/catalog";
import { fromBase64 } from "../src/backup/base64";

export interface Imported {
  id: string;
  title: string;
  createdAt: string;
  page: ColoringPage;
}

const folder = () => new Directory(Paths.document, "pictures");
let cache: Imported[] | null = null;
const listeners = new Set<() => void>();
const changed = () => {
  cache = null;
  for (const l of listeners) l();
};

function read(file: File): Imported | null {
  try {
    const r = JSON.parse(file.textSync()) as UserPictureRecord;
    if (r.v !== 1) return null;
    return { id: r.id, title: r.title, createdAt: r.createdAt, page: toColoringPage(r.document, fromBase64(r.geometry), { id: r.id, title: r.title }) };
  } catch {
    return null; // a damaged file is left where it is and not shown
  }
}

/** Newest first. */
export function importedPictures(): Imported[] {
  if (cache) return cache;
  const dir = folder();
  const files = dir.exists ? dir.list().filter((f): f is File => f instanceof File && f.name.endsWith(".json")) : [];
  return (cache = files.map(read).filter((p): p is Imported => p !== null).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
}

export const importedPage = (id: string): ColoringPage | null => importedPictures().find((p) => p.id === id)?.page ?? null;

export async function savePicture(record: UserPictureRecord): Promise<void> {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(record.id)) throw new Error("bad picture id");
  const dir = folder();
  if (!dir.exists) dir.create();
  if (record.source) {
    const original = new File(dir, `${record.id}.original`);
    if (!original.exists) original.create();
    await original.write(record.source.data, { encoding: "base64" });
  }
  // Written beside and moved into place, so a crash never leaves half a picture in the list.
  const tmp = new File(dir, `${record.id}.json.tmp`);
  if (tmp.exists) tmp.delete();
  tmp.create();
  await tmp.write(JSON.stringify({ ...record, source: record.source && { type: record.source.type, data: "" } }));
  await tmp.move(new File(dir, `${record.id}.json`));
  changed();
}

export function removePicture(id: string): void {
  const dir = folder();
  for (const file of [new File(dir, `${id}.json`), new File(dir, `${id}.original`), new File(Paths.document, `progress-${id}.json`)]) {
    if (file.exists) file.delete();
  }
  changed();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const useImported = (): Imported[] => useSyncExternalStore(subscribe, importedPictures);

/** The stored record of one of the person's pictures (its conversion and geometry), for ordering a print of it. */
export function pictureRecord(id: string): UserPictureRecord | null {
  try {
    const file = new File(folder(), `${id}.json`);
    if (!file.exists) return null;
    const r = JSON.parse(file.textSync()) as UserPictureRecord;
    return r.v === 1 && r.id === id ? r : null;
  } catch {
    return null;
  }
}

/** The original photo the picture was made from, exactly as chosen, and its type; null if it was not kept. */
export function originalPhoto(id: string): { file: File; type: string } | null {
  const record = pictureRecord(id);
  const file = new File(folder(), `${id}.original`);
  if (!record?.source || !file.exists) return null;
  return { file, type: record.source.type || "image/jpeg" };
}
