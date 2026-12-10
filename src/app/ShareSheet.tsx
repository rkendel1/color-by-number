import { useEffect, useMemo, useRef, useState } from "react";
import { downloadBytes } from "../backup/files";
import type { ColoringPage } from "../engine/types";
import { buildProcreatePsd, buildSwatches, PSD_TYPE } from "../export/procreate";
import { getPicture } from "../pictures";
import { renderArtworkPng, renderColoringSheetPng, renderLineArtPng } from "./exportImage";
import { renderReplayVideo } from "./exportVideo";
import { LinkActions } from "./LinkActions";
import { isMono } from "./monoPreference";
import { encodeFilled } from "./pictureLink";
import { routeHref } from "./router";
import { Toggle } from "./Toggle";
import { browserEnv, capabilities, copyImage, fileName, pickVideoType, printImage, shareBlob, type ExportFormat } from "./share";

interface Props {
  page: ColoringPage;
  filled: readonly number[];
  title: string;
  /** The picture is finished (an animation of it can be made). */
  complete: boolean;
  /** What is selected when the sheet opens. */
  initialFormat?: ExportFormat;
  onClose(): void;
}

/**
 * Get a picture out of the app: the system share sheet where the device has one (AirDrop, Messages, Files, other apps),
 * otherwise or as well save, copy and print. What is shared is rendered when the sheet opens, so the Share button is a
 * single tap (phones only allow sharing straight from a tap).
 */
