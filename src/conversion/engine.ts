import { polygonBBox } from "../engine/geometry.js";
import { adjacency, assignPalette, finishPalette, paintingOrder, separateNeighbours } from "./assign.js";
import { assetRef, encodeGeometry, encodeRegionMap, GEOMETRY_FORMAT, REGION_MAP_FORMAT } from "./assets.js";
import { buildColoringPage } from "./adapter.js";
import { Context } from "./context.js";
import { agglomerate, cleanup, consolidate } from "./merge.js";
import { bilateral, checkSource, gradient, processingSize, resizeToWorkingCopy, rgbToLabImage } from "./normalize.js";
import { PAGE_WIDTH, PROFILES, TUNING } from "./profiles.js";
import { quantize } from "./quantize.js";
import { boundaryDistance, compact, labelPoints, regionMeans } from "./raster.js";
import { buildRag } from "./rag.js";
import { connectedComponents, slic } from "./slic.js";
import { validate } from "./validate.js";
import { watershedSegment } from "./watershed.js";
import { vectorize } from "./vectorize.js";
import { LINE_PROFILES, VALUE_PROFILES, valueRegions } from "./values.js";
import {
  ALGORITHMS,
  VALUE_ALGORITHM,
  ConversionError,
  DOCUMENT_FORMAT,
  DOCUMENT_VERSION,
  type Complexity,
  type ConversionDocument,
  type ConversionRequest,
  type ConversionResult,
  type ConvertOptions,
  type SegmentInput,
} from "./types.js";

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Converts a picture into a color-by-number document.
 *
 * Deterministic (no randomness, fixed iteration order), cancellable (abort the signal; the promise rejects with a
 * ConversionError of code "cancelled" naming the stage), and independent of the UI, storage and network.
 */
export async function convert(request: ConversionRequest, options: ConvertOptions = {}): Promise<ConversionResult> {
  try {
    return await run(request, options, TUNING.watershedMinRadius);
  } catch (error) {
    // A very fine page can leave a diagonal sliver that outline smoothing collapses (validation catches it). Thinner
    // slivers are not colorable anyway, so absorb more of them and try once more.
    const geometry = error instanceof ConversionError && error.code === "validation-failed" && error.report?.issues.some((i) => i.severity === "error" && (i.code === "geometry-area" || i.code === "label-not-inside"));
    if (geometry && (request.options?.regionFormer ?? "watershed") === "watershed") return run(request, options, TUNING.watershedMinRadius + 0.8);
    throw error;
  }
}

