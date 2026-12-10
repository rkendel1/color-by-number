import { useEffect, useRef } from "react";
import { useMono } from "./app/monoPreference";
import type { ColoringSession } from "./engine/session";
import { monoPalette } from "./ui/mono";

function inkFor(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.62 ? "#4a3d34" : "#ffffff";
}

export function Palette({ session, nudge }: { session: ColoringSession; nudge: number | null }) {
  const selected = session.selectedColorId;
  const colors = useMono() ? monoPalette(session.page.palette) : session.page.palette;
  const refs = useRef(new Map<number, HTMLButtonElement>());

  // Keep the chosen color in view when it changes by itself (auto-advance, undo, a wrong tap pointing at the right one).
  useEffect(() => {
    if (selected !== null) refs.current.get(selected)?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [selected]);

  return (
    <nav className="palette" aria-label="Colors">
      <div className="swatches" role="radiogroup">
        {colors.map((c) => {
          const left = session.remaining(c.id);
          const finished = left === 0;
          return (
            <button
              key={c.id}
              ref={(el) => {
                if (el) refs.current.set(c.id, el);
              }}
              className={`swatch${c.id === selected ? " on" : ""}${finished ? " done" : ""}${nudge === c.id ? " nudge" : ""}`}
              role="radio"
              aria-checked={c.id === selected}
              aria-label={`${c.name}, number ${c.id}, ${finished ? "finished" : `${left} left`}`}
              onClick={() => session.selectColor(c.id)}
            >
              <span className="chip" style={{ background: c.hex, color: inkFor(c.hex) }}>
                {finished ? "✓" : c.id}
              </span>
              <span className="left">{finished ? "done" : `${left} left`}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
