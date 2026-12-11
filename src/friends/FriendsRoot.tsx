/**
 * Play with a friend: the lobby (start a game, send the link, see whose turn it is), the friend's join page, and the
 * game itself. Loaded only when one of these screens opens, so coloring on your own never loads the FeltKit client.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { FeltKitProvider, SignIn, useMutation, useQueryState, useSession } from "@feltdb/feltkit/react";
import { api } from "../../feltkit/_generated/api";
import { becameYourTurn, statusLine, turnLimit, type GameView } from "../../shared/friendGame";
import { can, describe, needsLinkAgain } from "../../shared/rules";
import { ColoringSession, type SavedProgress, type TapResult } from "../engine/session";
import { PICTURES, getPicture, loadPage } from "../pictures";
import { CanvasController } from "../ui/controller";
import { Palette } from "../Palette";
import { Icon } from "../icons";
import { ScreenHeader } from "../app/ScreenHeader";
import { ShareSheet } from "../app/ShareSheet";
import { LinkActions } from "../app/LinkActions";
import { useMono } from "../app/monoPreference";
import { Thumb } from "../app/Thumb";
import { thumbnailUrl } from "../app/thumbnail";
import { navigate, type Route } from "../app/router";
import { DeleteAccount } from "./DeleteAccount";
import { LegalLinks } from "../app/LegalLinks";
import { friendsClient, redeemGuest } from "./connection";
import { clearInvite, pendingInvite, rememberName, rememberedName } from "./invite";
import { askToNotify, notifyPermission, tellYourTurn } from "./notify";

type FriendRoute = Extract<Route, { name: "friends" | "play" | "join" }>;

export default function FriendsRoot({ route }: { route: FriendRoute }) {
  const client = useMemo(() => friendsClient(), []);
  return (
    <FeltKitProvider client={client}>
      {route.name === "friends" && <Lobby start={route.start} />}
      {route.name === "join" && <Join />}
      {route.name === "play" && <Game key={route.gameId} gameId={route.gameId} />}
    </FeltKitProvider>
  );
}

/** Whether the game server answers at all: the app also runs as plain offline files, where there is none. */
function useServerCheck(): "checking" | "ok" | "unreachable" {
  const [state, setState] = useState<"checking" | "ok" | "unreachable">("checking");
  useEffect(() => {
    let live = true;
    friendsClient()
      .session()
      .then(() => live && setState("ok"))
      .catch(() => live && setState("unreachable"));
    return () => {
      live = false;
    };
  }, []);
  return state;
}

function Unreachable() {
  return (
    <div className="friends-note" role="alert" data-testid="friends-offline">
      <strong>Can't reach the game server.</strong>
      <p>Playing with a friend needs a connection. Coloring on your own works without one.</p>
    </div>
  );
}

/**
 * A sign-in can succeed on the server and still leave the browser signed out: over plain http the browser may throw away
 * the (Secure) session cookie, and FeltKit reports nothing. So ask the server who we are before believing it.
 */
async function sessionKept(): Promise<boolean> {
  return !!(await friendsClient().session()).principal;
}

const NOT_KEPT =
  "The server accepted that, but this browser didn't keep you signed in. This usually means the page was opened over plain http: use an https address, or Chrome at http://localhost.";

// ---------------------------------------------------------------- lobby (the person starting games)

