// Private-photo fidelity numbers only (no images written): how close is the colored page to the original pixels?
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { decodePng } from "./lib/png.mts";
import { convert } from "../src/conversion/engine.ts";
import { TUNING } from "../src/conversion/profiles.ts";
import { deltaE, hexToRgbLab } from "./_labhex.mts";
const stretches = process.argv[2]!.split(",").map(Number);
for (const st of stretches) {
  (TUNING as any)[process.argv[3] ?? "chromaStretch"] = st;
  const rows: string[] = [];
  for (const id of ["p01", "p02", "p06", "p07", "p08"]) {
    const png = decodePng(readFileSync(`${homedir()}/color-anything-probe-private/pkgs/in8/${id}.png`));
    let raw: Float32Array | undefined, labels: Int32Array | undefined, rp: Int32Array | undefined, w = 0, h = 0;
    const r = await convert({ image: { width: png.width, height: png.height, data: png.data }, complexity: "standard" }, { trace: (n, d) => { if (n === "resize") (raw = d.labRaw, w = d.width, h = d.height); if (n === "assign") (labels = d.labels, rp = d.regionPalette); } });
    const pal = r.document.palette.map((p) => hexToRgbLab(p.hex));
    const de: number[] = []; let cOrig = 0, cRes = 0; const vivid: number[] = [];
    const chroma = (a: number, b: number) => Math.hypot(a, b);
    const cs: number[] = []; for (let i = 0; i < w * h; i++) cs.push(chroma(raw![i * 3 + 1]!, raw![i * 3 + 2]!));
    const thr = [...cs].sort((a, b) => a - b)[Math.floor(cs.length * 0.7)]!;
    for (let i = 0; i < w * h; i++) {
      const c = pal[rp![labels![i]!]! - 1]!;
      const d = deltaE(raw![i * 3]!, raw![i * 3 + 1]!, raw![i * 3 + 2]!, c[0], c[1], c[2]);
      de.push(d); cOrig += cs[i]!; cRes += chroma(c[1], c[2]);
      if (cs[i]! >= thr) vivid.push(d);
    }
    const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
    const bad = de.filter((d) => d > 20).length / de.length;
    rows.push(`${id}: bad>20 ${(bad * 100).toFixed(1)}% ΔE ${mean(de).toFixed(1)} vivid ${mean(vivid).toFixed(1)} chroma ${(cRes / cOrig).toFixed(2)} colors ${pal.length} regions ${r.document.regions.length}`);
  }
  console.log(`stretch ${st}\n  ` + rows.join("\n  "));
}
