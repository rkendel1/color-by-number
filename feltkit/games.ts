/**
 * Play with a friend, turn by turn, on one picture.
 *
 * The person who starts a game owns it: it lives in this app's FeltDB with every turn kept as history. The friend gets a
 * link (a FeltKit guest link) and plays in a browser with no account and no app. The server is the authority for the
 * game: it checks each turn against the picture (shared/friendGame.ts) and decides whose turn it is.
 */
import { fail, s, type Doc } from "@feltdb/feltkit";
import { app, games, turns } from "./app.js";
import { checkTurn, other, type GameView, type Seat } from "../shared/friendGame.js";
import { getPicture, loadPage } from "../src/pictures/index.js";

type GameRecord = Doc<typeof games.shape>;
type TurnRecord = Doc<typeof turns.shape>;

const Turn = s.object({ number: s.integer(), seat: s.enum(["host", "friend"]), name: s.string(), regions: s.array(s.integer()), at: s.number() });
const Game = s.object({
  id: s.string(),
  pictureId: s.string(),
  title: s.string(),
  status: s.enum(["waiting", "playing", "done"]),
  turn: s.enum(["host", "friend"]),
  turnNumber: s.integer(),
  filled: s.array(s.integer()),
  total: s.integer(),
  hostName: s.string(),
  friendName: s.nullable(s.string()),
  you: s.enum(["host", "friend"]),
  yourTurn: s.boolean(),
  turns: s.array(Turn),
  createdAt: s.number(),
  updatedAt: s.number(),
  completedAt: s.nullable(s.number()),
});
const Link = s.object({ url: s.string(), expiresAt: s.string() });

/** Built-in pictures only: they ship inside every copy of the app, so the friend's browser has the same picture. */
function pageFor(pictureId: string) {
  const page = getPicture(pictureId) ? loadPage(pictureId) : undefined;
  if (!page) fail("INVALID_ARGUMENT", "Only the starter pictures can be played with a friend for now.");
  return page;
}

function principalName(p: { id: string; displayName?: string }): string {
  return (p.displayName ?? p.id).slice(0, 80);
}

/** The caller's seat at this game. A guest reaches only its own game (the resource gate), so a guest is the friend. */
function seatOf(ctx: { auth: { requirePrincipal(): { id: string; guest?: unknown } } }, game: GameRecord): Seat {
  const p = ctx.auth.requirePrincipal();
  if (p.guest) return "friend";
  if (p.id === game.hostId) return "host";
  return fail("NOT_FOUND", "There is no such game.");
}

function view(game: GameRecord, seat: Seat, history: TurnRecord[]): GameView {
  return {
    id: game.id,
    pictureId: game.pictureId,
    title: game.title,
    status: game.status,
    turn: game.turn,
    turnNumber: game.turnNumber,
    filled: game.filled,
    total: game.total,
    hostName: game.hostName,
    friendName: game.friendName ?? null,
    you: seat,
    yourTurn: game.status !== "done" && game.turn === seat,
    turns: history.map((t) => ({ number: t.number, seat: t.seat, name: t.name, regions: t.regions, at: t.at })),
    createdAt: game.createdAt,
    updatedAt: game.updatedAt,
    completedAt: game.completedAt ?? null,
  };
}

/** The share link: FeltKit's guest link plus which game it is for, so the page can open it straight away. */
async function issueLink(ctx: { grants: { guestLink(c: { name: string }, id: string, o?: { label?: string }): Promise<{ url: string; expiresAt: string }> } }, gameId: string) {
  const link = await ctx.grants.guestLink(games, gameId, { label: "friend" });
  return { url: `${link.url}&game=${encodeURIComponent(gameId)}`, expiresAt: link.expiresAt };
}

/** Start a game on a picture. The starter goes first; the friend can join any time through the link. */
export const start = app.mutation({
  access: "games.host",
  args: { pictureId: s.string({ minLength: 1, maxLength: 80 }) },
  returns: s.object({ gameId: s.string(), link: Link }),
  capability: { name: "games.start", description: "Start a turn-based coloring game on a starter picture and get a link to send a friend." },
  handler: async (ctx, { pictureId }) => {
    const page = pageFor(pictureId);
    const me = ctx.auth.requirePrincipal();
    const now = Date.now();
    const gameId = await ctx.db.insert(games, {
      pictureId,
      title: page.title,
      hostId: me.id,
      hostName: principalName(me),
      status: "waiting",
      turn: "host",
      turnNumber: 0,
      filled: [],
      total: page.regions.length,
      createdAt: now,
      updatedAt: now,
    });
    return { gameId, link: await issueLink(ctx, gameId) };
  },
});

/** A fresh link for a game (to send again, or after the last one expired). Earlier links keep working until they expire. */
export const invite = app.mutation({
  access: "games.host",
  args: { gameId: s.string() },
  returns: Link,
  handler: async (ctx, { gameId }) => {
    const game = await ctx.db.get(games, gameId);
    if (!game || seatOf(ctx, game) !== "host") fail("NOT_FOUND", "There is no such game.");
    return issueLink(ctx, gameId);
  },
});

/** The games I started, most recently active first. */
export const list = app.query({
  access: "games.host",
  returns: s.array(Game),
  capability: { name: "games.list", description: "List the games I started, with whose turn it is." },
  handler: async (ctx) => {
    const me = ctx.auth.requirePrincipal();
    const mine = await ctx.db.find(games, { hostId: me.id });
    return mine.sort((a, b) => b.updatedAt - a.updatedAt).map((g) => view(g, "host", []));
  },
});

