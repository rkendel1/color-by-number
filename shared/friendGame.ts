/**
 * Play with a friend: the turn rules, shared by the server (feltkit/games.ts, which enforces them), the web app and the
 * native app (which only use them to decide what a screen allows). Pure: no UI, no storage, no network.
 *
 * A game is one picture colored together. Players take turns; a turn is 1 to TURN_SIZE correct fills, then the other
 * player goes. Fills are ids only; the server checks every one against the picture before it is stored.
 */

/** The most regions one turn may fill. Small enough that a turn takes a minute or two, big enough to feel like progress. */
export const TURN_SIZE = 10;

/** Who sits where: the person who started the game, and the friend who joined through the link. */
export type Seat = "host" | "friend";

export const other = (seat: Seat): Seat => (seat === "host" ? "friend" : "host");

export interface Fill {
  regionId: number;
  colorId: number;
}

/** What a page must offer for a turn to be checked: each region's id and the palette color it takes. */
export interface CheckablePage {
  regions: ReadonlyArray<{ id: number; paletteId: number }>;
}

export type TurnCheck = { ok: true; filled: number[]; done: boolean } | { ok: false; reason: string };

/** How many fills this turn may have: TURN_SIZE, or fewer when fewer regions are left. */
export function turnLimit(page: CheckablePage, filled: readonly number[]): number {
  return Math.min(TURN_SIZE, page.regions.length - filled.length);
}

/**
 * Checks one turn against the picture and what is already filled. Every fill must name a real, unfilled region with its
 * correct color; no region twice; at least one and at most `turnLimit` fills. Returns the new filled list (sorted) or why not.
 */
export function checkTurn(page: CheckablePage, filled: readonly number[], fills: readonly Fill[]): TurnCheck {
  const limit = turnLimit(page, filled);
  if (limit <= 0) return { ok: false, reason: "The picture is already finished." };
  if (fills.length === 0) return { ok: false, reason: "A turn colors at least one region." };
  if (fills.length > limit) return { ok: false, reason: `A turn colors at most ${limit} regions.` };
  const byId = new Map(page.regions.map((r) => [r.id, r.paletteId]));
  const done = new Set(filled);
  for (const f of fills) {
    const want = byId.get(f.regionId);
    if (want === undefined) return { ok: false, reason: `Region ${f.regionId} is not in this picture.` };
    if (done.has(f.regionId)) return { ok: false, reason: `Region ${f.regionId} is already colored.` };
    if (want !== f.colorId) return { ok: false, reason: `Region ${f.regionId} takes color ${want}, not ${f.colorId}.` };
    done.add(f.regionId);
  }
  const next = [...done].sort((a, b) => a - b);
  return { ok: true, filled: next, done: next.length === page.regions.length };
}

/** One turn as stored (and shown in the game's history). */
export interface TurnView {
  number: number;
  seat: Seat;
  name: string;
  regions: number[];
  at: number;
}

/** A game as either player sees it. */
export interface GameView {
  id: string;
  pictureId: string;
  title: string;
  status: "waiting" | "playing" | "done";
  /** Whose turn it is (meaningless once done). */
  turn: Seat;
  /** How many turns have been played. The next turn is turnNumber + 1. */
  turnNumber: number;
  filled: number[];
  total: number;
  hostName: string;
  friendName: string | null;
  /** The caller's seat. */
  you: Seat;
  yourTurn: boolean;
  turns: TurnView[];
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

/** A sentence for the top of a game screen. */
export function statusLine(game: Pick<GameView, "status" | "yourTurn" | "you" | "hostName" | "friendName">): string {
  if (game.status === "done") return "Finished together!";
  const them = game.you === "host" ? (game.friendName ?? "your friend") : game.hostName;
  if (game.yourTurn) return "Your turn";
  if (game.status === "waiting" && game.you === "host") return "Waiting for your friend to open the link";
  return `${them}'s turn`;
}

/** Whether a game changed to "your turn" between two views of it: when to tell the person. */
export function becameYourTurn(before: Pick<GameView, "yourTurn" | "turnNumber"> | null | undefined, after: Pick<GameView, "yourTurn" | "turnNumber" | "status">): boolean {
  if (!before || after.status === "done") return false;
  return after.yourTurn && (!before.yourTurn || after.turnNumber > before.turnNumber);
}

/** The game id carried in a share link next to FeltKit's guest token: `?guest=<token>&game=<id>`. */
export function parseInviteSearch(search: string): { token: string; gameId: string | null } | null {
  const params = new URLSearchParams(search);
  const token = params.get("guest");
  if (!token) return null;
  return { token, gameId: params.get("game") };
}
