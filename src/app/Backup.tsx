import { useEffect, useRef, useState } from "react";
import { buildBackup, type BuiltBackup } from "../backup/export";
import { canShareFile, downloadBytes, readFileBytes, shareFile } from "../backup/files";
import { BackupError } from "../backup/format";
import { commitRestore, planRestore, readBackup, type ProjectChoice, type RestorePlan, type RestoreResult } from "../backup/restore";
import type { ResolvedPicture } from "../pictures/catalog";
import { statusOf, type ProjectMeta } from "../projects/repository";
import { useApp } from "./AppContext";
import { ShareSheet } from "./ShareSheet";
import { navigate } from "./router";
import { ScreenHeader } from "./ScreenHeader";
import { Thumb } from "./Thumb";
import { thumbnailUrl } from "./thumbnail";

interface Item {
  meta: ProjectMeta;
  filled: number[];
  picture: ResolvedPicture;
}

const kb = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
const CHOICE_LABEL: Record<ProjectChoice, string> = { add: "Restore", copy: "Restore as a copy", skip: "Skip", replace: "Replace what's here" };

/** Your artwork belongs to you: take it with you, put it back, or save a picture. No account and no network involved. */
export function Backup() {
  const { repo, store, catalog, ready: appReady } = useApp();
  const ctx = { repo, store, catalog };
  const [items, setItems] = useState<Item[] | null>(null);
  const [ready, setReady] = useState<(BuiltBackup & { label: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState<{ picture: ResolvedPicture; filled: number[]; complete: boolean } | null>(null);
  const [plan, setPlan] = useState<RestorePlan | null>(null);
  const [choices, setChoices] = useState<Record<string, { choice: ProjectChoice; confirmReplace: boolean }>>({});
  const [result, setResult] = useState<RestoreResult | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const load = async () => {
    await appReady;
    await repo.settle();
    const metas = (await repo.list()).filter((m) => statusOf(m) !== "new");
    const out: Item[] = [];
    for (const meta of metas) {
      const picture = await catalog.resolve(meta.pictureId);
      if (picture) out.push({ meta, picture, filled: await repo.progressOf(meta.id) });
    }
    setItems(out);
  };
  useEffect(() => void load(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const guard = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof BackupError ? e.message : `Something went wrong: ${e instanceof Error ? e.message : String(e)}. Nothing was changed.`);
    } finally {
      setBusy(false);
    }
  };

  const makeBackup = (ids: string[], kind: "project" | "library", label: string) =>
    guard(async () => {
      setResult(null);
      setReady({ ...(await buildBackup(ctx, ids, kind)), label });
    });

  const choose = (file: File | undefined) =>
    file &&
    guard(async () => {
      setResult(null);
      setReady(null);
      const backup = await readBackup(await readFileBytes(file), catalog);
      const next = await planRestore(backup, ctx);
      setChoices(Object.fromEntries(next.projects.map((p) => [p.id, { choice: p.choice, confirmReplace: false }])));
      setPlan(next);
    });

  const restore = () =>
    plan &&
    guard(async () => {
      const done = await commitRestore(plan, choices, ctx);
      setPlan(null);
      setResult(done);
      await load();
    });

  const picked = plan ? plan.projects.map((p) => choices[p.id]?.choice ?? p.choice) : [];
  const unconfirmed = plan ? plan.projects.some((p) => choices[p.id]?.choice === "replace" && !choices[p.id]?.confirmReplace) : false;
  const willWrite = picked.some((c) => c !== "skip");

  return (
    <main className="screen">
      {sharing && <ShareSheet page={sharing.picture.page} filled={sharing.filled} title={sharing.picture.title} complete={sharing.complete} onClose={() => setSharing(null)} />}
      <ScreenHeader title="Backup & Restore" subtitle="Your pictures live in this browser. A backup file lets you keep them safe, or move them to another device." />
      {error && (
        <div className="notice bad" role="alert">
          {error}
        </div>
      )}

      {result && (
        <div className="notice" role="status" data-testid="restore-result">
          <strong>Restored.</strong> {result.added.length + result.copied.length + result.replaced.length} picture{result.added.length + result.copied.length + result.replaced.length === 1 ? "" : "s"} put back
          {result.copied.length ? ` (${result.copied.length} as a copy)` : ""}
          {result.replaced.length ? `, ${result.replaced.length} replaced` : ""}
          {result.skipped.length + result.alreadyRestored.length ? `, ${result.skipped.length + result.alreadyRestored.length} left as they were` : ""}.{" "}
          <button className="text-link" onClick={() => navigate({ name: "artwork" })}>
            See My artwork
          </button>
        </div>
      )}

      {plan ? (
        <section className="panel" aria-label="Restore preview" data-testid="restore-preview">
          <h2>Here's what's in this backup</h2>
          <p>
            Made {new Date(plan.backup.manifest.createdAt).toLocaleDateString()}: {plan.backup.manifest.kind === "library" ? "a full backup" : "a single picture"} ({plan.projects.length} picture{plan.projects.length === 1 ? "" : "s"}). Nothing changes until you press Restore, and nothing here is
            overwritten unless you choose to.
          </p>
          {plan.userPictures.map((u) => (
            <p key={u.id} className="notice">
              “{u.title}” (made from a photo): {u.state === "new" ? "will be added." : u.state === "same" ? "already on this device." : "a different picture already has this name here, so this one is added separately."}
            </p>
          ))}
          {plan.projects.map((p) => {
            const c = choices[p.id] ?? { choice: p.choice, confirmReplace: false };
            return (
              <div className="row" key={p.id} data-restore-project={p.id} style={{ alignItems: "flex-start", flexDirection: "column" }}>
                <div>
                  <strong>{p.title}</strong> <small>{p.status === "completed" ? "Finished" : `${p.total ? Math.round((p.done / p.total) * 100) : 0}% colored`}</small>
                  <br />
                  <small>
                    {p.blocked
                      ? p.blocked
                      : !p.existing
                        ? "Not on this device yet."
                        : p.existing.identical
                          ? "Already on this device, exactly as in the backup."
                          : `You already have this on this device (${p.existing.done} of ${p.total} regions colored). Your version stays unless you replace it.`}
                  </small>
                </div>
                <div className="choices" role="radiogroup" aria-label={`What to do with ${p.title}`}>
                  {p.choices.map((ch) => (
                    <label key={ch}>
                      <input type="radio" name={`c-${p.id}`} checked={c.choice === ch} onChange={() => setChoices({ ...choices, [p.id]: { choice: ch, confirmReplace: false } })} />
                      {CHOICE_LABEL[ch]}
                    </label>
                  ))}
                </div>
                {c.choice === "replace" && (
                  <label className="confirm-line">
                    <input type="checkbox" checked={c.confirmReplace} onChange={(e) => setChoices({ ...choices, [p.id]: { ...c, confirmReplace: e.target.checked } })} data-testid="confirm-replace" />
                    Yes, replace my current colors on {p.title} with the backup's. This can't be undone.
                  </label>
                )}
              </div>
            );
          })}
          <button className="primary" disabled={busy || !willWrite || unconfirmed} onClick={() => void restore()} data-testid="do-restore">
            {willWrite ? "Restore" : "Nothing to restore"}
          </button>
          <button className="quiet" style={{ marginTop: 8, width: "100%" }} onClick={() => setPlan(null)}>
            Cancel
          </button>
        </section>
      ) : (
        <>
          <section className="panel">
            <h2>Back up everything</h2>
            <p>
              Saves all {items?.length ?? 0} picture{items?.length === 1 ? "" : "s"} you've started or finished into one file: your colors, undo history, and any pictures made from your own photos. It works offline. Keep the file somewhere safe, or move it to another
              device.
            </p>
            <button className="primary" disabled={busy || !items?.length} onClick={() => void makeBackup(items!.map((i) => i.meta.id), "library", "Everything")} data-testid="backup-library">
              Back up everything
            </button>
            {ready && ready.label === "Everything" && <Ready built={ready} />}
          </section>

          <section className="panel">
            <h2>Restore from a backup</h2>
            <p>Choose a backup file. You'll see what's inside before anything changes, and your current pictures are never overwritten unless you say so.</p>
            <button className="primary" disabled={busy} onClick={() => input.current?.click()}>
              Choose a backup file
            </button>
            <input ref={input} className="file-input" type="file" accept=".zip,application/zip,application/x-zip-compressed" data-testid="backup-file" onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }} aria-label="Backup file" />
          </section>

          <section className="panel">
            <h2>Your pictures</h2>
            <p>Save one picture on its own, or share it as an image, a printable coloring page or an animation. Those are just the look of it: to keep a picture you can keep coloring, use a backup.</p>
            {items?.length === 0 && <p>Nothing here yet. Color something first.</p>}
            {items?.map(({ meta, picture, filled }) => (
              <div key={meta.id}>
                <div className="row" data-export-project={meta.id}>
                  <Thumb make={() => thumbnailUrl(picture.page, filled, 120)} deps={[picture.page, filled.length]} />
                  <div className="grow">
                    <strong>{picture.title}</strong>
                    <small>{statusOf(meta) === "completed" ? "Finished" : `${Math.round((meta.done / Math.max(1, meta.total)) * 100)}% colored`}</small>
                  </div>
                  <button className="quiet" disabled={busy} onClick={() => void makeBackup([meta.id], "project", meta.id)} aria-label={`Back up ${picture.title}`}>
                    Back up
                  </button>
                  <button
                    className="quiet"
                    disabled={busy}
                    aria-label={`Share or save ${picture.title}`}
                    onClick={() => setSharing({ picture, filled, complete: statusOf(meta) === "completed" })}
                  >
                    Share
                  </button>
                </div>
                {ready && ready.label === meta.id && <Ready built={ready} />}
              </div>
            ))}
          </section>
        </>
      )}
    </main>
  );
}

function Ready({ built }: { built: BuiltBackup }) {
  const share = canShareFile(built.bytes, built.filename);
  return (
    <div className="notice" role="status" data-testid="backup-ready">
      <strong>Your backup is ready.</strong> {built.filename} ({kb(built.bytes.length)}, {built.manifest.counts.projects} picture{built.manifest.counts.projects === 1 ? "" : "s"}).
      <div className="choices">
        <button className="quiet" onClick={() => downloadBytes(built.bytes, built.filename)} data-testid="backup-save">
          Save file
        </button>
        {share && (
          <button className="quiet" onClick={() => void shareFile(built.bytes, built.filename)}>
            Share…
          </button>
        )}
      </div>
    </div>
  );
}