function Lobby({ start }: { start?: string }) {
  const server = useServerCheck();
  const { session, signInAsDevUser, signOut, refresh } = useSession();
  const principal = session?.principal ?? null;
  const host = !!principal && can(session?.permissions ?? [], "games.host");
  const [notKept, setNotKept] = useState(false);
  const signedIn = () => {
    refresh();
    sessionKept().then(
      (kept) => setNotKept(!kept),
      () => {}, // unreachable: the server check on this screen says so
    );
  };
  return (
    <main className="screen friends" data-testid="friends-lobby">
      <ScreenHeader title="Play with a friend" subtitle="Take turns coloring one picture. Your friend just opens a link: no app, no account." />
      {server === "unreachable" ? (
        <Unreachable />
      ) : !session ? (
        <div className="boot" aria-busy="true" />
      ) : host ? (
        <HostLobby start={start} name={principal!.displayName ?? principal!.id} account={principal!.id.startsWith("acct_")} onSignOut={() => void signOut()} />
      ) : (
        <section className="friends-signin">
          <p>Sign in to start a game. Your games and every turn are saved to your account, so you can pick them up anywhere.</p>
          {session.devUsers?.length ? (
            <div className="dev-users">
              {session.devUsers.map((u) => (
                <button key={u.id} className="quiet" data-testid={`dev-${u.id}`} onClick={() => void signInAsDevUser(u.id).then(signedIn)}>
                  Continue as {u.name}
                </button>
              ))}
            </div>
          ) : null}
          {notKept ? (
            <p className="friends-error" role="alert" data-testid="session-not-kept">
              {NOT_KEPT} If you were creating an account, it exists now: sign in with it once you're there.
            </p>
          ) : null}
          {session.accounts ? <SignIn className="feltkit-signin" title="Your account" onSignedIn={signedIn} /> : null}
          <p className="muted">
            <LegalLinks />
          </p>
        </section>
      )}
    </main>
  );
}

