import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { AppContext, useApp } from "./app/AppContext";
import { Artwork } from "./app/Artwork";
import { Home } from "./app/Home";
import { Backup } from "./app/Backup";
import { Create } from "./app/Create";
import { DeviceCheck } from "./app/DeviceCheck";
import { Pictures } from "./app/Pictures";
import { Shared } from "./app/Shared";
import { PrintReturn } from "./app/PrintReturn";
import { openPicture } from "./app/pictureActions";
import { navigate, useRoute } from "./app/router";
import type { Countdown, CountdownState } from "./engine/countdown";
import { ColoringSession } from "./engine/session";
import { ProgressPersistence, createStore, loadProgress, loadSettings } from "./engine/store";
import { PICTURES, loadPage } from "./pictures";
import { PictureCatalog } from "./pictures/catalog";
import { loadChallenge, saveChallenge } from "./projects/challenge";
import { ProjectRepository } from "./projects/repository";
import type { SavedView } from "./ui/controller";
import { Workspace } from "./Workspace";

// Playing with a friend is the one part that talks to a server: its screens and the FeltKit client load only when opened.
const FriendsRoot = lazy(() => import("./friends/FriendsRoot"));

export function App() {
  const services = useMemo(() => {
    const store = createStore();
    const repo = new ProjectRepository(store);
    // Slice 1A's single saved picture becomes a project, in place. Best effort, and it never delays the first paint.
    const ready = repo.migrateSlice1A(PICTURES, (id) => loadPage(id)?.regions.length ?? 0).then(() => undefined, () => undefined);
    return { store, repo, catalog: new PictureCatalog(store), ready };
  }, []);
  const route = useRoute();
  if (new URLSearchParams(location.search).has("debug")) (window as unknown as { __app: unknown }).__app = services;

  useEffect(() => {
    // Ask the browser not to evict our storage under pressure. Best effort; coloring never waits on it.
    void navigator.storage?.persist?.().catch(() => {});
    // Debug aid (only with ?debug): ?open=<pictureId> opens that picture, so a device can be driven by URL alone.
    const params = new URLSearchParams(location.search);
    const open = params.has("debug") ? params.get("open") : null;
    const picture = open ? PICTURES.find((p) => p.id === open) : undefined;
    if (picture && location.hash === "") void services.ready.then(() => openPicture(services.repo, picture));
  }, [services]);

  return (
    <AppContext.Provider value={services}>
      {route.name === "home" && <Home />}
      {route.name === "pictures" && <Pictures />}
      {route.name === "artwork" && <Artwork />}
      {route.name === "backup" && <Backup />}
      {route.name === "shared" && <Shared pictureId={route.pictureId} code={route.code} mono={route.mono} />}
      {route.name === "device-check" && <DeviceCheck />}
      {route.name === "print" && <PrintReturn orderId={route.orderId} outcome={route.outcome} />}
      {route.name === "create" && <Create key={route.from ?? "new"} from={route.from} />}
      {route.name === "color" && <ProjectScreen key={route.projectId} projectId={route.projectId} />}
      {(route.name === "friends" || route.name === "play" || route.name === "join") && (
        <Suspense fallback={<div className="boot" aria-busy="true" />}>
          <FriendsRoot route={route} />
        </Suspense>
      )}
    </AppContext.Provider>
  );
}

interface Boot {
  session: ColoringSession;
  persistence: ProgressPersistence;
  savedView: SavedView | null;
  title: string;
  challenge: Countdown | null;
  /** Set for pictures made from a photo: another version of it can be made. */
  userPictureId: string | null;
}

/** Loads one project (its picture, progress, settings and view) and shows the coloring workspace for it. */
function ProjectScreen({ projectId }: { projectId: string }) {
  const { store, repo, catalog, ready } = useApp();
  const [boot, setBoot] = useState<Boot | null>(null);

  useEffect(() => {
    let cancelled = false;
    let persistence: ProgressPersistence | null = null;
    void (async () => {
      await ready;
      await repo.settle(); // a save from the project we just left must land before we read
      const meta = await repo.get(projectId);
      const picture = meta ? await catalog.resolve(meta.pictureId) : null;
      const page = picture?.page;
      if (cancelled) return;
      if (!meta || !page) return navigate({ name: "home" }, { replace: true });
      const [saved, settings, savedView, challenge] = await Promise.all([loadProgress(store, projectId), loadSettings(store), store.get<SavedView>(`view:${projectId}`).catch(() => undefined), loadChallenge(store, projectId)]);
      if (cancelled) return;
      const session = new ColoringSession(page, saved, settings);
      persistence = new ProgressPersistence(store, session, { id: projectId, onSaved: (snap) => repo.recordProgress(projectId, snap, page.regions.length) });
      persistence.start();
      setBoot({ session, persistence, savedView: savedView ?? null, title: page.title, challenge, userPictureId: picture!.kind === "user" ? picture!.id : null });
    })();
    return () => {
      cancelled = true;
      if (persistence) {
        persistence.stop();
        repo.track(persistence.flush());
      }
    };
  }, [projectId, store, repo, catalog, ready]);

  if (!boot) return <div className="boot" aria-busy="true" />;
  return (
    <Workspace
      {...boot}
      projectId={projectId}
      saveChallenge={(state: CountdownState | null) => {
        const p = saveChallenge(store, projectId, state);
        repo.track(p);
        return p.catch(() => {});
      }}
      saveView={(v) => {
        const p = store.set(`view:${projectId}`, v);
        repo.track(p);
        return p.catch(() => {});
      }}
    />
  );
}
