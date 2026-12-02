/**
 * The only part of the web app that talks to a server, and only for playing with a friend. Created on first use, so
 * coloring on your own never opens a connection.
 */
import { createClient, type FeltKitClient } from "@feltdb/feltkit/client";

let client: FeltKitClient | null = null;

export function friendsClient(): FeltKitClient {
  return (client ??= createClient());
}

/**
 * Redeem a game link's guest token for a session (an HttpOnly cookie, like every browser session here). FeltKit's client
 * has no method for this, so this is the request it would make (docs/feltkit-gaps.md, G1).
 */
export async function redeemGuest(token: string, displayName: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch("/api/auth/guest", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-FeltKit-Session": "cookie" },
      body: JSON.stringify({ token, displayName }),
    });
  } catch {
    throw Object.assign(new Error("Can't reach the game right now."), { code: "UNAVAILABLE" });
  }
  const payload = (await response.json().catch(() => null)) as { ok?: boolean; error?: { code: string; message: string; hint?: string } } | null;
  if (!payload?.ok) throw Object.assign(new Error(payload?.error?.message ?? `The server answered ${response.status}.`), payload?.error ?? { code: "UNAVAILABLE" });
}

/** The link to this game without the guest token: where a returning friend or the starter lands. */
export function gameHref(gameId: string): string {
  return `${location.origin}/#/play/${encodeURIComponent(gameId)}`;
}

/** Send a game link: the system share sheet where there is one, else the clipboard. */
export async function shareLink(url: string, title: string): Promise<"shared" | "copied" | "cancelled"> {
  const text = `Color "${title}" with me, one turn each. No app or account needed:`;
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: "Color with me", text, url });
      return "shared";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "cancelled";
    }
  }
  await navigator.clipboard.writeText(`${text} ${url}`);
  return "copied";
}