async function run(request: ConversionRequest, options: ConvertOptions, watershedMinRadius: number): Promise<ConversionResult> {
  const ctx = new Context(options);
  const base = PROFILES[request.complexity as Complexity];
  const former = request.options?.regionFormer ?? "watershed";
  // The watershed pages are tuned separately (see profiles.ts): more colors, because every neighbouring pair of regions must differ.
  const watershed = base && former === "watershed" ? { ...base, paletteSize: base.watershedPalette, processLongSide: base.watershedLongSide, regionMin: base.watershedMin, regionMax: base.watershedMax } : base;
  const values = request.options?.values;
  const tonal = values ? (values === "lines" ? LINE_PROFILES : VALUE_PROFILES)[request.complexity as Complexity] : undefined;
  const profile = watershed && tonal ? { ...watershed, paletteSize: values === "lines" ? 2 : values!, processLongSide: tonal.longSide, minAreaFraction: tonal.minAreaFraction } : watershed;
  if (!profile) throw new ConversionError("invalid-image", "normalize", `unknown complexity ${String(request.complexity)}`);
  const lower: Complexity | undefined = request.complexity === "detailed" ? "standard" : request.complexity === "standard" ? "simple" : undefined;
  const opts = request.options ?? {};
  const preserveEdges = opts.preserveEdges ?? true;
  const paletteSize = values ? profile.paletteSize : Math.max(3, Math.min(32, Math.round(opts.paletteSize ?? profile.paletteSize)));

  try {
    const src = request.image;
    const checked = await ctx.run("normalize", () => checkSource(src), (c) => ({ width: c.width, height: c.height, orientation: c.orientation }));

    const size = processingSize(checked.width, checked.height, profile.processLongSide);
    const pw = size.width;
    const ph = size.height;
    const scale = PAGE_WIDTH / pw;
    const pageHeight = round2(ph * scale);
    const minAreaPage = opts.minimumRegionArea ?? Math.round(profile.minAreaFraction * PAGE_WIDTH * pageHeight);
    const minAreaPx = Math.max(4, Math.round(minAreaPage / (scale * scale)));

    const { lab, labRaw, grad, rgb: workingRgb } = await ctx.run(
      "resize",
      async () => {
        const rgb = await resizeToWorkingCopy(src, checked, pw, ph, ctx);
        const raw = rgbToLabImage(rgb, pw * ph);
        const smooth = await bilateral(raw, pw, ph, profile.denoisePasses, TUNING.denoiseRange, ctx);
        return { lab: smooth, labRaw: raw, grad: gradient(smooth, pw, ph), rgb };
      },
      () => ({ width: pw, height: ph }),
    );

    options.trace?.("resize", { width: pw, height: ph, labRaw, labSmooth: lab, gradient: grad });
    // Two ways to the same thing, a numbered region map and its palette: a value study, or a full-color page.
    const colorPage = async () => {
      const centers = await ctx.run("quantize", () => quantize(lab, pw * ph, paletteSize, TUNING.paletteSeparation, ctx, TUNING.chromaStretch, former === "watershed" ? TUNING.paletteBalance : 0), (c) => ({ colors: c.length / 3 }));
      const K = centers.length / 3;

      const superpixelTarget = Math.max(16, Math.min(Math.floor((pw * ph) / 9), Math.round(profile.regionTarget * TUNING.mergeTargetFactor * 2.4)));
      // A number must be one unbroken area of color: the watershed pages never leave two neighbouring regions with the same number.
      const uncapped = former === "watershed";
      const external = options.segment ?? (former === "watershed" ? (input: SegmentInput) => watershedSegment(input, { regions: profile.watershedRegions, speckle: profile.watershedSpeckle }) : undefined);
      const sp = await ctx.run(
        "segment",
        async () => {
          if (!external) return slic(lab, grad, pw, ph, superpixelTarget, preserveEdges ? 9 : 14, 9, ctx);
          const { labels } = await external({ width: pw, height: ph, rgb: workingRgb, labRaw, labSmooth: lab, gradient: grad, targetRegions: profile.regionTarget });
          return connectedComponents(labels, pw, ph); // an external region may be several pieces: each piece is a region
        },
        (s) => ({ superpixels: s.count }),
      );
      options.trace?.("segment", { width: pw, height: ph, labels: sp.labels, count: sp.count });

      // An external segmenter has already formed its regions: skip the engine's own merging.
      const merged = external
        ? { labels: sp.labels, count: sp.count }
        : await (async () => {
            const rag = await ctx.run("adjacency", () => buildRag(sp.labels, pw, ph, lab, grad, sp.count), (r) => ({ regions: r.n }));
            await ctx.run(
              "merge",
              () => agglomerate(rag, { target: Math.round(profile.regionTarget * TUNING.mergeTargetFactor), flatDeltaE: TUNING.flatDeltaE, maxAreaFraction: 0.5, edgeWeight: preserveEdges ? 1.2 : 0.3, centers, paletteCount: K, compactness: TUNING.compactness }, ctx),
              () => ({ regions: rag.aliveCount }),
            );
            return compact(sp.labels, Int32Array.from({ length: rag.n }, (_, i) => {
              let r = i;
              while (rag.parent[r] !== r) r = rag.parent[r]!;
              return r;
            }));
          })();
      options.trace?.("merge", { width: pw, height: ph, labels: merged.labels, count: merged.count });
      const cleaned = await ctx.run("cleanup", () => cleanup(merged.labels, pw, ph, lab, grad, merged.count, { minArea: minAreaPx, minRadius: former === "watershed" ? watershedMinRadius : 1.2, protect: TUNING.cleanupProtect, minProtect: TUNING.cleanupMinProtect }, ctx), (c) => ({ regions: c.count, absorbed: c.absorbed }));
      options.trace?.("cleanup", { width: pw, height: ph, labels: cleaned.labels, count: cleaned.count });
      const labels0 = cleaned.labels;
      const n0 = cleaned.count;

      // Colors first: every region gets one palette color, then neighbours sharing a color are joined (a line on the page
      // should always mean a color change). Boundaries are traced only after that, on the final regions.
      const colored = await ctx.run(
        "assign",
        async () => {
          const first = await regionMeans(labels0, labRaw, n0, ctx);
          const pal0 = assignPalette(first.mean, first.area, centers, K, TUNING.paletteSeparation, TUNING.chromaStretch);
          let joinedRegions = await consolidate(labels0, pw, ph, lab, grad, n0, pal0.regionPalette, uncapped ? Infinity : Math.round((TUNING.consolidateFactor * pw * ph) / profile.regionTarget), uncapped ? TUNING.watershedJoinCompactness : TUNING.minCompactness, ctx);
          let stats = await regionMeans(joinedRegions.labels, labRaw, joinedRegions.count, ctx);
          let regionPalette = joinedRegions.regionPalette;
          let entries = pal0.entries;
          let recolored = 0;
          let joinedTotal = joinedRegions.joined;
          if (uncapped) {
            // Same-numbered neighbours that could not be joined (the union would snake) get different numbers instead.
            const sep = separateNeighbours(joinedRegions.labels, pw, ph, joinedRegions.count, regionPalette, stats.mean, stats.area, entries);
            regionPalette = sep.regionPalette;
            entries = sep.entries;
            recolored = sep.recolored;
            if (sep.unresolved > 0) {
              // No other color was free around them: join them after all.
              joinedRegions = await consolidate(joinedRegions.labels, pw, ph, lab, grad, joinedRegions.count, regionPalette, Infinity, 0, ctx);
              regionPalette = joinedRegions.regionPalette;
              joinedTotal += joinedRegions.joined;
              stats = await regionMeans(joinedRegions.labels, labRaw, joinedRegions.count, ctx);
            }
          }
          const done = finishPalette(entries, regionPalette, stats.mean, stats.area);
          return { labels: joinedRegions.labels, n: joinedRegions.count, regionPalette, stats, ...done, joined: joinedTotal, recolored };
        },
        (c) => ({ colors: c.palette.length, regions: c.n, joined: c.joined }),
      );
      options.trace?.("assign", { width: pw, height: ph, labels: colored.labels, count: colored.n, regionPalette: colored.regionPalette });
      return { labels: colored.labels, n: colored.n, regionPalette: colored.regionPalette, area: colored.stats.area, palette: colored.palette, meanDeltaE: colored.meanDeltaE, joined: colored.joined, recolored: colored.recolored, absorbed: cleaned.absorbed, superpixels: sp.count };
    };
    const colored = tonal
      ? { ...(await valueRegions(labRaw, grad, pw, ph, { values: values!, blur: tonal.blur, minArea: minAreaPx, minRadius: values === "lines" ? 0.9 : watershedMinRadius }, ctx)), recolored: 0 }
      : await colorPage();
    const uncapped = tonal !== undefined || former === "watershed";
    const labels = colored.labels;
    const n = colored.n;

    const vec = await ctx.run("boundaries", () => vectorize(labels, pw, ph, n, scale, ctx, values === "lines" ? 0.7 : TUNING.boundaryTolerance), (v) => ({ vertices: v.vertexCount, chains: v.chainCount }));

    // Label points, then painting order: regions inside another's hole are painted after it. Region id = position + 1.
    const ordered = await ctx.run(
      "labels",
      () => {
        const dist = boundaryDistance(labels, pw, ph);
        const points = labelPoints(labels, dist, pw, ph, n);
        const adj = adjacency(labels, pw, ph, n);
        const lp = points.map((p) => ({ x: p.x * scale, y: p.y * scale }));
        // A value study's shapes nest inside one another (one grey islanded in the next), several deep and not always
        // touching the shape around them. Painting from the largest outline to the smallest is right for any nesting.
        const position = tonal ? largestFirst(vec.polygons) : paintingOrder(adj, vec.polygons, lp);
        return { points, adj, lp, position };
      },
      () => ({ regions: n }),
    );

    const { points, lp, position } = ordered;
    const byPos: number[] = new Array(n);
    for (let r = 0; r < n; r++) byPos[position[r]!] = r;
    const polygons = byPos.map((r) => vec.polygons[r]!);
    const ids = new Uint16Array(pw * ph);
    for (let p = 0; p < ids.length; p++) ids[p] = position[labels[p]!]! + 1;
    const areaPx = Float64Array.from(byPos, (r) => colored.area[r]!);

    const regions = byPos.map((r, i) => {
      const bbox = polygonBBox(Array.from({ length: polygons[i]!.length / 2 }, (_, k) => ({ x: polygons[i]![k * 2]!, y: polygons[i]![k * 2 + 1]! })));
      return {
        id: i + 1,
        paletteId: colored.regionPalette[r]!,
        area: round2(colored.area[r]! * scale * scale),
        labelPosition: { x: round2(lp[r]!.x), y: round2(lp[r]!.y) },
        clearance: round2(Math.max(0, points[r]!.radius - 0.3) * scale),
        bbox: { x: round2(bbox.x), y: round2(bbox.y), width: round2(bbox.width), height: round2(bbox.height) },
      };
    });

    const geometry = encodeGeometry(polygons);
    const regionMap = encodeRegionMap(ids, pw, ph);

    const doc: ConversionDocument = {
      format: DOCUMENT_FORMAT,
      version: DOCUMENT_VERSION,
      algorithm: { ...(tonal ? VALUE_ALGORITHM : ALGORITHMS[former]) },
      settings: { complexity: request.complexity, paletteSize, minimumRegionArea: minAreaPage, preserveEdges, targetRegions: profile.regionTarget, superpixels: colored.superpixels, processingLongSide: profile.processLongSide },
      source: { width: checked.width, height: checked.height, orientationApplied: checked.orientation, fingerprint: checked.fingerprint },
      processing: { width: pw, height: ph },
      page: { width: PAGE_WIDTH, height: pageHeight, scale },
      palette: colored.palette,
      regions,
      assets: { geometry: assetRef("geometry", GEOMETRY_FORMAT, geometry), regionMap: assetRef("regionMap", REGION_MAP_FORMAT, regionMap) },
      stats: {},
      validation: { ok: true, issues: [], metrics: {} },
    };

    const report = await ctx.run(
      "validate",
      () => {
        const page = buildColoringPage(doc, polygons, "validation", "validation");
        return validate({ page, ids, width: pw, height: ph, scale, minAreaPx, regionMin: profile.regionMin, regionMax: profile.regionMax, areaPx, distinctNeighbours: uncapped });
      },
      (r) => ({ errors: r.issues.filter((i) => i.severity === "error").length, warnings: r.issues.filter((i) => i.severity === "warning").length }),
    );
    if (!report.ok) {
      const first = report.issues.find((i) => i.severity === "error")!;
      throw new ConversionError("validation-failed", "validate", first.message, { retryWith: lower, report });
    }

    let sameColorEdges = 0;
    let edges = 0;
    ordered.adj.forEach((set, r) => {
      for (const o of set) if (o > r) (edges++, colored.regionPalette[r] === colored.regionPalette[o] && sameColorEdges++);
    });
    let holeCount = 0;
    for (const h of vec.holes) holeCount += h;
    doc.validation = report;
    doc.stats = {
      regions: n,
      colors: colored.palette.length,
      meanColorErrorDeltaE: round2(colored.meanDeltaE),
      sameColorNeighbourFraction: edges ? Math.round((sameColorEdges / edges) * 1000) / 1000 : 0,
      regionsWithHoles: vec.holes.filter((h) => h > 0).length,
      holes: holeCount,
      boundaryVertices: vec.vertexCount,
      sharedBoundaryChains: vec.chainCount,
      absorbedFragments: colored.absorbed,
      joinedSameColorNeighbours: colored.joined,
      recoloredNeighbours: colored.recolored,
    };
    return { document: doc, assets: { geometry, regionMap }, timings: ctx.timings };
  } catch (error) {
    if (error instanceof ConversionError) throw error;
    throw new ConversionError("internal", ctx.stage, error instanceof Error ? error.message : String(error), { cause: error });
  }
}

/** Painting order by outline size, largest first: a region inside another always has the smaller outline. */
function largestFirst(polygons: Float64Array[]): Int32Array {
  const size = polygons.map((p) => {
    let twice = 0;
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) twice += p[j]! * p[i + 1]! - p[i]! * p[j + 1]!;
    return Math.abs(twice);
  });
  const order = polygons.map((_, i) => i).sort((a, b) => size[b]! - size[a]! || a - b);
  const position = new Int32Array(polygons.length);
  order.forEach((r, i) => (position[r] = i));
  return position;
}
