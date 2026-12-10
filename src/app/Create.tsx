import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fromBase64 } from "../backup/base64";
import { convertInWorker, warmUpConversion } from "../conversion/client";
import { toColoringPage } from "../conversion/adapter";
import { PROFILES } from "../conversion/profiles";
import { ConversionError, type Complexity, type ConversionResult, type ShadeChoice, type StageEvent } from "../conversion/types";
import { looksLikeLineArt } from "../conversion/values";
import type { ColoringPage } from "../engine/types";
import type { UserPictureCrop } from "../pictures/catalog";
import { buildUserRecord, defaultTitle, newPictureId, saveUserPicture } from "../pictures/userPictures";
import { useApp } from "./AppContext";
import { PRESETS, aspectOf, centeredView, changePreset, clampView, cropRect, panBy, zoomBy, MAX_ZOOM, type CropPreset, type CropView } from "./crop";
import { cropToImageSource, drawCrop, openPhoto, type OpenPhoto } from "./photo";
import { navigate } from "./router";
import { ScreenHeader } from "./ScreenHeader";
import { thumbnailUrl } from "./thumbnail";
import { useMono } from "./monoPreference";

const LEVELS: { id: Complexity; label: string; blurb: string }[] = [
  { id: "simple", label: "Simple", blurb: "Big, calm shapes" },
  { id: "standard", label: "Standard", blurb: "A good balance" },
  { id: "detailed", label: "Detailed", blurb: "Lots of fine shapes" },
];

/** Full color, or a study in a few greys for people who work in black and grey, or a drawing's own lines. */
const SHADES: { id: ShadeChoice | "full"; label: string; blurb: string }[] = [
  { id: "full", label: "Color", blurb: "The photo's own colors" },
  { id: 3, label: "3", blurb: "Dark, middle and light" },
  { id: 5, label: "5", blurb: "Five shades of grey" },
  { id: 7, label: "7", blurb: "Seven shades of grey" },
  { id: "lines", label: "Line work", blurb: "A drawing: its ink and the paper" },
];

const STAGE_TEXT: Partial<Record<StageEvent["stage"], string>> = {
  normalize: "Reading your photo",
  resize: "Getting it ready",
  quantize: "Choosing colors",
  segment: "Finding the shapes",
  cleanup: "Tidying up",
  assign: "Matching colors",
  boundaries: "Drawing the outlines",
  labels: "Placing the numbers",
  validate: "Checking the page",
};

type Step = "pick" | "frame" | "detail";
interface Converted {
  key: string;
  result: ConversionResult;
  page: ColoringPage;
}

