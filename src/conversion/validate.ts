import { RegionIndex } from "../engine/geometry.js";
import type { ColoringPage } from "../engine/types.js";
import type { ValidationIssue, ValidationReport } from "./types.js";
import { pieceCounts } from "./raster.js";

export interface ValidateInput {
  page: ColoringPage;
  /** Region id of every working-copy pixel (1..N); 0 never appears. */
  ids: Uint16Array;
  width: number;
  height: number;
  scale: number;
  minAreaPx: number;
  regionMin: number;
  regionMax: number;
  /** Area, in working-copy pixels, of each region by id-1. */
  areaPx: Float64Array;
  /** Require that no two neighbouring regions share a number (a number is one unbroken area of color). */
  distinctNeighbours?: boolean;
}

/** Set from measurements over the fixtures (0.95-0.99 with the shipped smoothing): this is shape drift from smoothing, not tap error. */
const THRESH = { hitError: 0.9, hitWarn: 0.94 };

/**
 * Stage "validate": prove the result is a usable coloring page before anyone sees it. Errors reject the result;
 * warnings are kept in the document. Includes a direct contract test: build the canvas's own hit-test index from the
 * output and check it agrees with the pixels the regions came from.
 */
export function validate(input: ValidateInput): ValidationReport {
  const { page, ids, width: w, height: h, scale } = input;
  const issues: ValidationIssue[] = [];
  const err = (code: string, message: string, regionId?: number) => issues.push({ severity: "error", code, message, ...(regionId === undefined ? {} : { regionId }) });
  const warn = (code: string, message: string, regionId?: number) => issues.push({ severity: "warning", code, message, ...(regionId === undefined ? {} : { regionId }) });
  const n = page.regions.length;

  if (n < 2) err("empty", `only ${n} region${n === 1 ? "" : "s"}: the picture has no distinct shapes to color`);
  if (n > input.regionMax * 2) err("fragmented", `${n} regions is far more than the ${input.regionMax} this setting expects`);
  else if (n > input.regionMax) warn("many-regions", `${n} regions is above this setting's usual ${input.regionMax}`);
  else if (n >= 2 && n < input.regionMin) warn("few-regions", `${n} regions is below this setting's usual ${input.regionMin}: the picture is simple, or try a higher detail`);

  if (input.distinctNeighbours) {
    let first = 0;
    let count = 0;
    const same = (a: number, b: number) => a !== b && page.regions[a - 1]!.paletteId === page.regions[b - 1]!.paletteId;
    for (let y = 0; y < h && count < 50; y++) {
      for (let x = 0; x < w; x++) {
        const a = ids[y * w + x]!;
        const right = x < w - 1 ? ids[y * w + x + 1]! : a;
        const down = y < h - 1 ? ids[(y + 1) * w + x]! : a;
        if (same(a, right) || same(a, down)) {
          if (!first) first = a;
          count++;
        }
      }
    }
    if (count) err("same-number-neighbours", `region ${first} touches a region with the same number (a number must be one unbroken area of color)`, first);
  }

  const idSet = new Set<number>();
  page.regions.forEach((r, i) => {
    if (idSet.has(r.id)) err("duplicate-id", `region id ${r.id} appears twice`, r.id);
    idSet.add(r.id);
    if (r.id !== i + 1) err("id-order", `region ${i + 1} has id ${r.id}; the canvas needs ids 1..N in painting order`, r.id);
  });

  const paletteIds = new Set(page.palette.map((c) => c.id));
  if (paletteIds.size !== page.palette.length) err("duplicate-palette-id", "a palette id appears twice");
  page.palette.forEach((c, i) => {
    if (c.id !== i + 1) err("palette-id-order", `palette entry ${i + 1} has id ${c.id}`);
    if (!/^#[0-9a-f]{6}$/.test(c.hex)) err("palette-color", `palette ${c.id} has an invalid color ${c.hex}`);
  });
  const perPalette = new Map<number, number>();
  for (const r of page.regions) {
    if (!paletteIds.has(r.paletteId)) err("missing-palette", `region ${r.id} uses palette ${String(r.paletteId)}, which does not exist`, r.id);
    perPalette.set(r.paletteId, (perPalette.get(r.paletteId) ?? 0) + 1);
  }
  for (const c of page.palette) {
    if ((perPalette.get(c.id) ?? 0) !== c.totalRegions) err("palette-count", `palette ${c.id} says ${c.totalRegions} regions but ${perPalette.get(c.id) ?? 0} use it`);
    if (c.totalRegions === 0) err("unused-palette", `palette color ${c.id} is not used by any region`);
  }

  let boundsBad = 0;
  for (const r of page.regions) {
    const p = r.polygon;
    if (p.length < 3) {
      err("open-boundary", `region ${r.id} has only ${p.length} boundary points`, r.id);
      continue;
    }
    let area2 = 0;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const a = p[i]!;
      const b = p[j]!;
      if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) {
        err("invalid-geometry", `region ${r.id} has a non-finite coordinate`, r.id);
        break;
      }
      if (a.x < -0.01 || a.y < -0.01 || a.x > page.width + 0.01 || a.y > page.height + 0.01) boundsBad++;
      area2 += b.x * a.y - a.x * b.y;
    }
    const polyArea = Math.abs(area2) / 2;
    const raster = input.areaPx[r.id - 1]! * scale * scale;
    if (polyArea < raster * 0.45) err("geometry-area", `region ${r.id}'s outline encloses ${polyArea.toFixed(0)} units² but the region covers ${raster.toFixed(0)}`, r.id);
    const lp = r.labelPosition;
    if (!(lp.x >= 0 && lp.y >= 0 && lp.x <= page.width && lp.y <= page.height)) err("label-out-of-bounds", `region ${r.id}'s number is placed outside the page`, r.id);
    if (!(r.clearance > 0.2 * scale)) warn("label-no-room", `region ${r.id} has almost no room for its number`, r.id);
  }
  if (boundsBad) err("out-of-bounds", `${boundsBad} boundary points lie outside the page`);

  // Contract test: the canvas's own hit-test index, on the engine's output.
  const index = new RegionIndex(page.regions);
  let labelMisses = 0;
  for (const r of page.regions) {
    const hit = index.hitTest(r.labelPosition.x, r.labelPosition.y);
    if (hit !== r.id) {
      labelMisses++;
      if (labelMisses <= 5) err("label-not-inside", `region ${r.id}'s number at (${r.labelPosition.x.toFixed(1)}, ${r.labelPosition.y.toFixed(1)}) hits region ${String(hit)} instead`, r.id);
    }
  }
  if (labelMisses > 5) err("label-not-inside", `${labelMisses} regions in all have numbers that do not hit-test as their own region`);

  const step = Math.max(1, Math.floor((w * h) / 9000));
  let agree = 0;
  let sampled = 0;
  for (let p = Math.floor(step / 2); p < w * h; p += step) {
    const x = p % w;
    const y = (p - x) / w;
    sampled++;
    if (index.hitTest((x + 0.5) * scale, (y + 0.5) * scale) === ids[p]) agree++;
  }
  const hitAgreement = sampled ? agree / sampled : 1;
  if (hitAgreement < THRESH.hitError) err("hit-test", `only ${(hitAgreement * 100).toFixed(1)}% of sampled points hit-test to the region they belong to`);
  else if (hitAgreement < THRESH.hitWarn) warn("hit-test", `${(hitAgreement * 100).toFixed(1)}% of sampled points hit-test to their own region (boundaries drift slightly)`);

  const pieces = pieceCounts(Int32Array.from(ids, (v) => v - 1), w, h, n);
  let split = 0;
  let tiny = 0;
  let smallest = Infinity;
  for (let i = 0; i < n; i++) {
    if (pieces[i] !== 1) {
      split++;
      if (split <= 5) err("disconnected", `region ${i + 1} is in ${pieces[i]} separate pieces`, i + 1);
    }
    smallest = Math.min(smallest, input.areaPx[i]!);
    if (input.areaPx[i]! < input.minAreaPx * 0.5 && n > 2) {
      tiny++;
      if (tiny <= 5) err("tiny-fragment", `region ${i + 1} covers only ${input.areaPx[i]} pixels`, i + 1);
    }
  }
  if (split > 5) err("disconnected", `${split} regions in all are split into pieces`);
  if (tiny > 5) err("tiny-fragment", `${tiny} regions in all are unusably small`);

  const areas = Array.from(input.areaPx).sort((a, b) => a - b);
  const metrics = {
    regions: n,
    palette: page.palette.length,
    hitAgreement: Math.round(hitAgreement * 10000) / 10000,
    smallestRegionPx: Number.isFinite(smallest) ? smallest : 0,
    medianRegionPx: areas[areas.length >> 1] ?? 0,
    tinyRegions: tiny,
    disconnectedRegions: split,
    labelMisses,
  };
  return { ok: !issues.some((i) => i.severity === "error"), issues, metrics };
}
