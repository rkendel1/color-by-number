import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ColoringSession, TapResult } from "./engine/session";
import type { ProgressPersistence } from "./engine/store";
import { CanvasController, type SavedView } from "./ui/controller";
import { Palette } from "./Palette";
import { Icon } from "./icons";
import { navigate } from "./app/router";
import { ShareSheet } from "./app/ShareSheet";
import { isMono, setMono, useMono } from "./app/monoPreference";
import { LayerBar } from "./app/LayerBar";
import { FIRST_VIEW, type LayerView } from "./ui/layers";
import { numberOf } from "./ui/mono";
import { Toggle } from "./app/Toggle";
import { COLOR_BONUS_MS, Countdown, PACE_LABEL, PACE_SECONDS, budgetMsFor, formatClock, type CountdownState, type Pace } from "./engine/countdown";

interface Props {
  session: ColoringSession;
  persistence: ProgressPersistence;
  savedView: SavedView | null;
  saveView(view: SavedView): void | Promise<void>;
  projectId: string;
  title: string;
  challenge: Countdown | null;
  userPictureId: string | null;
  saveChallenge(state: CountdownState | null): void | Promise<void>;
}

export function Workspace({ session, persistence, savedView, saveView, projectId, title, challenge, userPictureId, saveChallenge }: Props) {
  useSyncExternalStore(session.subscribe, () => session.version);
  const mono = useMono();
  // Looking at one shade at a time; null while coloring.
  const [layers, setLayers] = useState<LayerView | null>(null);
  const [sendFormat, setSendFormat] = useState<"picture" | "procreate">("picture");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controller = useRef<CanvasController | null>(null);
  const [toast, setToast] = useState<{ text: string; key: number } | null>(null);
  const [nudge, setNudge] = useState<number | null>(null);
  const [menu, setMenu] = useState(() => new URLSearchParams(location.search).has("debug") && new URLSearchParams(location.search).has("menu"));
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [paceDialog, setPaceDialog] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  // "Beat the clock": the rules live in engine/countdown.ts; this only feeds it time and shows it.
  const clock = useRef<Countdown | null>(challenge);
  const [, rerender] = useState(0);
  const persistClock = useCallback(() => void saveChallenge(clock.current?.state ?? null), [saveChallenge]);
  const paused = useRef(false);
  const saveTimer = useRef(0);
  const lastView = useRef<SavedView | null>(savedView);

  const onTap = useCallback((r: TapResult) => {
    const c = clock.current;
    if (r.kind === "filled" && c && !c.finished) {
      if (!c.state.started) (c.begin(), persistClock());
      if (r.completedColor && !r.completedPage) {
        c.bonus();
        setToast({ text: `Color finished. +${COLOR_BONUS_MS / 1000} seconds`, key: performance.now() });
      }
      rerender((n) => n + 1);
    }
    if (r.kind !== "wrong") return;
    // Gentle: say what is needed, point at it in the palette, no red and no buzz.
    setToast({ text: `That one is a ${numberOf(session.page.palette, isMono(), r.correctColorId)}`, key: performance.now() });
    setNudge(r.correctColorId);
  }, [persistClock, session]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const c = new CanvasController(
      canvas,
      session,
      {
        onTap,
        onCelebration: (phase) => setCelebrating(phase === "start"),
        onViewChange: () => {
          // Also fires during construction (the first resize), before `controller` is set; nothing to save yet.
          if (!controller.current) return;
          lastView.current = controller.current.getSavedView();
          window.clearTimeout(saveTimer.current);
          saveTimer.current = window.setTimeout(() => lastView.current && saveView(lastView.current), 400);
        },
      },
      savedView,
    );
    controller.current = c;
    if (new URLSearchParams(location.search).has("debug")) {
      (window as unknown as { __ca: unknown }).__ca = { session, controller: c, persistence, projectId };
    }
    // Leaving the app (switching away, closing the tab) is a normal way to stop: make sure everything is on disk.
    const leave = () => {
      if (lastView.current) saveView(lastView.current);
      void persistence.flush();
      persistClock();
    };
    const hidden = () => document.visibilityState === "hidden" && leave();
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", leave);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", leave);
      window.clearTimeout(saveTimer.current);
      // Leaving this picture (to another, or home): keep exactly where the view was, even if it moved a moment ago.
      if (lastView.current) void saveView(lastView.current);
      persistClock();
      c.dispose();
      controller.current = null;
      delete (window as unknown as { __ca?: unknown }).__ca;
    };
    // The controller is created once per session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  useEffect(() => controller.current?.setMono(mono), [mono, session]);
  useEffect(() => controller.current?.setLayers(layers), [layers, session]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => {
      setToast(null);
      setNudge(null);
    }, 1800);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!menu && !confirmRestart && !paceDialog) return;
    const close = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (paceDialog) setPaceDialog(false);
      else if (confirmRestart) setConfirmRestart(false);
      else setMenu(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [menu, confirmRestart, paceDialog]);

  // If saving fails (storage full or blocked), say so quietly instead of letting someone color for nothing.
  const [saveFailing, setSaveFailing] = useState(false);
  useEffect(() => {
    const update = () => setSaveFailing(persistence.error !== null);
    update();
    return persistence.subscribeStatus(update);
  }, [persistence]);

  const { done, total, fraction } = session.progress();
  const complete = session.isComplete;
  paused.current = menu || confirmRestart || paceDialog || layers !== null;

  // The clock counts only time spent coloring: not while a menu is open, the app is hidden, or the picture is finished.
  useEffect(() => {
    let last = performance.now();
    let sinceSave = 0;
    const id = window.setInterval(() => {
      const now = performance.now();
      const dt = Math.min(now - last, 1000); // a stalled tab must never charge time
      last = now;
      const c = clock.current;
      if (!c || !c.running || paused.current || document.visibilityState !== "visible") return;
      const wasUp = c.timeUp;
      c.tick(dt);
      if (!wasUp && c.timeUp) setToast({ text: "Time's up. No pressure, keep going!", key: performance.now() });
      sinceSave += dt;
      if (sinceSave >= 2000) (sinceSave = 0, persistClock());
      rerender((n) => n + 1);
    }, 250);
    return () => window.clearInterval(id);
  }, [persistClock]);

  // Finishing (or undoing the finish) settles the clock.
  useEffect(() => {
    const c = clock.current;
    if (!c) return;
    if (complete && !c.finished) (c.finish(), persistClock(), rerender((n) => n + 1));
    else if (!complete && c.finished) (c.reopen(), persistClock(), rerender((n) => n + 1));
  }, [complete, persistClock]);
  const find = () => {
    const id = controller.current?.findRemaining();
    if (id != null) controller.current?.zoomToRegion(id);
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="title">
          <h1>{title}</h1>
          <span className="count" aria-live="polite">
            {complete ? "Finished" : `${done} of ${total}`}
          </span>
        </div>
        {clock.current && !complete && <ClockPill clock={clock.current} />}
        <div className="actions">
          <button className="icon" aria-label="Undo" disabled={!session.canUndo} onClick={() => session.undo()}>
            <Icon name="undo" />
          </button>
          <button className="icon" aria-label="Redo" disabled={!session.canRedo} onClick={() => session.redo()}>
            <Icon name="redo" />
          </button>
          {/* The clock needs the room on a small phone; Share stays in the menu then. */}
          {(!clock.current || complete) && (
            <button className="icon" aria-label="Share" data-testid="share-top" onClick={() => (setSendFormat("picture"), setSharing(true))}>
              <Icon name="share" />
            </button>
          )}
          <button className="icon" aria-label="Picture options" aria-haspopup="dialog" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
            <Icon name="more" />
          </button>
        </div>
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)} aria-label="Progress">
          <div style={{ width: `${fraction * 100}%` }} />
        </div>
      </header>

      {saveFailing && (
        <div className="save-warning" role="alert" data-testid="save-warning">
          Couldn't save your colors on this device. Storage may be full. We'll keep trying.{" "}
          <button className="text-link" onClick={() => navigate({ name: "backup" })}>
            Back up now
          </button>
        </div>
      )}
      <main className="stage">
        <canvas ref={canvasRef} role="img" aria-label={`${title}: ${done} of ${total} regions colored`} />
        {/* Top corner, so it doesn't pile up over the picture with the other buttons. */}
        <div className="floating top">
          <button className="fab" aria-label="View one number at a time" aria-pressed={layers !== null} data-testid="layers-open" onClick={() => setLayers((v) => (v ? null : FIRST_VIEW))}>
            <Icon name="layers" />
          </button>
        </div>
        <div className="floating">
          <button className="fab" aria-label="Fit whole picture" onClick={() => controller.current?.fit()}>
            <Icon name="fit" />
          </button>
          {!complete && !layers && (
            <button className="fab" aria-label="Find a region to color" onClick={find}>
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

      {layers ? (
        <LayerBar palette={session.page.palette} mono={mono} view={layers} set={setLayers} onClose={() => setLayers(null)} onSend={() => (setSendFormat("procreate"), setSharing(true))} />
      ) : complete ? (
        <section className="finished" aria-live="polite" data-testid="finished" data-celebrating={celebrating}>
          {celebrating ? (
            <>
              <p>Watch it come to life…</p>
              <small className="hint">Tap the picture to skip</small>
            </>
          ) : (
            <>
              <p>{clock.current?.state.result ? "You beat the clock!" : "Nice. You made this."}</p>
              {clock.current?.state.result && <Result result={clock.current.state.result} />}
              <button className="quiet" onClick={() => controller.current?.celebrate()} data-testid="replay">
                Watch it come to life
              </button>
              <button className="quiet" onClick={() => setConfirmRestart(true)}>
                {clock.current ? "Try again" : "Color it again"}
              </button>
              <button className="quiet" data-testid="share-open" onClick={() => (setSendFormat("picture"), setSharing(true))}>
                Share
              </button>
              <button className="quiet" onClick={() => navigate({ name: "pictures" })}>
                New picture
              </button>
            </>
          )}
        </section>
      ) : (
        <Palette session={session} nudge={nudge} />
      )}

      {menu && (
        <>
          <div className="scrim" onClick={() => setMenu(false)} />
          <div className="sheet" role="dialog" aria-label="Picture options">
            <h2 className="sheet-title">{title}</h2>
            <MenuItem label="New picture" hint="Choose another coloring page" onClick={() => navigate({ name: "pictures" })} />
            {!complete &&
              (clock.current ? (
                <MenuItem
                  label="Stop the clock"
                  hint="Go back to coloring with no timer"
                  onClick={() => {
                    clock.current = null;
                    persistClock();
                    setMenu(false);
                  }}
                />
              ) : (
                <MenuItem label="Beat the clock" hint="A countdown, with stars for finishing fast" onClick={() => (setMenu(false), setPaceDialog(true))} />
              ))}
            {!userPictureId && <MenuItem label="Play this with a friend" hint="Take turns on a fresh copy. They just open a link" onClick={() => navigate({ name: "friends", start: session.page.id })} />}
            <MenuItem label="Share or save…" hint="Send it, save it, copy it or print it" onClick={() => (setMenu(false), setSendFormat("picture"), setSharing(true))} />
            <MenuItem label="Restart this picture" hint="Clear colors and start over" onClick={() => (setMenu(false), setConfirmRestart(true))} />
            {userPictureId && <MenuItem label="Make another version" hint="Same photo, a different detail or framing" onClick={() => navigate({ name: "create", from: userPictureId })} />}
            <MenuItem label="My artwork" hint="See saved and finished pictures" onClick={() => navigate({ name: "artwork" })} />
            <MenuItem label="Backup & Restore" hint="Save your work to a file, or bring it back" onClick={() => navigate({ name: "backup" })} />
            <MenuItem label="Home" hint="Leave the coloring workspace" onClick={() => navigate({ name: "home" })} />
            <div className="sheet-divider" />
            <MenuItem label="One number at a time" hint="See each shade by itself, or build them up" onClick={() => (setMenu(false), setLayers(FIRST_VIEW))} />
            <Toggle label="Black & white" hint="Black and grey shades instead of color" on={mono} set={setMono} />
            <Toggle label="Highlight matching regions" on={session.settings.highlight} set={(v) => session.setSettings({ highlight: v })} />
            <Toggle label="Move to the next color on its own" on={session.settings.autoAdvance} set={(v) => session.setSettings({ autoAdvance: v })} />
            <Toggle label="Tap any region to color it" hint="Picks the right color for you" on={session.settings.autoSelect} set={(v) => session.setSettings({ autoSelect: v })} />
          </div>
        </>
      )}

      {sharing && <ShareSheet page={session.page} filled={session.snapshot().filled} title={title} complete={complete} initialFormat={sendFormat} onClose={() => setSharing(false)} />}

      {paceDialog && (
        <div className="modal" onClick={() => setPaceDialog(false)}>
          <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="pace-title" onClick={(e) => e.stopPropagation()} data-testid="pace-dialog">
            <h2 id="pace-title">Beat the clock</h2>
            <p>The clock starts when you color your first region and stops while a menu is open. Running out of time costs nothing: you just keep going. Finish a color for bonus time.</p>
            <div className="paces">
              {(Object.keys(PACE_SECONDS) as Pace[]).map((pace) => (
                <button
                  key={pace}
                  className="pace"
                  data-pace={pace}
                  onClick={() => {
                    clock.current = Countdown.start(Math.max(1, total - done), pace);
                    persistClock();
                    setPaceDialog(false);
                  }}
                >
                  <strong>{PACE_LABEL[pace]}</strong>
                  <span>{formatClock(budgetMsFor(Math.max(1, total - done), pace))}</span>
                </button>
              ))}
            </div>
            <div className="dialog-actions">
              <button className="quiet" onClick={() => setPaceDialog(false)}>
                Not now
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmRestart && (
        <div className="modal" onClick={() => setConfirmRestart(false)}>
          <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="restart-title" aria-describedby="restart-body" onClick={(e) => e.stopPropagation()}>
            <h2 id="restart-title">Restart this picture?</h2>
            <p id="restart-body">
              The colors you've added to {title} will be cleared, along with its undo history. The picture itself stays. This can't be undone.
            </p>
            <div className="dialog-actions">
              <button className="primary" autoFocus onClick={() => setConfirmRestart(false)}>
                Keep coloring
              </button>
              <button
                className="quiet danger"
                data-testid="confirm-restart"
                onClick={() => {
                  session.reset();
                  if (clock.current) (clock.current = Countdown.start(total, clock.current.state.pace), persistClock());
                  controller.current?.fit();
                  setConfirmRestart(false);
                  setMenu(false);
                }}
              >
                Restart picture
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function MenuItem({ label, hint, onClick }: { label: string; hint: string; onClick(): void }) {
  return (
    <button className="menu-item" onClick={onClick}>
      <strong>{label}</strong>
      <small>{hint}</small>
    </button>
  );
}

/** The countdown in the top bar. Gentle by design: amber when time is short, never red, never a buzz. */
function ClockPill({ clock }: { clock: Countdown }) {
  const s = clock.state;
  const low = s.started && s.remainingMs > 0 && s.remainingMs < (s.budgetMs + s.bonusMs) * 0.2;
  const state = !s.started ? "idle" : clock.timeUp ? "up" : low ? "low" : "run";
  return (
    <div className="clock" role="timer" data-testid="clock" data-state={state} aria-label={clock.timeUp ? `Time is up. ${formatClock(clock.overMs)} over` : `${formatClock(s.remainingMs)} left`}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="13" r="7.5" />
        <path d="M12 9v4l2.5 1.5M9.5 3h5" />
      </svg>
      <strong>{clock.timeUp ? `+${formatClock(clock.overMs)}` : formatClock(s.remainingMs)}</strong>
    </div>
  );
}

function Result({ result }: { result: NonNullable<CountdownState["result"]> }) {
  return (
    <div className="result" data-testid="result">
      <div className="stars" role="img" aria-label={`${result.stars} of 3 stars`}>
        {[1, 2, 3].map((n) => (
          <span key={n} className={n <= result.stars ? "on" : "off"} style={{ animationDelay: `${n * 160}ms` }}>
            ★
          </span>
        ))}
      </div>
      <small>
        Finished in {formatClock(result.elapsedMs)}
        {result.remainingMs > 0 ? ` with ${formatClock(result.remainingMs)} to spare` : ""}
      </small>
    </div>
  );
}
