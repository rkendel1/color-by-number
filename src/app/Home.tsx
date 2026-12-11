import { LegalLinks } from "./LegalLinks";
import { useEffect, useMemo, useState } from "react";
import { PICTURES, getPicture } from "../pictures";
import type { ResolvedPicture } from "../pictures/catalog";
import { homeAction, pictureStatus, type ProjectMeta } from "../projects/repository";
import { useApp } from "./AppContext";
import { PictureCard } from "./PictureCard";
import { openPicture } from "./pictureActions";
import { navigate } from "./router";
import { Thumb } from "./Thumb";
import { thumbnailUrl } from "./thumbnail";
import { setMono, useMono } from "./monoPreference";
import { Toggle } from "./Toggle";

/** A launchpad, not a dashboard: the one thing to do next, two other doors, and a few pictures. */
export function Home() {
  const { repo, catalog, ready } = useApp();
  const mono = useMono();
  const [projects, setProjects] = useState<ProjectMeta[] | null>(null);
  useEffect(() => {
    let live = true;
    void ready.then(() => repo.settle()).then(() => repo.list()).then((l) => live && setProjects(l));
    return () => {
      live = false;
    };
  }, [repo]);

  const action = useMemo(() => (projects ? homeAction(projects, PICTURES) : null), [projects]);
  const resume = action?.kind === "continue" ? projects!.find((p) => p.id === action.projectId)! : null;
  const [resumePicture, setResumePicture] = useState<ResolvedPicture | null>(null);
  const [resumeFilled, setResumeFilled] = useState<number[]>([]);
  useEffect(() => {
    let live = true;
    if (!resume) return setResumePicture(null);
    void (async () => {
      const picture = await catalog.resolve(resume.pictureId);
      const ids = await repo.progressOf(resume.id);
      if (live) (setResumeFilled(ids), setResumePicture(picture));
    })();
    return () => {
      live = false;
    };
  }, [resume, repo, catalog]);

  const start = () => {
    if (!action) return;
    if (action.kind === "continue") navigate({ name: "color", projectId: action.projectId });
    else if (action.kind === "start") void openPicture(repo, getPicture(action.pictureId)!);
    else navigate({ name: "pictures" });
  };
  return (
    <main className="screen home">
      <header className="home-head">
        <h1>Color Anything</h1>
        <p>When you're bored, make something.</p>
      </header>

      <section className="hero">
        {resume && resumePicture && (
          <button className="hero-art" onClick={start} aria-label={`Continue ${resumePicture.title}`}>
            <Thumb make={() => thumbnailUrl(resumePicture.page, resumeFilled, 360)} deps={[resumePicture, resumeFilled]} className="hero-img" />
          </button>
        )}
        <div className="hero-text">
          {resume && resumePicture ? (
            <>
              <h2>{resumePicture.title}</h2>
              <p>Pick up where you left off.</p>
            </>
          ) : (
            <p>Pick something and start. There's nothing to set up.</p>
          )}
          <button className="primary" onClick={start} disabled={!action} data-action={action?.kind ?? "loading"}>
            {action?.kind === "continue" ? "Continue" : "Start coloring"}
          </button>
        </div>
      </section>

      <button className="door wide" onClick={() => navigate({ name: "create" })} data-testid="home-make-from-photo">
        <strong>Color your own photo</strong>
        <span>Turn a pet, a drawing or a place you love into a coloring page</span>
      </button>

      <button className="door wide friends-door" onClick={() => navigate({ name: "friends" })} data-testid="home-friends">
        <strong>Play with a friend</strong>
        <span>Take turns on one picture. Send a link: they don't need the app</span>
      </button>

      <nav className="doors" aria-label="Pictures">
        <button className="door" onClick={() => navigate({ name: "pictures" })}>
          <strong>New picture</strong>
          <span>Choose another coloring page</span>
        </button>
        <button className="door" onClick={() => navigate({ name: "artwork" })}>
          <strong>My artwork</strong>
          <span>Saved and finished pictures</span>
        </button>
      </nav>

      <p className="home-foot">
        <button className="text-link" onClick={() => navigate({ name: "backup" })}>
          Back up your artwork
        </button>
        <LegalLinks before=" · " />
      </p>

      <div className="mono-switch" data-testid="home-mono">
        <Toggle label="Black & white" hint="Black and grey shades, for sketching and tattoo ideas" on={mono} set={setMono} />
      </div>

      <section aria-labelledby="ready">
        <h2 id="ready" className="section">
          Ready to color
        </h2>
        <div className="grid">
          {PICTURES.slice(0, 4).map((p) => (
            <PictureCard key={p.id} picture={p} status={projects ? pictureStatus(p.id, projects) : undefined} onOpen={() => void openPicture(repo, p)} />
          ))}
        </div>
      </section>
    </main>
  );
}