/** One game, as the caller sees it (the starter, or the friend through their link). Live: it updates as turns land. */
export const get = app.query({
  access: "games.play",
  args: { gameId: s.string() },
  resource: { collection: games, id: "gameId", guests: true },
  returns: Game,
  handler: async (ctx, { gameId }) => {
    const game = await ctx.db.get(games, gameId);
    if (!game) return fail("NOT_FOUND", "There is no such game.");
    const seat = seatOf(ctx, game);
    const history = await ctx.db.find(turns, { gameId }, { orderBy: [{ field: "number", direction: "asc" }] });
    return view(game, seat, history);
  },
});

/** The friend arrives through the link: their name goes on the game and the starter is told. */
export const join = app.mutation({
  access: "games.play",
  args: { gameId: s.string() },
  resource: { collection: games, id: "gameId", guests: true },
  handler: async (ctx, { gameId }) => {
    const game = await ctx.db.get(games, gameId);
    if (!game) return fail("NOT_FOUND", "There is no such game.");
    if (seatOf(ctx, game) !== "friend") return;
    const p = ctx.auth.requirePrincipal() as { displayName?: string; id: string; guest?: { link: string } };
    const name = principalName(p);
    const first = !game.friendName;
    await ctx.db.patch(games, gameId, {
      friendName: name,
      ...(p.guest ? { friendLinkId: p.guest.link } : {}),
      ...(game.status === "waiting" ? { status: "playing" as const } : {}),
      updatedAt: Date.now(),
    });
    if (first) {
      ctx.afterCommit.notifications.send({
        recipient: game.hostId,
        type: "game.joined",
        title: `${name} joined your game`,
        body: game.turn === "host" ? `${game.title}: it's your turn.` : `${game.title}: ${name} is coloring.`,
        data: { gameId },
        idempotencyKey: `game.joined:${gameId}`,
      });
    }
  },
});

/**
 * Play one turn: 1 to TURN_SIZE correct fills. `turnNumber` is the number of this turn (the game's turnNumber + 1), so a
 * turn sent twice, or after the other player already moved, is refused with CONFLICT instead of being applied again.
 */
export const playTurn = app.mutation({
  access: "games.play",
  args: {
    gameId: s.string(),
    turnNumber: s.integer({ minimum: 1 }),
    fills: s.array(s.object({ regionId: s.integer({ minimum: 0 }), colorId: s.integer({ minimum: 0 }) }), { maxItems: 100 }),
  },
  resource: { collection: games, id: "gameId", guests: true },
  returns: s.object({ turnNumber: s.integer(), done: s.boolean() }),
  capability: { name: "games.turn", description: "Color 1-10 regions as one turn of a game, then pass to the other player." },
  handler: async (ctx, { gameId, turnNumber, fills }) => {
    const game = await ctx.db.get(games, gameId);
    if (!game) return fail("NOT_FOUND", "There is no such game.");
    const seat = seatOf(ctx, game);
    if (game.status === "done") return fail("FAILED_PRECONDITION", "This picture is already finished.");
    if (turnNumber !== game.turnNumber + 1) return fail("CONFLICT", "The game moved on since you started this turn.");
    if (game.turn !== seat) return fail("FAILED_PRECONDITION", "It is not your turn.");
    const checked = checkTurn(pageFor(game.pictureId), game.filled, fills);
    if (!checked.ok) return fail("INVALID_ARGUMENT", checked.reason);

    const p = ctx.auth.requirePrincipal() as { id: string; displayName?: string };
    const name = seat === "host" ? game.hostName : principalName(p);
    const now = Date.now();
    await ctx.db.insert(turns, { gameId, number: turnNumber, seat, by: p.id, name, regions: fills.map((f) => f.regionId), at: now });
    const next = other(seat);
    await ctx.db.patch(games, gameId, {
      filled: checked.filled,
      turnNumber,
      turn: next,
      status: checked.done ? "done" : game.status,
      updatedAt: now,
      ...(checked.done ? { completedAt: now } : {}),
      ...(seat === "friend" && !game.friendName ? { friendName: name } : {}),
    });
    // The starter has an inbox; the friend (a guest, a new identity on each visit) is told by their open page instead.
    if (seat === "friend") {
      ctx.afterCommit.notifications.send(
        checked.done
          ? { recipient: game.hostId, type: "game.finished", title: `You and ${name} finished ${game.title}!`, data: { gameId }, idempotencyKey: `game.finished:${gameId}` }
          : { recipient: game.hostId, type: "game.your-turn", title: `Your turn in ${game.title}`, body: `${name} colored ${fills.length}.`, data: { gameId, turnNumber }, priority: "high", idempotencyKey: `game.your-turn:${gameId}:${turnNumber}` },
      );
    }
    return { turnNumber, done: checked.done };
  },
});

/** Delete a game and its history. Links to it stop working at once. */
export const remove = app.mutation({
  access: "games.host",
  args: { gameId: s.string() },
  handler: async (ctx, { gameId }) => {
    const game = await ctx.db.get(games, gameId);
    if (!game || seatOf(ctx, game) !== "host") return fail("NOT_FOUND", "There is no such game.");
    for (const link of (await ctx.grants.list(games, gameId)).guestLinks) if (link.state === "active") await ctx.grants.revoke(games, gameId, link.id);
    for (const t of await ctx.db.find(turns, { gameId })) await ctx.db.delete(turns, t.id);
    await ctx.db.delete(games, gameId);
  },
});
