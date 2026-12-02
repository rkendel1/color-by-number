/**
 * Play with a friend, against a real FeltDB instance (`createTestApp`). The friend is a real guest: the link the starter
 * gets is redeemed exactly as the browser does (`POST /api/auth/guest` → runtime.redeemGuestLink), and their calls carry
 * the guest principal FeltKit resolves. The test harness has no guest caller of its own (docs/feltkit-gaps.md, G3).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestApp, type TestApp } from "@feltdb/feltkit/testing";
import { api } from "../feltkit/_generated/api.js";
import { TURN_SIZE, checkTurn, parseInviteSearch, becameYourTurn, type Fill, type GameView } from "../shared/friendGame.js";
import { loadPage } from "../src/pictures/index.js";

const PICTURE = "rosette";

/**
 * A test app that can issue guest links. Links are built on the app's public URL, which `createTestApp` has no option for
 * (docs/feltkit-gaps.md, G4), so it is set the way `feltkit dev` sets it: the server's own address.
 */
async function open(): Promise<TestApp> {
  const t = await createTestApp();
  t.runtime.serverUrl = "http://localhost:3000";
  return t;
}

async function asGuest(t: TestApp, url: string, name: string) {
  const invite = parseInviteSearch(new URL(url).search)!;
  const issued = await t.runtime.redeemGuestLink(invite.token, name);
  const call = async (fn: { name: string }, args: Record<string, unknown>) => {
    const r = await t.runtime.call(fn.name, args, { principal: issued.principal, via: "test" });
    if (!r.ok) throw Object.assign(new Error(r.error.message), { code: r.error.code });
    return r.value;
  };
  return { gameId: invite.gameId!, principal: issued.principal, call };
}

/** The next `n` correct fills, in page order. */
function nextFills(filled: number[], n: number): Fill[] {
  const page = loadPage(PICTURE)!;
  const done = new Set(filled);
  return page.regions.filter((r) => !done.has(r.id)).slice(0, n).map((r) => ({ regionId: r.id, colorId: r.paletteId }));
}

test("turn rules: only correct, unfilled regions, 1 to TURN_SIZE of them", () => {
  const page = { regions: [{ id: 1, paletteId: 1 }, { id: 2, paletteId: 2 }, { id: 3, paletteId: 1 }] };
  assert.deepEqual(checkTurn(page, [], [{ regionId: 2, colorId: 2 }]), { ok: true, filled: [2], done: false });
  assert.equal(checkTurn(page, [], []).ok, false);
  assert.match((checkTurn(page, [], [{ regionId: 2, colorId: 1 }]) as { reason: string }).reason, /takes color 2/);
  assert.match((checkTurn(page, [2], [{ regionId: 2, colorId: 2 }]) as { reason: string }).reason, /already colored/);
  assert.match((checkTurn(page, [], [{ regionId: 9, colorId: 1 }]) as { reason: string }).reason, /not in this picture/);
  assert.match((checkTurn(page, [], [{ regionId: 1, colorId: 1 }, { regionId: 1, colorId: 1 }]) as { reason: string }).reason, /already colored/);
  assert.deepEqual(checkTurn(page, [1, 2], [{ regionId: 3, colorId: 1 }]), { ok: true, filled: [1, 2, 3], done: true });
  assert.equal(becameYourTurn({ yourTurn: false, turnNumber: 1 }, { yourTurn: true, turnNumber: 2, status: "playing" }), true);
  assert.equal(becameYourTurn({ yourTurn: true, turnNumber: 2 }, { yourTurn: true, turnNumber: 2, status: "playing" }), false);
  assert.equal(becameYourTurn(null, { yourTurn: true, turnNumber: 2, status: "playing" }), false);
});

