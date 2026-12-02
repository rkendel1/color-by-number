import { parseInviteSearch } from "../../shared/friendGame";

const KEY = "color-anything:invite";

export interface Invite {
  token: string;
  gameId: string | null;
}

/**
 * A game link opens the app at `/?guest=<token>&game=<id>`. Take the invitation out of the address (so it is not left in
 * the address bar, history or a screenshot), keep it for this tab only until it is used, and show the join screen.
 * Runs once, before the first render. Returns whether the page was opened from a game link.
 */
export function captureInvite(): boolean {
  const invite = parseInviteSearch(location.search);
  if (!invite) return false;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(invite));
  } catch {
    // Private mode without storage: the join screen keeps it in memory instead.
  }
  memory = invite;
  const rest = new URLSearchParams(location.search);
  rest.delete("guest");
  rest.delete("game");
  const search = rest.toString();
  history.replaceState(null, "", `${location.pathname}${search ? `?${search}` : ""}#/join`);
  return true;
}

let memory: Invite | null = null;

export function pendingInvite(): Invite | null {
  if (memory) return memory;
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Invite) : null;
  } catch {
    return null;
  }
}

export function clearInvite(): void {
  memory = null;
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // nothing kept
  }
}

const NAME_KEY = "color-anything:friend-name";

/** The name a friend used last time, so joining again is one tap. A convenience only; nothing depends on it. */
export function rememberedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

export function rememberName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // fine
  }
}
