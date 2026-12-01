import { useEffect, useState } from "react";
import { PICTURES } from "../pictures";
import type { ResolvedPicture } from "../pictures/catalog";
import { pictureStatus, type ProjectMeta } from "../projects/repository";
import { useApp } from "./AppContext";
import { PictureCard, statusLabel } from "./PictureCard";
import { deleteUserPicture, openPicture, openUserPicture } from "./pictureActions";
import { navigate } from "./router";
import { ScreenHeader } from "./ScreenHeader";
import { Thumb } from "./Thumb";
import { thumbnailUrl } from "./thumbnail";

/** Every starter picture and every picture made from a photo, with whether you've started it. */
export function Pictures() {
  const { repo, catalog, store, ready } = useApp();
  const [projects, setProjects] = useState<ProjectMeta[] | null>(null);
  const [mine, setMine] = useState<ResolvedPicture[] | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const load = async () => {
    await ready;
    await repo.settle();
    setProjects(await repo.list());
    const records = (await catalog.listUser()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    setMine((await Promise.all(records.map((r) => catalog.resolve(r.id)))).filter((p): p is ResolvedPicture => p !== null));
  };
  useEffect(() => void load(), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <main className="screen">
      <ScreenHeader title="New picture" subtitle="Choose something to color. Your other pictures stay just as you left them." />
      <button className="door wide" onClick={() => navigate({ name: "create" })} data-testid="make-from-photo">
        <strong>Color your own photo</strong>
        <span>Turn a picture from your phone into a coloring page</span>
      </button>

      {mine && mine.length > 0 && (
        <>
          <h2 className="section">Your photos</h2>
          <div className="grid" data-testid="my-photos">
            {mine.map((p) => {
              const status = projects ? pictureStatus(p.id, projects) : undefined;
              return (
                <div className="photo-card" key={p.id} data-picture={p.id}>
                  <button className="card picture" onClick={() => void openUserPicture(repo, catalog, p.id)} aria-label={status ? `${p.title}. ${statusLabel(status)}` : p.title}>
                    <Thumb make={() => thumbnailUrl(p.page, "all", 280)} deps={[p.id]} width={280} enabled={!!status} />
                    <span className="card-title">{p.title}</span>
                    <span className="card-sub">
                      {p.page.regions.length} shapes
                      {status && <span className={`badge ${status.kind}`}>{statusLabel(status)}</span>}
                    </span>
                  </button>
                  <button className="icon trash" aria-label={`Delete ${p.title}`} onClick={() => setConfirming(p.id)}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12h10l1-12M9 7V4h6v3" />
                    </svg>
                  </button>
                  {confirming === p.id && (
                    <div className="confirm" role="alertdialog" aria-label="Delete this photo picture?">
                      <p>Delete {p.title}, your colors, and the original photo from this device? This can't be undone.</p>
                      <button
                        className="quiet danger"
                        data-testid="confirm-delete-photo"
                        onClick={async () => {
                          await deleteUserPicture(repo, store, catalog, p.id);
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
                </div>
              );
            })}
          </div>
        </>
      )}

      <h2 className="section">Starter pictures</h2>
      <div className="grid">
        {PICTURES.map((p) => (
          <PictureCard key={p.id} picture={p} status={projects ? pictureStatus(p.id, projects) : undefined} onOpen={() => void openPicture(repo, p)} />
        ))}
      </div>
    </main>
  );
}
