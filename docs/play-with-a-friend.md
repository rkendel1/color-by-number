# Play with a friend

Two people color one picture, taking turns. The person who starts the game owns it; the friend needs no app and no account.

## How it works

1. **Start** (web: Home → *Play with a friend*, or the coloring menu → *Play this with a friend*; native: the *With a friend*
   tab). Sign in (an account on this app's FeltKit instance; dev users in development), choose a starter picture.
2. **Send the link.** The app opens the system share sheet (web: Web Share, or copies to the clipboard; native: `Share`).
   The link is `https://<instance>/?guest=<token>&game=<id>`: a FeltKit guest link, valid for 30 days.
3. **The friend opens it** in any browser, types a name and is in. The token is taken out of the address bar at once and
   kept only for that tab until used (`src/friends/invite.ts`).
4. **Turns.** The starter goes first. A turn is 1 to 10 correct fills (`TURN_SIZE`, `shared/friendGame.ts`), undoable
   until sent; the board refuses more ("That's 10 this turn") and refuses everything on the other player's turn. *Send*
   passes the turn. A half-played turn survives a reload (a local draft, web).
5. **Your turn.** The other player's open page or app sees the turn change live and says so: a system notification, a
   vibration / haptic, and a "● Your turn" tab title (web). The starter also gets an inbox notification on the instance
   (`game.your-turn`, `game.joined`, `game.finished`).

## Who owns what

| State | Where | Authority |
|---|---|---|
| Game (picture, filled regions, whose turn, turn number) | `games` collection, the starter's FeltDB instance | Server: `games:playTurn` checks every fill against the picture (`checkTurn`) and the turn order |
| Every turn ever played (who, which regions, when) | `turns` collection | Append-only history |
| The friend's access | A FeltKit guest link on that one game | Revocable; deleting the game revokes it |
| A turn in progress | The player's device until sent | Not shared |
| Coloring on your own | The device only (IndexedDB on web, files on native) | Unchanged: no server |

Guarantees tested in `tests/games.test.ts`: wrong colors, refilled regions, oversize turns and out-of-turn plays are refused
and change nothing; a turn sent twice is a `CONFLICT`, not a second turn; a guest reaches only its own game (another game
is `NOT_FOUND`, listing and starting are `FORBIDDEN`); every region ends up in exactly one turn; the game survives a restart.

## Limits (honest list)

* **Notifications reach only a page or app that is running** (a background tab counts). No push: FeltKit has no Web Push,
  APNs or FCM channel (docs/feltkit-gaps.md, G2).
* **The friend's visit lasts up to 12 hours**; then they open the same link again (G6).
* **Starter pictures only.** A photo picture lives only on its owner's device; sending it would mean uploading it.
* The friend can't join from inside the native app (G1, G11); they use the browser, which the design allows.
* Real phones were not tested: the web flow was run in Chrome with a phone viewport (`scripts/e2e-friends.mts`), the native
  app only compiled.