test("a friend with no account plays turns through the link; the starter is told it's their turn", async () => {
  const t = await open();
  try {
    const ada = t.as("ada");
    const { gameId, link } = await ada.mutation(api.games.start, { pictureId: PICTURE });
    assert.match(link.url, /\?guest=fkg_[^&]+&game=/);

    // Ada goes first (before her friend has even opened the link).
    await ada.mutation(api.games.playTurn, { gameId, turnNumber: 1, fills: nextFills([], 3) });
    let game = (await ada.query(api.games.get, { gameId })) as GameView;
    assert.deepEqual([game.status, game.turn, game.turnNumber, game.filled.length, game.yourTurn], ["waiting", "friend", 1, 3, false]);
    await assert.rejects(ada.mutation(api.games.playTurn, { gameId, turnNumber: 2, fills: nextFills(game.filled, 1) }), { code: "FAILED_PRECONDITION" });

    const friend = await asGuest(t, link.url, "Bea");
    assert.equal(friend.gameId, gameId);
    await friend.call(api.games.join, { gameId });
    const seen = (await friend.call(api.games.get, { gameId })) as GameView;
    assert.deepEqual([seen.you, seen.yourTurn, seen.friendName, seen.status], ["friend", true, "Bea", "playing"]);

    // A wrong color is refused and changes nothing.
    const wrong = nextFills(seen.filled, 1).map((f) => ({ ...f, colorId: f.colorId + 1 }));
    await assert.rejects(friend.call(api.games.playTurn, { gameId, turnNumber: 2, fills: wrong }), { code: "INVALID_ARGUMENT" });
    await assert.rejects(friend.call(api.games.playTurn, { gameId, turnNumber: 2, fills: nextFills(seen.filled, TURN_SIZE + 1) }), { code: "INVALID_ARGUMENT" });

    await friend.call(api.games.playTurn, { gameId, turnNumber: 2, fills: nextFills(seen.filled, TURN_SIZE) });
    // The same turn sent again (a double tap, a retry) is a conflict, not a second turn.
    await assert.rejects(friend.call(api.games.playTurn, { gameId, turnNumber: 2, fills: nextFills(seen.filled, 1) }), { code: "CONFLICT" });

    game = (await ada.query(api.games.get, { gameId })) as GameView;
    assert.deepEqual([game.turn, game.turnNumber, game.filled.length, game.yourTurn], ["host", 2, 3 + TURN_SIZE, true]);
    assert.deepEqual(game.turns.map((x) => [x.number, x.seat, x.name, x.regions.length]), [[1, "host", "Ada Lovelace", 3], [2, "friend", "Bea", TURN_SIZE]]);

    const inbox = await ada.query(api.inbox.list, { unread: true });
    assert.deepEqual(inbox.map((n) => n.type).sort(), ["game.joined", "game.your-turn"]);
    assert.ok(inbox.every((n) => n.data?.gameId === gameId));
  } finally {
    await t.close();
  }
});

test("a guest reaches only its own game, and nothing else", async () => {
  const t = await open();
  try {
    const ada = t.as("ada");
    const one = await ada.mutation(api.games.start, { pictureId: PICTURE });
    const two = await ada.mutation(api.games.start, { pictureId: "cozy-cat" });
    const friend = await asGuest(t, one.link.url, "Bea");
    await assert.rejects(friend.call(api.games.get, { gameId: two.gameId }), { code: "NOT_FOUND" });
    await assert.rejects(friend.call(api.games.list, {}), { code: "FORBIDDEN" });
    await assert.rejects(friend.call(api.games.start, { pictureId: PICTURE }), { code: "FORBIDDEN" });
    // Another member is not a player in Ada's game either.
    await assert.rejects(t.as("sam").query(api.games.get, { gameId: one.gameId }), { code: "NOT_FOUND" });
    assert.deepEqual(await t.as("sam").query(api.games.list), []);
    // Deleting the game ends the link.
    await ada.mutation(api.games.remove, { gameId: one.gameId });
    await assert.rejects(friend.call(api.games.get, { gameId: one.gameId }));
    await assert.rejects(t.runtime.redeemGuestLink(parseInviteSearch(new URL(one.link.url).search)!.token, "Bea"), { code: "UNAUTHORIZED" });
  } finally {
    await t.close();
  }
});

test("playing to the end finishes the game, for both, and it survives a restart", async () => {
  const t = await open();
  try {
    const ada = t.as("ada");
    const { gameId, link } = await ada.mutation(api.games.start, { pictureId: PICTURE });
    const friend = await asGuest(t, link.url, "Bea");
    await friend.call(api.games.join, { gameId });
    const total = loadPage(PICTURE)!.regions.length;
    let game = (await ada.query(api.games.get, { gameId })) as GameView;
    while (game.status !== "done") {
      const fills = nextFills(game.filled, TURN_SIZE);
      if (game.turn === "host") await ada.mutation(api.games.playTurn, { gameId, turnNumber: game.turnNumber + 1, fills });
      else await friend.call(api.games.playTurn, { gameId, turnNumber: game.turnNumber + 1, fills });
      game = (await ada.query(api.games.get, { gameId })) as GameView;
    }
    assert.equal(game.filled.length, total);
    assert.equal(game.turns.reduce((n, x) => n + x.regions.length, 0), total, "every region is in exactly one turn");
    assert.ok(game.completedAt);
    await assert.rejects(ada.mutation(api.games.playTurn, { gameId, turnNumber: game.turnNumber + 1, fills: [] }), { code: "FAILED_PRECONDITION" });

    await t.restart();
    const after = (await t.as("ada").query(api.games.get, { gameId })) as GameView;
    assert.deepEqual([after.status, after.filled.length, after.turns.length], ["done", total, game.turns.length]);
  } finally {
    await t.close();
  }
});

test("only starter pictures can be played with a friend", async () => {
  const t = await open();
  try {
    await assert.rejects(t.as("ada").mutation(api.games.start, { pictureId: "upicture-123" }), { code: "INVALID_ARGUMENT" });
    await assert.rejects(t.mutation(api.games.start, { pictureId: PICTURE }), { code: "UNAUTHORIZED" });
  } finally {
    await t.close();
  }
});
