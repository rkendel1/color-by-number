/**
 * The first half of deleting an account: everything this app keeps about the person. The account itself (e-mail address,
 * password, sessions) is removed right after, by `deleteAccount()` (scripts/patch-feltkit.mjs). Safe to run twice.
 */
import { app, games, turns } from "./app.js";

export const eraseMine = app.mutation({
  access: "games.host",
  args: {},
  handler: async (ctx) => {
    const me = ctx.auth.requirePrincipal();
    for (const game of await ctx.db.find(games, { hostId: me.id })) {
      for (const link of (await ctx.grants.list(games, game.id)).guestLinks) if (link.state === "active") await ctx.grants.revoke(games, game.id, link.id);
      for (const turn of await ctx.db.find(turns, { gameId: game.id })) await ctx.db.delete(turns, turn.id);
      await ctx.db.delete(games, game.id);
    }
    // The account id comes from the e-mail address, so signing up again would otherwise show the old inbox. FeltKit can
    // hide a notification but not erase it (docs/feltkit-gaps.md, G14).
    for (const note of await ctx.services.notifications.list({})) await ctx.services.notifications.dismiss(note.id);
  },
});
