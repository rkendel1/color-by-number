import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { decodePng } from "./lib/png.mts";
import { convert } from "../src/conversion/engine.ts";
import { PROFILES, TUNING } from "../src/conversion/profiles.ts";
const level = process.argv[2] as "simple" | "standard" | "detailed";
const raws = process.argv[3]!.split(",").map(Number);
(TUNING as any).paletteBalance = Number(process.argv[4] ?? 0); if (process.argv[5]) PROFILES[level].paletteSize = Number(process.argv[5]); if (process.argv[6]) PROFILES[level].processLongSide = Number(process.argv[6]);
for (const rw of raws) {
  PROFILES[level].watershedRegions = rw;
  const row: string[] = [];
  for (const id of ["p01", "p02", "p06", "p07", "p08"]) {
    const png = decodePng(readFileSync(`${homedir()}/color-anything-probe-private/pkgs/in8/${id}.png`));
    try { const r = await convert({ image: { width: png.width, height: png.height, data: png.data }, complexity: level }); row.push(`${id}:${r.document.regions.length}${r.document.validation.issues.some((i) => i.severity === "warning") ? "w" : ""}/${r.document.stats.sameColorNeighbourFraction}`); }
    catch (e: any) { row.push(`${id}:FAIL ${String(e.message).slice(0, 50)}`); }
  }
  console.log(level, rw, row.join("  "), " range", PROFILES[level].regionMin, PROFILES[level].regionMax);
}
