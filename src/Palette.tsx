import { useEffect, useRef } from "react";
import { useMono } from "./app/monoPreference";
import type { ColoringSession } from "./engine/session";
import { shades } from "./ui/mono";

function inkFor(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.62 ? "#4a3d34" : "#ffffff";
}

export function Palette({ session, nudge }: { session: ColoringSession; nudge: number | null }) {
  const selected = session.selectedColorId;
  const colors = shades(session.page.palette, useMono());
  const refs = useRef(new Map<number, HTMLButtonElement>());

  // "The next color" after one is finished means the next number as shown here.
  useEffect(() => session.setNumberOrder(colors.map((c) => c.id)), [session, colors]);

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
              aria-label={`${c.name}, number ${c.number}, ${finished ? "finished" : `${left} left`}`}
              onClick={() => session.selectColor(c.id)}
            >
              <span className="chip" style={{ background: c.hex, color: inkFor(c.hex) }}>
                {finished ? "✓" : c.number}
              </span>
              <span className="left">{finished ? "done" : `${left} left`}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
