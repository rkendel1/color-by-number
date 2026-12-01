import { useEffect, useState } from "react";
import type { ResolvedPicture } from "../pictures/catalog";
import { statusOf, type ProjectMeta } from "../projects/repository";
import { useApp } from "./AppContext";
import { navigate } from "./router";
import { ScreenHeader } from "./ScreenHeader";
import { Thumb } from "./Thumb";
import { thumbnailUrl } from "./thumbnail";
import { ShareSheet } from "./ShareSheet";

type Tab = "in_progress" | "completed" | "favorites";
interface Item {
  meta: ProjectMeta;
  filled: number[];
  picture: ResolvedPicture | null;
}

const when = (iso: string) => {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

/** The personal shelf: what you've started or finished. No ranking, no feed. */
export function Artwork() {
  const { repo, catalog, ready } = useApp();
  const [items, setItems] = useState<Item[] | null>(null);
  const [tab, setTab] = useState<Tab | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [sharing, setSharing] = useState<Item | null>(null);

  const load = async () => {
    await ready;
    await repo.settle();
    const all = (await repo.list()).filter((m) => statusOf(m) !== "new");
    setItems(await Promise.all(all.map(async (meta) => ({ meta, filled: await repo.progressOf(meta.id), picture: await catalog.resolve(meta.pictureId) }))));
  };
  useEffect(() => void load(), []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!items) return <div className="screen" aria-busy="true" />;
  const counts = {
    in_progress: items.filter((i) => statusOf(i.meta) === "in_progress").length,
    completed: items.filter((i) => statusOf(i.meta) === "completed").length,
    favorites: items.filter((i) => i.meta.favorite).length,
  };
  const current: Tab = tab ?? (counts.in_progress ? "in_progress" : counts.completed ? "completed" : "in_progress");
  const shown = items.filter((i) => (current === "favorites" ? i.meta.favorite : statusOf(i.meta) === current));
  const label: Record<Tab, string> = { in_progress: "In progress", completed: "Completed", favorites: "Favorites" };

  return (
    <main className="screen">
      {sharing?.picture && <ShareSheet page={sharing.picture.page} filled={sharing.filled} title={sharing.picture.title} complete={statusOf(sharing.meta) === "completed"} onClose={() => setSharing(null)} />}
      <ScreenHeader title="My artwork" subtitle="Everything you've started or finished, saved on this device." />
      <button className="backup-link" onClick={() => navigate({ name: "backup" })}>
        Backup &amp; Restore
      </button>
      <div className="tabs" role="tablist">
        {(Object.keys(label) as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={current === t} onClick={() => setTab(t)} data-tab={t}>
            {label[t]} <span>{counts[t]}</span>
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <div className="empty">
          <p>{current === "favorites" ? "Tap the heart on a picture to keep it here." : current === "completed" ? "Finished pictures will be here." : "Nothing in progress."}</p>
          <button className="quiet" onClick={() => navigate({ name: "pictures" })}>
            New picture
          </button>
        </div>
      ) : (
        <ul className="shelf">
          {shown.map(({ meta, filled, picture }) => {
            const page = picture?.page;
            const status = statusOf(meta);
            return (
              <li key={meta.id} className="shelf-item" data-project={meta.id} data-status={status}>
                <button className="shelf-open" disabled={!page} onClick={() => navigate({ name: "color", projectId: meta.id })} aria-label={`Open ${picture?.title ?? "picture"}`}>
                  {page ? <Thumb make={() => thumbnailUrl(page, filled, 240)} deps={[page, filled.length]} /> : <span className="hero-blank" />}
                  <span className="card-title">{picture?.title ?? "Picture unavailable"}</span>
                  <span className="card-sub">
                    <span className={`badge ${status}`}>{status === "completed" ? "Completed" : `${Math.round((meta.done / Math.max(1, meta.total)) * 100)}% done`}</span>
                    <span>{when(meta.updatedAt)}</span>
                  </span>
                </button>
                <div className="shelf-actions">
                  <button
                    className="icon"
                    aria-label={meta.favorite ? "Remove from favorites" : "Add to favorites"}
                    aria-pressed={meta.favorite}
                    onClick={async () => {
                      await repo.setFavorite(meta.id, !meta.favorite);
                      await load();
                    }}
                  >
                    <svg width="22" height="22" viewBox="0 0 24 24" fill={meta.favorite ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z" />
                    </svg>
                  </button>
                  {page && (
                    <button className="icon" aria-label={`Share or save ${picture?.title ?? "picture"}`} data-testid="shelf-share" onClick={() => setSharing({ meta, filled, picture })}>
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M12 15V4M8 8l4-4 4 4M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
                      </svg>
                    </button>
                  )}
                  <button className="icon" aria-label="Delete this picture" onClick={() => setConfirming(meta.id)}>
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12h10l1-12M9 7V4h6v3" />
                    </svg>
                  </button>
                </div>
                {confirming === meta.id && (
                  <div className="confirm" role="alertdialog" aria-label="Delete this picture?">
                    <p>Delete {picture?.title ?? "this picture"} and your colors? This can't be undone.</p>
                    <button
                      className="quiet danger"
                      onClick={async () => {
                        await repo.remove(meta.id);
                        setConfirming(null);
                        await load();
                      }}
                    >
                      Delete
                    </button>
                    <button className="quiet" onClick={() => setConfirming(null)}>
                      Keep it
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
