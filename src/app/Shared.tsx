/** Where a picture link lands: look at it, then color your own copy. */
import { useMemo } from "react";
import { getPicture, loadPage } from "../pictures";
import { useApp } from "./AppContext";
import { setMono } from "./monoPreference";
import { openPicture } from "./pictureActions";
import { decodeFilled } from "./pictureLink";
import { navigate } from "./router";
import { ScreenHeader } from "./ScreenHeader";
import { thumbnailUrl } from "./thumbnail";

export function Shared({ pictureId, code, mono }: { pictureId: string; code: string; mono: boolean }) {
  const { repo } = useApp();
  const picture = getPicture(pictureId);
  const page = picture ? loadPage(pictureId) : undefined;
  const url = useMemo(() => (page ? thumbnailUrl(page, decodeFilled(code, page.regions.length), 720, mono) : null), [page, code, mono]);

  const color = (blackAndWhite: boolean) => {
    setMono(blackAndWhite);
    void openPicture(repo, picture!);
  };

  return (
    <main className="screen shared" data-testid="shared-picture">
      <ScreenHeader title={picture?.title ?? "Shared picture"} subtitle={picture ? "Someone sent you this. Color your own copy: no account needed." : undefined} />
      {picture && url ? (
        <>
          <img className="shared-art" src={url} alt={picture.title} />
          <button className="primary" onClick={() => color(mono)} data-testid="shared-color">
            {mono ? "Color it in black & white" : "Color it yourself"}
          </button>
          <button className="quiet" onClick={() => color(!mono)} data-testid="shared-color-other">
            {mono ? "Color it in full color" : "Color it in black & white"}
          </button>
        </>
      ) : (
        <div className="friends-note" role="alert">
          <strong>This picture isn't here.</strong>
          <p>The link may be cut short, or it is for a newer version of the app.</p>
          <button className="quiet" onClick={() => navigate({ name: "home" })}>
            Go to the start
          </button>
        </div>
      )}
    </main>
  );
}
