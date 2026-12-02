/**
 * What the screens decide, shared by the web app (src/) and the native app (native/): no UI, no platform. The server
 * enforces all of it on every call; this is only what a screen shows and how it words a refusal.
 */

/** Same matching rule as AppPort: exact, "ns.*", or "*". */
export function can(granted: string[], permission: string): boolean {
  return granted.some((g) => g === "*" || g === permission || (g.endsWith(".*") && permission.startsWith(g.slice(0, -1))));
}

/** A failed call, as a sentence for the person. */
export function describe(error: unknown): string {
  const e = error as { code?: string; message?: string; hint?: string } | null;
  if (e?.hint === "GUEST_LINK") return "This game link has expired or was withdrawn. Ask your friend to send a new one.";
  if (e?.code === "UNAUTHORIZED") return "Sign in to continue.";
  if (e?.code === "FORBIDDEN") return `Not allowed: ${e.message}`;
  if (e?.code === "CONFLICT") return "The game moved on while you were coloring. Here is the latest.";
  if (e?.code === "UNAVAILABLE" || e?.code === "NETWORK") return "Can't reach the game right now. Check your connection and try again.";
  return e?.message ?? String(error);
}

/** Whether the friend's guest session has ended (it lasts at most 12 hours): they need to open the link again. */
export function needsLinkAgain(error: unknown): boolean {
  const e = error as { code?: string } | null;
  return e?.code === "UNAUTHORIZED";
}
