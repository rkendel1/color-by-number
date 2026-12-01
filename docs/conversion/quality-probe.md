# Conversion quality probe: method

Question: does the engine produce coloring pages people want to color? Not "is the segmentation accurate".
Guiding test: *would someone recognise the subject, enjoy coloring the shapes, and want to keep the finished picture?*

## Privacy rules (enforced by the tool)

* Photos and every probe output live **outside the repository**, by default in `~/color-anything-probe-private/`.
  `scripts/quality-probe.mts` refuses any input or output path inside the repo.
* Photos are known only by private ids (`p01`, `p02`, …). The id → filename map (`index.json`) exists only in the private folder.
* Console output contains ids and numbers only. No photo is converted into a fixture, a test, a screenshot or a document in this repository.
  `.gitignore` also excludes `*-private/`.
* Decoding goes through `sips` into a temp folder that is deleted afterwards.

## What it produces (private folder)

For each photo and each detail level (and each engine variant): a sheet of five panels, `analysis.json`, and a combined `summary.json`.

Panels: source · numbered page · colored page · **region heat map** (every region colored by its size, small = hot, so the region budget can be
seen) · source with the **subject proxy** overlay.

## Measurements

| Metric | Meaning |
|---|---|
| Stage table | Regions after each stage (superpixels → merge → cleanup → assign), and the subject's share of them: *where regions are created and lost* |
| Subject vs background density | Regions per area inside the subject proxy vs outside. Above 1: the subject gets more detail than the background |
| Weak boundaries | Share of boundary length lying where the picture has **no real edge** (gradient < 1.5 ΔE/px): a cut through a smooth area, i.e. a "patch" boundary. Reported overall, for the subject, and for the background |
| Slivers | Regions with elongation > 4 (major/minor axis ratio): long thin strips, unpleasant to color |
| Tiny | Regions under 1.5× the minimum area |
| Needs zoom at fit | Share of regions whose largest inscribed radius is under 6 screen pixels on a 390 px phone at fit zoom |
| Features kept | Small high-contrast structures (eyes, noses, windows, buttons) found as local lightness extrema; "kept" = it has its own region, distinct from the regions around it. Reported for subject/background and the strongest lost ones |
| Color error, same-color neighbours | From the document stats |

**The subject is a proxy.** `subjectProxy()` combines color contrast, edge density and a mild centre prior, and marks the top 30% of the picture. It is used
*only* to compare how detail is distributed, never to change a result, and its mask is shown next to every result so its credibility can be judged.
It is not subject detection.

## Method

1. Establish the failure modes on real photos with the current engine (`--variants current`). Look at the sheets, read the numbers.
2. Only then add candidate deterministic techniques to `scripts/quality-variants.mts` (foreground estimation, region-budget weighting, edge
   preservation, adaptive simplification), each compared **against `current`** on the same photos. No candidate is accepted because it is clever, only
   if the sheets and the measurements are better.
3. Judgement of "enjoyable to color" is made by looking at the sheets and, ultimately, by coloring them on a phone.

Run: `node --import tsx scripts/quality-probe.mts <photos-dir> [output-dir]` (add `--only p03` for one photo).

## Findings so far (5 real photos, private; 2026-12-01)

Mix: four ordinary phone photos of people (a group selfie, a person with a dog, a close selfie in a cluttered cabin, a dusk selfie) and one
stylized high-contrast portrait. **Not yet covered:** an animal alone, a child's drawing, a building, a landscape, flowers, a very dark photo.

**Failure modes (shipped engine, Standard):**

1. **Detail is spread evenly instead of pooled on what matters.** On the four ordinary photos the heat map is nearly uniform: sky, brick,
   water and road get as many small regions as the faces (subject-proxy density ratio 1.03-1.17). The stylized portrait is the exception (2.4).
2. **The budget is created and then destroyed.** Merging *does* favour detailed areas (ratio 1.3-3.7), but the engine merges to 3× its target and
   cleanup then removes 57-75% of regions with one uniform minimum area, flattening the concentration.
3. **Faces lose their features** on ordinary photos (eyes and mouths become patches), while textured backgrounds (clouds, brick) become hundreds of small
   shapes. About 90% of Standard regions are too small to tap comfortably at fit zoom on a phone.
4. **The palette is allocated by pixel count**, so dim scenes spend many slots on near-black; mean color error is 3-7 ΔE.
5. **Metric caveats:** "features kept" is 97-100% and meaningless for faces (it finds high-contrast background lights). The subject proxy is
   unreliable on some photos (it marked sunlit brick and sky). Density ratios are therefore indicative only; judge by the sheets.

**Experiments (each vs `current`; counts matched with controls):**

| Variant | Result |
|---|---|
| H1 edge-protected cleanup (`cleanupProtect`) | **Small effect.** At equal merge targets: +3-9% regions, density ratio +0.03-0.1, more tiny regions. Not the fix. |
| Merge to a lower target (1.5×-2× instead of 3×), shipped cleanup | **Large visual effect.** Calmer backgrounds, detail pooled on faces, readable features; stylized portrait stays fully recognisable at 246 regions. Counts become 250-660 at Standard, below the original 350-1,200 target on some images |

The 3× factor was tuned so synthetic fixtures landed in the spec's region ranges; on real photos it overshoots and prunes blindly. This is a parameter finding,
not a new algorithm. **Open:** validate on the missing photo categories and at Simple/Detailed before changing the shipped engine (an output change needs an
algorithm version bump and new pins), and revisit whether "Standard = 350-1,200 regions" should stay a target at all.

## External region formers compared (2026-12-01, same 5 photos)

Variants: the shipped engine, the same engine with a lower merge target, VTracer 1.0 (watershed at three detail settings;
color-cluster with cutout) and scikit-image's Felzenszwalb, each feeding the engine's own cleanup, palette, boundaries,
labels and validation through the `options.segment` hook. Unlicensed projects (Mystfit/PaintByNumbers, pbngen) were read for
ideas only and are not usable.

**Outcome (judged visually on colored and numbered sheets by the product owner): VTracer watershed looked best.** Contours
follow the subject; color-cluster loses facial features; SLIC reads as cracked paving. Watershed is now the default
(`watershed-vtracer` 2.0.0); SLIC stays selectable (`regionFormer: "slic"`, `slic-ward` 1.0.0) so any page can be compared
or regenerated. Numbers for the default at Simple / Standard / Detailed (`quality-probe --variants current,slic`):

| | Simple | Standard | Detailed |
|---|---|---|---|
| default regions (5 photos) | 108-179 | 387-660 | 1465-1995 |
| original SLIC regions | 108-243 | 555-853 | 1340-1942 |

Still open: the subject-aware detail stage (spend the region budget on the subject, not the background: the density ratio
is ~1 on most photos) — a separate investigation, e.g. an on-device segmentation model — and photos in the missing
categories.
