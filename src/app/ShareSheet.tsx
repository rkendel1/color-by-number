import { useEffect, useMemo, useRef, useState } from "react";
import { downloadBytes } from "../backup/files";
import type { ColoringPage } from "../engine/types";
import { renderArtworkPng, renderColoringSheetPng } from "./exportImage";
import { renderReplayVideo } from "./exportVideo";
import { browserEnv, capabilities, copyImage, fileName, pickVideoType, printImage, shareBlob, type ExportFormat } from "./share";

interface Props {
  page: ColoringPage;
  filled: readonly number[];
  title: string;
  /** The picture is finished (an animation of it can be made). */
  complete: boolean;
  onClose(): void;
}

/**
 * Get a picture out of the app: the system share sheet where the device has one (AirDrop, Messages, Files, other apps),
 * otherwise or as well save, copy and print. What is shared is rendered when the sheet opens, so the Share button is a
 * single tap (phones only allow sharing straight from a tap).
 */
export function ShareSheet({ page, filled, title, complete, onClose }: Props) {
  const env = useMemo(() => browserEnv(), []);
  const videoType = useMemo(() => pickVideoType(env), [env]);
  const [format, setFormat] = useState<ExportFormat>("picture");
  const [made, setMade] = useState<{ blob: Blob; file: File; url: string } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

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
        const blob =
          format === "picture"
            ? await renderArtworkPng(page, filled)
            : format === "page"
              ? await renderColoringSheetPng(page, title)
              : await renderReplayVideo(page, { type: videoType!, signal: ac.signal, onProgress: (p) => !ac.signal.aborted && setProgress(p) });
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
  }, [format, page, filled, title, videoType]);

  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);

  const caps = capabilities(made?.file ?? null, env);
  const isImage = made?.blob.type.startsWith("image/") ?? false;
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

        <div className="seg" role="radiogroup" aria-label="What to share">
          <button role="radio" aria-checked={format === "picture"} data-format="picture" onClick={() => setFormat("picture")}>
            {complete ? "Picture" : "So far"}
          </button>
          <button role="radio" aria-checked={format === "page"} data-format="page" onClick={() => setFormat("page")}>
            Coloring page
          </button>
          {videoType && (
            <button role="radio" aria-checked={format === "animation"} data-format="animation" disabled={!complete} title={complete ? undefined : "Finish the picture to make an animation"} onClick={() => setFormat("animation")}>
              Animation
            </button>
          )}
        </div>

        <div className="share-preview" data-testid="share-preview" aria-busy={!made && !error}>
          {made ? (
            made.blob.type.startsWith("video/") ? (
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
          {format === "picture" ? (complete ? "Your finished artwork as a picture." : "Your picture as it is now.") : format === "page" ? "The blank numbered page with a color key: to print, or send to a friend to color." : "Your picture painting itself, color by color. A short video."}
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
          <button className="quiet" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