export function ShareSheet({ page, filled, title, complete, initialFormat = "picture", onClose }: Props) {
  const env = useMemo(() => browserEnv(), []);
  const videoType = useMemo(() => pickVideoType(env), [env]);
  const [format, setFormat] = useState<ExportFormat>(initialFormat);
  const [made, setMade] = useState<{ blob: Blob; file: File; url: string } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  // Starts as the picture is being viewed; changing it here only changes what is sent.
  const [mono, setMonoHere] = useState(isMono);
  // A link can carry a starter picture. One made from a photo exists only on this device, so it is sent as a file.
  const link = getPicture(page.id)
    ? `${location.origin}${location.pathname}${routeHref({ name: "shared", pictureId: page.id, code: encodeFilled(filled, page.regions.length), mono })}`
    : null;

  useEffect(() => {
    const ac = new AbortController();
    abort.current?.abort();
    abort.current = ac;
    setMade(null);
    setError(null);
    setNotice(null);
    setProgress(format === "animation" ? 0 : null);
    let url: string | null = null;
    void (async () => {
      try {
        // Let the spinner appear before the file is built (it takes a moment).
        if (format === "procreate") await new Promise((r) => setTimeout(r, 30));
        if (ac.signal.aborted) return;
        const blob =
          format === "procreate"
            ? new Blob([buildProcreatePsd(page, mono) as BlobPart], { type: PSD_TYPE })
            : format === "picture"
            ? await renderArtworkPng(page, filled, undefined, mono)
            : format === "page"
              ? await renderColoringSheetPng(page, title, undefined, mono)
              : format === "lineart"
                ? await renderLineArtPng(page)
                : await renderReplayVideo(page, { mono, type: videoType!, signal: ac.signal, onProgress: (p) => !ac.signal.aborted && setProgress(p) });
        if (ac.signal.aborted) return;
        const file = new File([blob], fileName(title, format, blob.type), { type: blob.type });
        url = URL.createObjectURL(blob);
        setMade({ blob, file, url });
        setProgress(null);
      } catch (e) {
        if (ac.signal.aborted || (e as Error).name === "AbortError") return;
        setError(format === "animation" ? "This browser couldn't record the animation. Try the picture instead." : "Couldn't make the image.");
        setProgress(null);
      }
    })();
    return () => {
      ac.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [format, page, filled, title, videoType, mono]);

  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);

  const caps = capabilities(made?.file ?? null, env);
  const isImage = (made?.blob.type.startsWith("image/") && made.blob.type !== PSD_TYPE) ?? false;
  const run = async (what: () => Promise<string | void>) => {
    setError(null);
    setNotice(null);
    try {
      const done = await what();
      if (done) setNotice(done);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "That didn't work. Try Save to device.");
    }
  };

  return (
    <div className="modal share-modal" onClick={onClose}>
      <div className="dialog share" role="dialog" aria-modal="true" aria-labelledby="share-title" data-testid="share-sheet" onClick={(e) => e.stopPropagation()}>
        <h2 id="share-title">Share {title}</h2>

        <Toggle label="Black & white" on={mono} set={setMonoHere} />

        <h3 className="share-heading">Send a link</h3>
        {link ? (
          <>
            <p className="muted-line">{complete ? "Opens your finished picture." : "Opens the picture as it is now."} They can color their own copy.</p>
            <LinkActions url={link} title={title} text={`${title} on Color Anything:`} />
          </>
        ) : (
          <p className="muted-line" data-testid="link-unavailable">
            Pictures made from your photos stay on this device, so there's no link for them yet. Send the image below.
          </p>
        )}

        <h3 className="share-heading">Or send a file</h3>
        <div className="seg" role="radiogroup" aria-label="What to share">
          <button role="radio" aria-checked={format === "picture"} data-format="picture" onClick={() => setFormat("picture")}>
            {complete ? "Picture" : "So far"}
          </button>
          <button role="radio" aria-checked={format === "page"} data-format="page" onClick={() => setFormat("page")}>
            Coloring page
          </button>
          <button role="radio" aria-checked={format === "lineart"} data-format="lineart" onClick={() => setFormat("lineart")}>
            Line art
          </button>
          <button role="radio" aria-checked={format === "procreate"} data-format="procreate" onClick={() => setFormat("procreate")}>
            Procreate
          </button>
          {videoType && (
            <button role="radio" aria-checked={format === "animation"} data-format="animation" disabled={!complete} title={complete ? undefined : "Finish the picture to make an animation"} onClick={() => setFormat("animation")}>
              Animation
            </button>
          )}
        </div>

        <div className="share-preview" data-testid="share-preview" aria-busy={!made && !error}>
          {made ? (
            made.blob.type === PSD_TYPE ? (
              <div className="psd-ready" data-testid="psd-ready">
                <strong>Layered file ready</strong>
                <span>Line art, {page.palette.length} numbered shades and paper, each on its own layer.</span>
              </div>
            ) : made.blob.type.startsWith("video/") ? (
              <video src={made.url} muted autoPlay loop playsInline />
            ) : (
              <img src={made.url} alt={`${title}, ready to share`} />
            )
          ) : (
            <div className="share-busy" role="status">
              {error ? null : progress !== null && format === "animation" ? (
                <>
                  <div className="meter" aria-hidden="true">
                    <i style={{ width: `${Math.round(progress * 100)}%` }} />
                  </div>
                  <small>Recording the animation… {Math.round(progress * 100)}%</small>
                </>
              ) : (
                <div className="spinner" aria-hidden="true" />
              )}
            </div>
          )}
        </div>
        <p className="muted-line">
          {format === "picture" ? (complete ? "Your finished artwork as a picture." : "Your picture as it is now.") : format === "page" ? "The blank numbered page with a color key: to print, or send to a friend to color." : format === "lineart" ? "Black outlines only, no numbers: for a stencil or to draw over." : format === "procreate" ? "On iPad, send or save it, then open it in Procreate as a new artwork (from its Gallery, tap Import). Actions › Add would flatten the layers." : "Your picture painting itself, color by color. A short video."}
        </p>

        {error && (
          <div className="notice bad" role="alert" data-testid="share-error">
            {error}
          </div>
        )}
        {notice && (
          <div className="notice" role="status" data-testid="share-notice">
            {notice}
          </div>
        )}

        {format === "procreate" && (
          <button className="quiet" data-testid="share-swatches" onClick={() => void run(async () => (downloadBytes(buildSwatches(title, page.palette, mono), fileName(title, "picture", "image/png").replace(/png$/, "swatches"), "application/octet-stream"), "Palette saved. Open it with Procreate."))}>
            Save the matching Procreate palette
          </button>
        )}

        <div className="share-actions">
          {caps.share && (
            <button className="primary" data-testid="share-native" disabled={!made} onClick={() => void run(async () => ((await shareBlob(made!.blob, made!.file.name, title, env)) === "shared" ? "Shared." : undefined))}>
              Share…
            </button>
          )}
          <button className={caps.share ? "quiet" : "primary"} data-testid="share-save" disabled={!made} onClick={() => void run(async () => (downloadBytes(made!.blob, made!.file.name, made!.blob.type), "Saved to your downloads."))}>
            Save to device
          </button>
          {caps.copy && (
            <button className="quiet" data-testid="share-copy" disabled={!made} onClick={() => void run(async () => (await copyImage(made!.blob, env), "Copied. Paste it into a message or document."))}>
              Copy image
            </button>
          )}
          {isImage && (
            <button className="quiet" data-testid="share-print" disabled={!made} onClick={() => void run(async () => (printImage(made!.blob, title), undefined))}>
              Print
            </button>
          )}
        </div>

        <div className="share-actions">
          <button className="quiet" data-testid="share-done" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
