/**
 * A link that carries a picture in the address itself: which starter picture, which regions are colored, and whether to
 * show it in black and white. No account, upload or server: opening it works anywhere the app is hosted.
 */

/** "all", "none", or one bit per region (ids 1..total) as URL-safe base64. */
export function encodeFilled(filled: readonly number[], total: number): string {
  const ids = new Set(filled.filter((id) => id >= 1 && id <= total));
  if (ids.size === 0) return "none";
  if (ids.size === total) return "all";
  const bytes = new Uint8Array(Math.ceil(total / 8));
  for (const id of ids) bytes[(id - 1) >> 3]! |= 1 << ((id - 1) & 7);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The reverse. Anything unreadable gives a blank picture. */
export function decodeFilled(code: string, total: number): number[] {
  const every = Array.from({ length: total }, (_, i) => i + 1);
  if (code === "all") return every;
  if (code === "none" || !/^[A-Za-z0-9_-]+$/.test(code)) return [];
  let raw: string;
  try {
    raw = atob(code.replace(/-/g, "+").replace(/_/g, "/"));
  } catch {
    return [];
  }
  return every.filter((id) => (raw.charCodeAt((id - 1) >> 3) >> ((id - 1) & 7)) & 1);
}

/** A link only another person can open if this address is reachable by them. */
export function reach(hostname: string): "this-computer" | "this-network" | "anywhere" {
  if (hostname === "localhost" || hostname === "[::1]" || /^127\./.test(hostname)) return "this-computer";
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(hostname) || hostname.endsWith(".local")) return "this-network";
  return "anywhere";
}
