/**
 * The bar for looking at one shade at a time. Tap a number, or step with the arrows (or the arrow keys); "Build up" shows
 * 1 through that number together; "Lines" turns the outlines off to see the shades alone.
 */
import { useEffect, useRef } from "react";
import type { PaletteColor } from "../engine/types";
import { clampStep, describeView, type LayerView } from "../ui/layers";
import { shades } from "../ui/mono";

interface Props {
  palette: readonly PaletteColor[];
  mono: boolean;
  view: LayerView;
  set(view: LayerView): void;
  onClose(): void;
  onSend(): void;
}

export function LayerBar({ palette, mono, view, set, onClose, onSend }: Props) {
  const key = shades(palette, mono);
  const go = (step: number) => set({ ...view, step: clampStep(step, key.length) });
  const refs = useRef(new Map<number, HTMLButtonElement>());
  useEffect(() => {
    refs.current.get(view.step)?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [view.step]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") go(view.step + 1);
      else if (e.key === "ArrowLeft") go(view.step - 1);
      else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  });

  return (
    <nav className="layerbar" aria-label="View one shade at a time" data-testid="layerbar">
      <div className="layer-row">
        <div className="seg" role="radiogroup" aria-label="What to show">
          <button role="radio" aria-checked={!view.build} onClick={() => set({ ...view, build: false })} data-testid="layers-only">
            Just one
          </button>
          <button role="radio" aria-checked={view.build} onClick={() => set({ ...view, build: true })} data-testid="layers-build">
            Build up
          </button>
        </div>
        <button className="chip-toggle" role="switch" aria-checked={view.lines} onClick={() => set({ ...view, lines: !view.lines })} data-testid="layers-lines">
          Lines
        </button>
      </div>
      <div className="layer-row">
        <button className="icon" aria-label="Previous number" disabled={view.step <= 1} onClick={() => go(view.step - 1)}>
          ‹
        </button>
        <div className="swatches" role="radiogroup" aria-label="Number">
          {key.map((c) => (
            <button
              key={c.id}
              ref={(el) => void (el && refs.current.set(c.number, el))}
              className={`swatch${c.number === view.step ? " on" : ""}${view.build && c.number < view.step ? " in" : ""}`}
              role="radio"
              aria-checked={c.number === view.step}
              aria-label={`Number ${c.number}, ${c.name}`}
              onClick={() => go(c.number)}
              data-step={c.number}
            >
              <span className="chip" style={{ background: c.hex, color: parseInt(c.hex.slice(3, 5), 16) > 150 ? "#4a3d34" : "#ffffff" }}>
                {c.number}
              </span>
            </button>
          ))}
        </div>
        <button className="icon" aria-label="Next number" disabled={view.step >= key.length} onClick={() => go(view.step + 1)} data-testid="layers-next">
          ›
        </button>
      </div>
      <div className="layer-row">
        <span className="muted" role="status" data-testid="layers-status">
          {describeView(view)}
        </span>
        <button className="quiet small" onClick={onSend} data-testid="layers-send">
          Send to Procreate
        </button>
        <button className="primary small" onClick={onClose} data-testid="layers-done">
          Done
        </button>
      </div>
    </nav>
  );
}
