/** Black and white, remembered on this device. A viewing preference only: progress is the same either way. */
import { useSyncExternalStore } from "react";
import { File, Paths } from "expo-file-system";

const file = () => new File(Paths.document, "preferences.json");
const listeners = new Set<() => void>();
let mono: boolean | null = null;

export function isMono(): boolean {
  if (mono === null) {
    try {
      const f = file();
      mono = f.exists ? (JSON.parse(f.textSync()) as { mono?: boolean }).mono === true : false;
    } catch {
      mono = false;
    }
  }
  return mono;
}

export function setMono(next: boolean): void {
  mono = next;
  for (const l of listeners) l();
  void (async () => {
    const f = file();
    if (!f.exists) f.create();
    await f.write(JSON.stringify({ mono: next }));
  })().catch(() => {}); // not remembered; still applies until the app is closed
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const useMono = (): boolean => useSyncExternalStore(subscribe, isMono);