function HostLobby({ start, name, account, onSignOut }: { start?: string; name: string; account: boolean; onSignOut(): void }) {
  const games = useQueryState(api.games.list);
  const startGame = useMutation(api.games.start);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [invite, setInvite] = useState<{ gameId: string; url: string; title: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const begin = useCallback(
    async (pictureId: string) => {
      setBusy(pictureId);
      setError(null);
      try {
        const { gameId, link } = await startGame({ pictureId });
        setChoosing(false);
        setInvite({ gameId, url: link.url, title: getPicture(pictureId)?.title ?? "a picture" });
      } catch (e) {
        setError(describe(e));
      } finally {
        setBusy(null);
      }
    },
    [startGame],
  );

  // "Play this picture with a friend" from the coloring screen arrives here with the picture chosen.
  const started = useRef(false);
  useEffect(() => {
    if (start && !started.current && getPicture(start)) {
      started.current = true;
      void begin(start);
    }
  }, [start, begin]);

  const list = games.data ?? [];
  return (
    <>
      <button className="primary" onClick={() => setChoosing(true)} data-testid="friends-new">
        Start a game
      </button>
      <NotifyPrompt />
      {error && (
        <p className="friends-error" role="alert">
          {error}
        </p>
      )}
      <h2 className="section">Your games</h2>
      {games.error ? (
        <p className="friends-error">{describe(games.error)}</p>
      ) : !games.data ? (
        <div className="boot small" aria-busy="true" />
      ) : list.length === 0 ? (
        <p className="muted">No games yet. Start one and send the link to a friend.</p>
      ) : (
        <div className="grid" data-testid="friends-games">
          {list.map((g) => (
            <GameCard key={g.id} game={g} />
          ))}
        </div>
      )}
      <p className="home-foot">
        Signed in as {name}.{" "}
        <button className="text-link" onClick={onSignOut}>
          Sign out
        </button>
        {account && (
          <>
            {" · "}
            <DeleteAccount onError={(e) => setError(describe(e))} />
          </>
        )}
        <LegalLinks before=" · " />
      </p>

      {choosing && (
        <div className="modal" onClick={() => setChoosing(false)}>
          <div className="dialog pick" role="dialog" aria-modal="true" aria-labelledby="pick-title" onClick={(e) => e.stopPropagation()}>
            <h2 id="pick-title">Choose a picture</h2>
            <p>You go first. Each turn colors up to 10 regions, then it's your friend's go.</p>
            <div className="grid">
              {PICTURES.map((p) => (
                <button key={p.id} className="card picture" disabled={!!busy} onClick={() => void begin(p.id)} data-picture={p.id}>
                  <Thumb make={() => thumbnailUrl(loadPage(p.id)!, "all")} deps={[p.id]} width={280} />
                  <span className="card-title">{busy === p.id ? "Starting…" : p.title}</span>
                </button>
              ))}
            </div>
            <div className="dialog-actions">
              <button className="quiet" onClick={() => setChoosing(false)}>
                Not now
              </button>
            </div>
          </div>
        </div>
      )}
      {invite && <InviteDialog {...invite} onClose={() => setInvite(null)} onOpen={() => navigate({ name: "play", gameId: invite.gameId })} />}
    </>
  );
}

function GameCard({ game }: { game: GameView }) {
  const page = loadPage(game.pictureId);
  return (
    <button className="card picture game-card" onClick={() => navigate({ name: "play", gameId: game.id })} data-game={game.id} data-your-turn={game.yourTurn}>
      {page ? <Thumb make={() => thumbnailUrl(page, game.filled, 280)} deps={[game.id, game.filled.length]} width={280} /> : <span className="thumb-blank" />}
      <span className="card-title">{game.title}</span>
      <span className="card-sub">
        {game.friendName ? `with ${game.friendName}` : "Link not opened yet"}
        <span className={`badge ${game.yourTurn ? "turn" : game.status === "done" ? "completed" : "new"}`}>{game.status === "done" ? "Done" : game.yourTurn ? "Your turn" : "Waiting"}</span>
      </span>
    </button>
  );
}

/** The link to send, with every way this browser has of sending it. */
function InviteDialog({ url, title, onClose, onOpen }: { url: string; title: string; onClose(): void; onOpen?(): void }) {
  return (
    <div className="modal" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="invite-title" onClick={(e) => e.stopPropagation()} data-testid="invite-dialog">
        <h2 id="invite-title">Send this to a friend</h2>
        <p>They open it in any browser and pick a name. No app or account. The link works for 30 days.</p>
        <LinkActions url={url} title="Color with me" text={`Color "${title}" with me, one turn each. No app or account needed:`} />
        <div className="dialog-actions">
          <button className="quiet" onClick={onOpen ?? onClose}>
            {onOpen ? "Take my turn now" : "Done"}
          </button>
        </div>
      </div>
    </div>
  );
}

function NotifyPrompt() {
  const [permission, setPermission] = useState(notifyPermission);
  if (permission !== "default") return null;
  return (
    <button className="door wide notify" onClick={() => void askToNotify().then(setPermission)} data-testid="notify-ask">
      <strong>Tell me when it's my turn</strong>
      <span>A notification while this page is open, even in another tab</span>
    </button>
  );
}

// ---------------------------------------------------------------- join (the friend, from the link)

function Join() {
  const { refresh } = useSession();
  const join = useMutation(api.games.join);
  const invite = useMemo(() => pendingInvite(), []);
  const [name, setName] = useState(rememberedName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async () => {
    if (!invite || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await redeemGuest(invite.token, name.trim());
      rememberName(name.trim());
      refresh();
      // Also picks up the new session's CSRF token before the first write.
      if (!(await sessionKept())) {
        setError(NOT_KEPT);
        return;
      }
      if (invite.gameId) await join({ gameId: invite.gameId });
      clearInvite();
      if (invite.gameId) navigate({ name: "play", gameId: invite.gameId }, { replace: true });
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="screen friends join" data-testid="friends-join">
      <header className="home-head">
        <h1>You're invited to color</h1>
        <p>A friend started a picture. You take turns: up to 10 regions each, then it's theirs.</p>
      </header>
      {!invite || !invite.gameId ? (
        <div className="friends-note" role="alert">
          <strong>This link is missing its game.</strong>
          <p>Ask your friend to send the link again.</p>
        </div>
      ) : (
        <form
          className="join-form"
          onSubmit={(e) => {
            e.preventDefault();
            void go();
          }}
        >
          <label htmlFor="join-name">Your name (your friend sees it)</label>
          <input id="join-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="nickname" autoFocus placeholder="e.g. Bea" data-testid="join-name" />
          <button className="primary" disabled={busy || !name.trim()} data-testid="join-go">
            {busy ? "Joining…" : "Start coloring"}
          </button>
          {error && (
            <p className="friends-error" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
      <p className="home-foot">
        <button className="text-link" onClick={() => navigate({ name: "home" })}>
          Or color on your own
        </button>
      </p>
    </main>
  );
}

// ---------------------------------------------------------------- the game

function Game({ gameId }: { gameId: string }) {
  const game = useQueryState(api.games.get, { gameId });
  const data = game.data as GameView | undefined;
  const previous = useRef<GameView | null>(null);

  // The turn came back to you while you watched (or while the tab was in the background): say so.
  useEffect(() => {
    if (!data) return;
    if (becameYourTurn(previous.current, data)) {
      const them = data.you === "host" ? (data.friendName ?? "Your friend") : data.hostName;
      void tellYourTurn(`Your turn in ${data.title}`, `${them} finished their turn.`, data.id);
    }
    previous.current = data;
  }, [data]);

  if (game.error && !data) {
    return (
      <main className="screen friends" data-testid="game-error">
        <ScreenHeader title="Play with a friend" />
        <div className="friends-note" role="alert">
          <strong>{needsLinkAgain(game.error) ? "Open the game link again" : "Can't open this game"}</strong>
          <p>{needsLinkAgain(game.error) ? "Your visit ended (they last up to 12 hours). The link your friend sent still works." : describe(game.error)}</p>
        </div>
      </main>
    );
  }
  if (!data) return <div className="boot" aria-busy="true" />;
  // A new board for each turn: it starts from exactly what the server holds.
  return <Board key={`${data.turnNumber}:${data.yourTurn}`} game={data} />;
}

const draftKey = (game: GameView) => `color-anything:draft:${game.id}:${game.turnNumber + 1}`;

function readDraft(game: GameView): number[] {
  try {
    const raw = localStorage.getItem(draftKey(game));
    return raw ? (JSON.parse(raw) as number[]) : [];
  } catch {
    return [];
  }
}

function Board({ game }: { game: GameView }) {
  const page = loadPage(game.pictureId)!;
  const limit = turnLimit(page, game.filled);
  const base = useMemo(() => new Set(game.filled), [game.filled]);
  const session = useMemo(() => {
    // Start from the server's picture, plus what this person already colored of this turn before a reload.
    const draft = game.yourTurn ? readDraft(game).filter((id) => !base.has(id) && page.regions.some((r) => r.id === id)).slice(0, limit) : [];
    const saved: SavedProgress = { v: 1, pageId: page.id, filled: [...game.filled, ...draft], selectedColorId: null, undo: draft, redo: [], completedAt: null, updatedAt: new Date(game.updatedAt).toISOString() };
    const s = new ColoringSession(page, saved, { autoAdvance: true, highlight: game.yourTurn, autoSelect: false });
    return s;
    // One session per board (the board is keyed by turn).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useSyncExternalStore(session.subscribe, () => session.version);
  const mine = session.snapshot().filled.filter((id) => !base.has(id));
  session.setGate(() => game.yourTurn && session.snapshot().filled.length - base.size < limit);

  useEffect(() => {
    if (!game.yourTurn) return;
    try {
      localStorage.setItem(draftKey(game), JSON.stringify(mine));
    } catch {
      // the draft is a convenience
    }
  });

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controller = useRef<CanvasController | null>(null);
  const [toast, setToast] = useState<{ text: string; key: number } | null>(null);
  const [nudge, setNudge] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [linkUrl, setLinkUrl] = useState<string | null>(null);
  const mono = useMono();
  const play = useMutation(api.games.playTurn);
  const invite = useMutation(api.games.invite);
  const them = game.you === "host" ? (game.friendName ?? "your friend") : game.hostName;

  const onTap = useCallback(
    (r: TapResult) => {
      if (r.kind === "blocked") {
        setToast({ text: game.yourTurn ? `That's ${limit} this turn. Send your turn!` : `It's ${them}'s turn. We'll tell you when it's yours.`, key: performance.now() });
      } else if (r.kind === "wrong") {
        setToast({ text: `That one is a ${r.correctColorId}`, key: performance.now() });
        setNudge(r.correctColorId);
      } else if (r.kind === "filled") {
        navigator.vibrate?.(8);
      }
    },
    [game.yourTurn, limit, them],
  );

  useEffect(() => {
    const c = new CanvasController(canvasRef.current!, session, { onTap, onViewChange: () => {} }, null);
    controller.current = c;
    if (new URLSearchParams(location.search).has("debug")) (window as unknown as { __game: unknown }).__game = { session, controller: c, game };
    return () => {
      c.dispose();
      controller.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  useEffect(() => controller.current?.setMono(mono), [mono, session]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => (setToast(null), setNudge(null)), 2200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const send = async () => {
    if (!mine.length || sending) return;
    setSending(true);
    try {
      const fills = mine.map((id) => ({ regionId: id, colorId: session.region(id)!.paletteId }));
      await play({ gameId: game.id, turnNumber: game.turnNumber + 1, fills });
      try {
        localStorage.removeItem(draftKey(game));
      } catch {
        // fine
      }
      // The live query delivers the new turn and this board is replaced.
    } catch (e) {
      setToast({ text: describe(e), key: performance.now() });
      setSending(false);
    }
  };

  const resend = async () => {
    try {
      const link = await invite({ gameId: game.id });
      // Shown rather than sent here: browsers only allow sharing and copying straight from a tap.
      setLinkUrl(link.url);
    } catch (e) {
      setToast({ text: describe(e), key: performance.now() });
    }
  };

  const done = game.status === "done";
  const last = game.turns.at(-1);
  const progress = (session.progress().done / game.total) * 100;
  return (
    <div className="app game" data-testid="game" data-your-turn={game.yourTurn} data-turn={game.turnNumber}>
      <header className="topbar">
        <button className="icon" aria-label="Back" onClick={() => (game.you === "host" ? navigate({ name: "friends" }) : navigate({ name: "home" }))}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m15 5-7 7 7 7" />
          </svg>
        </button>
        <div className="title">
          <h1>{game.title}</h1>
          <span className="count" aria-live="polite" data-testid="game-status">
            {statusLine(game)}
          </span>
        </div>
        <div className="actions">
          {game.yourTurn && (
            <button className="icon" aria-label="Undo" disabled={!session.canUndo} onClick={() => session.undo()}>
              <Icon name="undo" />
            </button>
          )}
          {game.you === "host" && !done && (
            <button className="quiet small" onClick={() => void resend()} data-testid="game-resend">
              Send link
            </button>
          )}
        </div>
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)} aria-label="Progress">
          <div style={{ width: `${progress}%` }} />
        </div>
      </header>

      <main className="stage">
        <canvas ref={canvasRef} role="img" aria-label={`${game.title}: ${session.progress().done} of ${game.total} regions colored`} />
        <div className="floating">
          <button className="fab" aria-label="Fit whole picture" onClick={() => controller.current?.fit()}>
            <Icon name="fit" />
          </button>
          {game.yourTurn && (
            <button className="fab" aria-label="Find a region to color" onClick={() => {
              const id = controller.current?.findRemaining();
              if (id != null) controller.current?.zoomToRegion(id);
            }}>
              <Icon name="find" />
            </button>
          )}
        </div>
        {toast && (
          <div className="toast" role="status" key={toast.key}>
            {toast.text}
          </div>
        )}
      </main>

      {done ? (
        <section className="finished" data-testid="game-done">
          <p>You and {them} finished it together.</p>
          <button className="quiet" onClick={() => controller.current?.celebrate()}>
            Watch it come to life
          </button>
          <button className="quiet" onClick={() => setSharing(true)}>
            Share the picture
          </button>
        </section>
      ) : game.yourTurn ? (
        <>
          <div className="turnbar" data-testid="turnbar">
            <span>
              <strong data-testid="turn-count">
                {mine.length} of {limit}
              </strong>{" "}
              this turn
            </span>
            <button className="primary turn-send" disabled={!mine.length || sending} onClick={() => void send()} data-testid="turn-send">
              {sending ? "Sending…" : mine.length === limit ? `Send to ${them}` : "Done, send turn"}
            </button>
          </div>
          <Palette session={session} nudge={nudge} />
        </>
      ) : (
        <section className="waiting" data-testid="waiting">
          <p>
            {last ? `${last.seat === game.you ? "You" : last.name} colored ${last.regions.length}. ` : ""}
            {game.status === "waiting" && game.you === "host" ? "Send the link so your friend can join." : `Waiting for ${them}.`}
          </p>
          <NotifyPrompt />
        </section>
      )}
      {linkUrl && <InviteDialog url={linkUrl} title={game.title} onClose={() => setLinkUrl(null)} />}
      {sharing && <ShareSheet page={page} filled={game.filled} title={game.title} complete={done} onClose={() => setSharing(false)} />}
    </div>
  );
}
