/** Whether this device shows pictures in black and white. A viewing preference, remembered between visits. */
import { useSyncExternalStore } from "react";

const KEY = "color-anything:black-and-white";
const listeners = new Set<() => void>();
let value: boolean | null = null;

export function isMono(): boolean {
  if (value === null) {
    try {
      value = localStorage.getItem(KEY) === "1";
    } catch {
      value = false;
    }
  }
  return value;
}

export function setMono(next: boolean): void {
  value = next;
  try {
    localStorage.setItem(KEY, next ? "1" : "0");
  } catch {
    // not remembered; still applies until the page is closed
  }
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const useMono = (): boolean => useSyncExternalStore(subscribe, isMono, () => false);
