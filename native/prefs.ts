/** Small things remembered on this device: black and white (a viewing preference only) and whether the welcome was seen. */
import { useSyncExternalStore } from "react";
import { File, Paths } from "expo-file-system";

const file = () => new File(Paths.document, "preferences.json");
const listeners = new Set<() => void>();
interface Prefs {
  mono?: boolean;
  welcomed?: boolean;
}
let prefs: Prefs | null = null;

function read(): Prefs {
  if (prefs === null) {
    try {
      const f = file();
      prefs = f.exists ? (JSON.parse(f.textSync()) as Prefs) : {};
    } catch {
      prefs = {};
    }
  }
  return prefs;
}

function write(change: Prefs): void {
  const next = (prefs = { ...read(), ...change });
  for (const l of listeners) l();
  void (async () => {
    const f = file();
    if (!f.exists) f.create();
    await f.write(JSON.stringify(next));
  })().catch(() => {}); // not remembered; still applies until the app is closed
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const isMono = (): boolean => read().mono === true;
export const setMono = (mono: boolean): void => write({ mono });
export const useMono = (): boolean => useSyncExternalStore(subscribe, isMono);

const isWelcomed = (): boolean => read().welcomed === true;
export const setWelcomed = (welcomed: boolean): void => write({ welcomed });
export const useWelcomed = (): boolean => useSyncExternalStore(subscribe, isWelcomed);