/** Make a coloring page from a photo: choose, frame, pick the detail with a live preview, then save. Everything stays on this device. */
export function Create({ from, tip }: { from?: string; tip?: string }) {
  const { store, repo, catalog, ready } = useApp();
  const [step, setStep] = useState<Step>("pick");
  const [photo, setPhoto] = useState<OpenPhoto | null>(null);
  const [preset, setPreset] = useState<CropPreset>("whole");
  const [view, setView] = useState<CropView>({ zoom: 1, cx: 0, cy: 0 });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [title, setTitle] = useState("");
  const [baseTitle, setBaseTitle] = useState<string | null>(null);
  const photoRef = useRef<OpenPhoto | null>(null);

  // Get the worker and its WebAssembly ready while the person chooses and frames, so conversion starts at once.
  useEffect(() => void warmUpConversion(), []);

  const aspect = photo ? aspectOf(preset, photo.width, photo.height) : 1;
  const rect = photo ? cropRect(photo.width, photo.height, aspect, view) : null;

  const adopt = useCallback((p: OpenPhoto, framing?: UserPictureCrop) => {
    photoRef.current?.bitmap.close();
    photoRef.current = p;
    setPhoto(p);
    if (framing) {
      setPreset(framing.preset);
      setView(clampView(p.width, p.height, aspectOf(framing.preset, p.width, p.height), { zoom: framing.zoom, cx: framing.cx, cy: framing.cy }));
    } else {
      setPreset("whole");
      setView(centeredView(p.width, p.height));
    }
    setError(null);
    setStep("frame");
  }, []);

  useEffect(() => () => photoRef.current?.bitmap.close(), []);

  const choose = async (file: File | undefined | null) => {
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      const p = await openPhoto(file);
      if (!title) void catalog.listUser().then((l) => setTitle((t) => t || defaultTitle(new Date(), l.map((r) => r.title))));
      adopt(p);
    } catch (e) {
      setError(e instanceof ConversionError ? `That photo couldn't be opened: ${e.message.replace(/^[a-z]+: /, "")}` : "That photo couldn't be opened.");
    } finally {
      setLoading(false);
    }
  };

  // "Make another version" of a picture you already made: start from the stored original and framing.
  useEffect(() => {
    if (!from) return;
    let live = true;
    void (async () => {
      await ready;
      const rec = await catalog.getUserRecord(from);
      if (!live) return;
      if (!rec?.source) return setError("The original photo for that picture isn't stored on this device, so another version can't be made from it.");
      setLoading(true);
      try {
        const bytes = fromBase64(rec.source.data);
        const p = await openPhoto(new Blob([bytes as BlobPart], { type: rec.source.type }));
        if (!live) return p.bitmap.close();
        const list = await catalog.listUser();
        setTitle(defaultTitle(new Date(), list.map((r) => r.title)).replace(/^Photo/, rec.title));
        setBaseTitle(rec.title);
        adopt(p, rec.crop);
      } catch {
        setError("The stored photo couldn't be opened.");
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [from, catalog, ready, adopt]);

  return (
    <main className="screen create" data-step={step}>
      <ScreenHeader title={from ? "Another version" : "Color your photo"} subtitle={step === "pick" ? "Turn a picture of yours into a coloring page. It never leaves this device." : undefined} />
      {error && (
        <div className="notice bad" role="alert" data-testid="create-error">
          {error}
        </div>
      )}
      {step === "pick" && <Pick onFile={choose} loading={loading} tip={tip} />}
      {step === "frame" && photo && rect && (
        <Frame
          photo={photo}
          preset={preset}
          aspect={aspect}
          view={view}
          setView={setView}
          onPreset={(p) => {
            setPreset(p);
            setView((v) => changePreset(photo.width, photo.height, aspectOf(p, photo.width, photo.height), v));
          }}
          onBack={() => (from ? navigate({ name: "pictures" }) : setStep("pick"))}
          onNext={() => setStep("detail")}
        />
      )}
      {step === "detail" && photo && rect && (
        <Detail
          photo={photo}
          rect={rect}
          framing={{ preset, zoom: view.zoom, cx: view.cx, cy: view.cy, ...rect }}
          title={title}
          setTitle={setTitle}
          baseTitle={baseTitle}
          onBack={() => setStep("frame")}
          services={{ store, repo, catalog }}
        />
      )}
    </main>
  );
}

function Pick({ onFile, loading, tip }: { onFile(f: File | undefined | null): void; loading: boolean; tip?: string }) {
  const [over, setOver] = useState(false);
  return (
    <section
      className={`pick ${over ? "over" : ""}`}
      onDragOver={(e) => (e.preventDefault(), setOver(true))}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onFile(e.dataTransfer.files[0]);
      }}
    >
      <label className="primary big" aria-busy={loading}>
        {loading ? "Opening…" : "Choose a photo"}
        <input className="file-input" type="file" accept="image/*" data-testid="photo-input" disabled={loading} onChange={(e) => (onFile(e.target.files?.[0]), (e.target.value = ""))} />
      </label>
      <label className="quiet big">
        Take a photo
        <input className="file-input" type="file" accept="image/*" capture="environment" data-testid="camera-input" disabled={loading} onChange={(e) => (onFile(e.target.files?.[0]), (e.target.value = ""))} />
      </label>
      <ul className="tips">
        <li>Pets, kids' drawings, flowers and landscapes work best.</li>
        {tip && <li>{tip}</li>}
        <li>Your original photo is kept safe and never changed.</li>
        <li>Nothing is uploaded: it all happens on this device.</li>
      </ul>
    </section>
  );
}

function Frame({
  photo,
  preset,
  aspect,
  view,
  setView,
  onPreset,
  onBack,
  onNext,
}: {
  photo: OpenPhoto;
  preset: CropPreset;
  aspect: number;
  view: CropView;
  setView(v: CropView | ((v: CropView) => CropView)): void;
  onPreset(p: CropPreset): void;
  onBack(): void;
  onNext(): void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ width: 300, height: 300 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number } | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  // Fit the frame to the space: as wide as the screen allows without taking more than half its height.
  useEffect(() => {
    const el = wrap.current!;
    const measure = () => {
      const maxW = Math.max(120, el.clientWidth);
      const maxH = Math.max(160, window.innerHeight * 0.5);
      const width = Math.min(maxW, maxH * aspect);
      setBox({ width: Math.round(width), height: Math.round(width / aspect) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => (ro.disconnect(), window.removeEventListener("resize", measure));
  }, [aspect]);

  const rect = cropRect(photo.width, photo.height, aspect, view);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = Math.round(box.width * dpr);
    c.height = Math.round(box.height * dpr);
    drawCrop(c, photo, rect);
  }, [photo, rect.x, rect.y, rect.width, rect.height, box.width, box.height]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = (f: (v: CropView) => CropView) => setView((v) => f(clampView(photo.width, photo.height, aspect, v)));
  const frac = (clientX: number, clientY: number) => {
    const r = canvas.current!.getBoundingClientRect();
    return { fx: (clientX - r.left) / r.width, fy: (clientY - r.top) / r.height };
  };

  return (
    <section className="frame">
      <div ref={wrap} className="frame-wrap">
        <div className="frame-box" style={{ width: box.width, height: box.height }}>
          <canvas
            ref={canvas}
            data-testid="crop-canvas"
            role="img"
            aria-label="Your photo. Drag to move it, pinch or use the zoom slider to zoom."
            style={{ width: box.width, height: box.height }}
            onPointerDown={(e) => {
              (e.target as HTMLElement).setPointerCapture(e.pointerId);
              pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
              if (pointers.current.size === 2) {
                const [a, b] = [...pointers.current.values()];
                pinch.current = { dist: Math.hypot(a!.x - b!.x, a!.y - b!.y) };
              }
            }}
            onPointerMove={(e) => {
              const prev = pointers.current.get(e.pointerId);
              if (!prev) return;
              const next = { x: e.clientX, y: e.clientY };
              pointers.current.set(e.pointerId, next);
              if (pointers.current.size === 1) {
                apply((v) => panBy(photo.width, photo.height, aspect, v, next.x - prev.x, next.y - prev.y, box.width));
              } else if (pointers.current.size === 2 && pinch.current) {
                const [a, b] = [...pointers.current.values()];
                const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
                const { fx, fy } = frac((a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
                const factor = dist / Math.max(1, pinch.current.dist);
                pinch.current = { dist };
                apply((v) => zoomBy(photo.width, photo.height, aspect, v, factor, fx, fy));
              }
            }}
            onPointerUp={(e) => (pointers.current.delete(e.pointerId), (pinch.current = null))}
            onPointerCancel={(e) => (pointers.current.delete(e.pointerId), (pinch.current = null))}
            onWheel={(e) => {
              const { fx, fy } = frac(e.clientX, e.clientY);
              apply((v) => zoomBy(photo.width, photo.height, aspect, v, Math.exp(-e.deltaY * 0.002), fx, fy));
            }}
          />
          <div className="thirds" aria-hidden="true" />
        </div>
      </div>

      <div className="presets" role="radiogroup" aria-label="Shape">
        {PRESETS.map((p) => (
          <button key={p.id} role="radio" aria-checked={preset === p.id} data-preset={p.id} onClick={() => onPreset(p.id)}>
            <i className={`shape ${p.id}`} aria-hidden="true" />
            {p.label}
          </button>
        ))}
      </div>

      <label className="zoom">
        <span>Zoom</span>
        <input
          type="range"
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={view.zoom}
          data-testid="zoom"
          aria-label="Zoom"
          onChange={(e) => apply((v) => zoomBy(photo.width, photo.height, aspect, v, Number(e.target.value) / v.zoom))}
        />
      </label>
      <p className="muted-line">Drag to move the photo. Pinch or use the slider to zoom.</p>

      <div className="step-actions">
        <button className="quiet" onClick={onBack}>
          Back
        </button>
        <button className="primary" data-testid="frame-next" onClick={onNext}>
          Next: choose the detail
        </button>
      </div>
    </section>
  );
}

function Detail({
  photo,
  rect,
  framing,
  title,
  setTitle,
  baseTitle,
  onBack,
  services,
}: {
  photo: OpenPhoto;
  rect: { x: number; y: number; width: number; height: number };
  framing: UserPictureCrop;
  title: string;
  setTitle(t: string): void;
  baseTitle: string | null;
  onBack(): void;
  services: Pick<ReturnType<typeof useApp>, "store" | "repo" | "catalog">;
}) {
  const [level, setLevel] = useState<Complexity>("standard");
  const [mode, setMode] = useState<"outline" | "colored">("outline");
  const [converted, setConverted] = useState<Record<string, Converted | undefined>>({});
  const [running, setRunning] = useState<{ level: Complexity; stage: string } | null>(null);
  const [problem, setProblem] = useState<{ message: string; retryWith?: Complexity } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const framingKey = `${rect.x},${rect.y},${rect.width},${rect.height}`;
  const image = useMemo(() => cropToImageSource(photo, rect), [photo, framingKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // A drawing starts on "Line work" (full color would lose its finer strokes); the person can pick anything else.
  const [shade, setShade] = useState<ShadeChoice | "full">(() => (looksLikeLineArt(image) ? "lines" : "full"));
  // Line work is traced from a larger copy than a photo needs.
  const source = useMemo(() => (shade === "full" ? image : cropToImageSource(photo, rect, 1600)), [image, shade === "full"]); // eslint-disable-line react-hooks/exhaustive-deps

  const slot = (l: Complexity) => `${l}:${shade}`;
  const current = converted[slot(level)];
  const run = useCallback(
    (which: Complexity) => {
      abort.current?.abort();
      const ac = new AbortController();
      abort.current = ac;
      setProblem(null);
      setRunning({ level: which, stage: "Reading your photo" });
      convertInWorker({ image: source, complexity: which, options: shade === "full" ? {} : { values: shade } }, { signal: ac.signal, onStage: (e) => e.phase === "start" && STAGE_TEXT[e.stage] && setRunning({ level: which, stage: STAGE_TEXT[e.stage]! }) })
        .then((result) => {
          if (ac.signal.aborted) return;
          const page = toColoringPage(result.document, result.assets.geometry, { id: `preview-${framingKey}-${which}-${shade}`, title: "Preview" });
          setConverted((c) => ({ ...c, [`${which}:${shade}`]: { key: framingKey, result, page } }));
          setRunning(null);
        })
        .catch((e: unknown) => {
          if (e instanceof ConversionError && e.code === "cancelled") return setRunning(null);
          const ce = e instanceof ConversionError ? e : null;
          setProblem({
            message: ce?.code === "validation-failed" ? "This photo is too tricky at that detail level." : ce?.message.replace(/^[a-z]+: /, "") || "Something went wrong making the picture.",
            retryWith: ce?.retryWith,
          });
          setRunning(null);
        });
    },
    [source, shade, framingKey],
  );

  // Make the chosen level when it is chosen (or when the framing changed). Leaving the screen stops any work in progress.
  useEffect(() => {
    if (converted[slot(level)]?.key === framingKey) return;
    run(level);
  }, [level, shade, framingKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => abort.current?.abort(), []);

  const mono = useMono();
  const previewUrl = useMemo(() => (current ? thumbnailUrl(current.page, mode === "colored" ? "all" : [], 720) : null), [current, mode, mono]);
  const regions = current?.result.document.regions.length ?? 0;
  const colors = current?.result.document.palette.length ?? 0;
  const minutes = Math.max(1, Math.round((regions * 3) / 60));

  const save = async () => {
    if (!current || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const id = newPictureId();
      const bytes = new Uint8Array(await photo.file.arrayBuffer());
      const record = buildUserRecord({ id, title: title.trim() || "My photo", result: current.result, original: { type: photo.file.type, bytes }, crop: framing, createdAt: new Date().toISOString() });
      await saveUserPicture(services.store, record);
      services.catalog.forget(id);
      const meta = await services.repo.openPicture({ id }, record.document.regions.length);
      navigate({ name: "color", projectId: meta.id });
    } catch {
      setSaveError("Couldn't save on this device. Storage may be full. Your photo is unchanged; try again, or free some space.");
      setSaving(false);
    }
  };

  return (
    <section className="detail">
      <div className="preview" data-testid="preview" aria-busy={running !== null}>
        {previewUrl ? <img src={previewUrl} alt={`Preview of your coloring page at ${level} detail`} /> : <div className="preview-blank" />}
        {running && (
          <div className="preview-busy" role="status" data-testid="converting">
            <div className="spinner" aria-hidden="true" />
            <strong>{running.stage}…</strong>
            <button
              className="quiet"
              data-testid="cancel-convert"
              onClick={() => {
                abort.current?.abort();
                setRunning(null);
              }}
            >
              Cancel
            </button>
          </div>
        )}
      </div>

      <div className="seg" role="radiogroup" aria-label="Preview" style={{ justifySelf: "center" }}>
        <button role="radio" aria-checked={mode === "outline"} onClick={() => setMode("outline")}>
          Coloring page
        </button>
        <button role="radio" aria-checked={mode === "colored"} onClick={() => setMode("colored")}>
          Finished
        </button>
      </div>

      <div className="shade-choice">
        <span id="shades-label">Shades</span>
        <div className="seg" role="radiogroup" aria-labelledby="shades-label">
          {SHADES.map((s) => (
            <button key={s.id} role="radio" aria-checked={shade === s.id} data-shades={s.id} title={s.blurb} onClick={() => setShade(s.id)}>
              {s.label}
            </button>
          ))}
        </div>
        <small>{SHADES.find((s) => s.id === shade)!.blurb}</small>
      </div>

      <div className="levels" role="radiogroup" aria-label="Detail">
        {LEVELS.map((l) => {
          const c = converted[slot(l.id)];
          const n = c?.result.document.regions.length;
          return (
            <button key={l.id} role="radio" aria-checked={level === l.id} data-level={l.id} onClick={() => setLevel(l.id)}>
              <strong>{l.label}</strong>
              <span>{l.blurb}</span>
              <small>{n ? `${n} shapes` : shade === "full" ? `about ${PROFILES[l.id].regionMin}-${PROFILES[l.id].regionMax}` : "\u00a0"}</small>
            </button>
          );
        })}
      </div>

      {problem && (
        <div className="notice bad" role="alert" data-testid="convert-problem">
          {problem.message}{" "}
          {problem.retryWith && (
            <button className="text-link" onClick={() => setLevel(problem.retryWith!)}>
              Try {problem.retryWith}
            </button>
          )}
        </div>
      )}

      {current && !running && (
        <p className="facts" data-testid="facts">
          {regions} shapes, {colors} {shade === "full" ? "colors" : "shades"}. About {minutes} {minutes === 1 ? "minute" : "minutes"} to color.
        </p>
      )}

      <label className="name">
        <span>Name</span>
        <input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} placeholder={baseTitle ? `${baseTitle} (more detail)` : "My photo"} aria-label="Name" />
      </label>
      {saveError && (
        <div className="notice bad" role="alert">
          {saveError}
        </div>
      )}
      <div className="step-actions">
        <button className="quiet" onClick={onBack} disabled={saving}>
          Back
        </button>
        <button className="primary" data-testid="save-picture" disabled={!current || running !== null || saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Save and start coloring"}
        </button>
      </div>
    </section>
  );
}
