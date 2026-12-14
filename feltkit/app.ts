/**
 * The application's server side: who may do what, and the data FeltDB keeps.
 *
 * Coloring on your own never touches this: it runs on the device with no account and no network (see README). This is
 * only for **playing with a friend**: a game both people can reach lives in this app's FeltDB instance, owned by the
 * person who started it. In development that is .feltkit/development/state (`npx feltkit inspect`).
 */
import { feltkit, s } from "@feltdb/feltkit";

const DAY = 24 * 3_600_000;

export const app = feltkit({
  name: "color-by-number",
  description: "Color Anything: color-by-number, alone on your device or turn by turn with a friend.",
  roles: {
    // People with an account start games, invite a friend and see their own inbox.
    member: ["games.*", "notifications.*"],
    // A friend who opened a game link: no account, reaches only that one game (resource-bound functions in games.ts).
    // notifications.send: afterCommit effects run as the caller, so the friend's turn can only tell the starter if the
    // friend may send (docs/feltkit-gaps.md, G5). A guest still reaches nothing but its own game's functions.
    friend: ["games.play", "notifications.send"],
    // Operators also run print-order reconciliation and read order evidence (feltkit/prints.ts).
    admin: ["configuration.*", "feltkit.operations.*", "prints.*"],
  },
  auth: {
    // The person starting a game signs up / in with an e-mail address and a password. A new account is a member.
    accounts: { roles: ["member"] },
    // The session cookie is Secure in production, so over plain http browsers drop it and sign-in does not stick (except
    // Chrome on localhost). To try the production build on your own network, start it with ALLOW_HTTP_SIGN_IN=1: the
    // session then travels unencrypted, so never set it on a server other people can reach.
    session: { cookie: process.env.ALLOW_HTTP_SIGN_IN === "1" ? "insecure" : "auto" },
    // The friend needs no account and no app: a guest link admits them to one game. A link lasts 30 days (FeltKit's
    // maximum); each visit through it gives a guest session of at most 12 hours (FeltKit's limit; see docs/feltkit-gaps.md).
    guests: { roles: ["friend"], ttlMs: 30 * DAY },
  },
  dev: {
    users: [
      { id: "ada", name: "Ada Lovelace", roles: ["member", "admin"] },
      { id: "sam", name: "Sam Rivera", roles: ["member"] },
    ],
  },
  services: {
    // "It's your turn" and "your friend joined", in the starter's inbox (Studio offers these types when sending by hand).
    notifications: { types: ["game.your-turn", "game.joined", "game.finished"] },
    configuration: true,
  },
});

/** One picture colored together. `filled` is the authoritative set of colored regions, checked turn by turn. */
export const games = app.collection("games", {
  pictureId: s.string({ minLength: 1, maxLength: 80 }),
  title: s.string({ minLength: 1, maxLength: 120 }),
  hostId: s.string(),
  hostName: s.string({ maxLength: 80 }),
  friendName: s.optional(s.string({ maxLength: 80 })),
  /** The guest link the friend's seat belongs to (a new invitation replaces it). */
  friendLinkId: s.optional(s.string()),
  status: s.enum(["waiting", "playing", "done"]),
  turn: s.enum(["host", "friend"]),
  turnNumber: s.integer({ minimum: 0 }),
  filled: s.array(s.integer({ minimum: 0 })),
  total: s.integer({ minimum: 1 }),
  createdAt: s.number(),
  updatedAt: s.number(),
  completedAt: s.optional(s.number()),
});

/** Every turn ever played, kept as the game's history (who colored what, when). Never rewritten. */
export const turns = app.collection("turns", {
  gameId: s.string(),
  number: s.integer({ minimum: 1 }),
  seat: s.enum(["host", "friend"]),
  by: s.string(),
  name: s.string({ maxLength: 80 }),
  regions: s.array(s.integer({ minimum: 0 })),
  at: s.number(),
});
