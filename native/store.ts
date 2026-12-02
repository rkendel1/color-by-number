/**
 * Coloring on your own, on the phone: progress lives in a file per picture in the app's documents directory. No account
 * and no server, the same rule as the web app. (The FeltKit native host has no on-device store: gap N4.)
 *
 * Each save writes a temporary file and moves it over the old one, so a crash mid-write leaves the previous save intact.
 */
import { File, Paths } from "expo-file-system";
import type { SavedProgress } from "../src/engine/session";

const fileFor = (pictureId: string) => new File(Paths.document, `progress-${pictureId}.json`);

export function loadProgress(pictureId: string): SavedProgress | null {
  try {
    const file = fileFor(pictureId);
    if (!file.exists) return null;
    const saved = JSON.parse(file.textSync()) as SavedProgress;
    return saved?.v === 1 && saved.pageId === pictureId ? saved : null;
  } catch {
    return null; // a damaged file starts the picture fresh rather than failing to open it
  }
}

let chain: Promise<void> = Promise.resolve();

/** Saves are queued, so an older snapshot can never land after a newer one. */
export function saveProgress(pictureId: string, progress: SavedProgress): Promise<void> {
  chain = chain.then(async () => {
    const tmp = new File(Paths.document, `progress-${pictureId}.json.tmp`);
    if (tmp.exists) tmp.delete();
    tmp.create();
    await tmp.write(JSON.stringify(progress));
    const target = fileFor(pictureId);
    if (target.exists) target.delete();
    await tmp.move(target);
  }).catch(() => {});
  return chain;
}

/** How far along each picture is, for the picture grid. */
export function progressSummary(pictureId: string, total: number): { done: number; percent: number } {
  const saved = loadProgress(pictureId);
  const done = saved?.filled.length ?? 0;
  return { done, percent: Math.round((done / total) * 100) };
}
