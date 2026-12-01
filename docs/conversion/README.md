# Image-to-coloring engine (Slice 2)

A standalone, deterministic converter from any picture to a color-by-number document the Slice 1A canvas can draw and
hit-test. It lives in [`src/conversion/`](../../src/conversion/) and knows nothing about the UI, storage, FeltDB, a
server or a model. Everything below is measured by scripts in [`scripts/`](../../scripts/); the numbers are from this
repository's runs on an Apple-silicon Mac (Node v26.14.0, Chrome headless), not from a phone.

```ts
import { convert, toColoringPage } from "src/conversion";
const { document, assets } = await convert({ image, complexity: "standard" }, { signal, onStage });
const page = toColoringPage(document, assets.geometry, { id, title });   // exactly what the canvas consumes
```

## The contract with the canvas

Read from the Slice 1A code, not assumed. The canvas consumes `ColoringPage` ([`src/engine/types.ts`](../../src/engine/types.ts)):
regions with a plain outer `polygon` (no holes), `paletteId`, `area`, `labelPosition`, `clearance`, `bbox`.

| Fact about Slice 1A | What the engine does about it |
|---|---|
| The renderer indexes `page.regions[id - 1]` | Region ids are exactly 1..N in array order |
| Regions paint in array order; a tap picks the **topmost** polygon containing the point | Regions inside another's *hole* are ordered after it (depth, then index), so the outer polygon's missing hole is painted over |
| Polygons are even-odd, no holes | Each region's outer ring only; shared boundaries are identical on both sides (see below) |
| `labelPosition` must be in the *visible* part; `clearance` sizes the number | Pole of inaccessibility from an exact distance transform of the region map (not a centroid) |
| Coordinates: x right, y down, page 1000 units wide | Same; height = 1000 × processing aspect. `document.page.scale` = page units per working pixel |
| Persistence is IndexedDB key/value (small values) | The document is JSON-sized (26-273 KB); geometry and region raster are binary assets referenced by size + checksum |

`toColoringPage` verifies the format version and the geometry asset's size and checksum before building the page, and
throws a plain message if they do not match. There is no parallel region format.

### The document (`color-anything.conversion`, version 1; algorithm `watershed-vtracer` 2.0.0, or `slic-ward` 1.0.0)

`source` and `processing` dimensions, `page`, `settings` (complexity, palette size, minimum region area, edge
preservation, targets), `palette` (stable ids 1..K by lightness, hex, a readable name, region count), `regions` (id,
palette id, visible area, label position, clearance, bbox), `assets` (`geometry` "CAG1": int32 centi-unit polygons;
`regionMap` "CAM1": run-length-coded region id per working pixel), `stats`, and the `validation` report. The original image
is referenced only by `source.fingerprint`; it is never read after the working copy is made, never modified, and never
stored here.

## Pipeline

Stages run in this order and are reported by name through `onStage` (real counts, no invented percentages):

| # | Stage | What it does |
|---|---|---|
| 1 | `normalize` | Validate (size, 8-bit RGBA, EXIF 1-8, limits); fingerprint |
| 2 | `resize` | Box-filtered working copy read through the orientation map (alpha composited on white; full-size upright image never materialised); Lab conversion; edge-preserving smoothing |
| 3 | `quantize` | Median cut → k-means → drop near-duplicates → refill the freed budget with the worst-represented colors that enough pixels need |
| 4 | `segment` | **Default (`watershed`)**: VTracer's watershed clustering on the working copy, with its detail setting searched until the picture yields about the profile's raw region count; 4-connected components. **`slic`**: SLIC superpixels (Lab + position, gradient-nudged grid start) |
| 5 | `adjacency` | (`slic` only) Region adjacency graph with color sums and edge strength on every shared boundary |
| 6 | `merge` | (`slic` only) Agglomerative, cheapest first: Ward-style color cost × picture-edge strength × shared-border fraction × compactness, discounted for the same palette color; deterministic tie-breaks |
| 7 | `cleanup` | Absorb fragments below the minimum area or thinner than ~2 px into the most similar neighbour with the longest shared border |
| 8 | `assign` | One palette color per region (re-centred, near-duplicates merged, ordered by lightness); join same-colored neighbours up to a size and shape cap, so a line on the page means a color change |
| 9 | `boundaries` | Trace region edges on the pixel-corner lattice, cut into chains at junctions, simplify + smooth each chain **once**, shared by both neighbours |
| 10 | `labels` | Interior label points and clearance; painting order for nested regions; ids |
| 11 | `validate` | Contract tests below; errors reject the result |

Not "posterize and trace": boundaries come from superpixels grown along color edges and merged by a cost that resists
cutting through real edges, not from thresholded color bands.

### Validation (rejects or reports; every region has exactly one palette assignment)

Errors: fewer than 2 regions; absurd fragmentation; duplicate or non-contiguous ids; missing, duplicate or unused palette
entries and wrong counts; polygons with < 3 points, non-finite or out-of-page coordinates; outline area far below the
region's pixels; a region split into pieces; unusably tiny fragments; a label that does not hit-test to its own region
using the **canvas's own `RegionIndex`**; < 90% of sampled pixels hit-testing to the region they belong to. Warnings:
region count outside the profile's range; 90-94% hit agreement; labels with almost no room. A failure throws
`ConversionError` with `code`, the `stage`, the full report, and `retryWith` (the next lower complexity).

## Determinism, cancellation, errors

* No randomness anywhere; fixed iteration orders; ties broken by index; region ids are assigned from raster order.
  Same pixels + settings → byte-identical document and assets, whether the work yields to the event loop or not, and
  **identical between Node and Chrome** (checked: `document checksums match`). Not
  tested on other JavaScript engines (Safari/Hermes); a pinned test fails loudly if output ever changes.
* `AbortSignal`: work is cooperative (`pulse()` every ~12 ms hands the thread back and checks); aborting rejects with
  `code: "cancelled"` and the stage it stopped in. In a worker, cancelling is `terminate()`: instant.
* Every error is a `ConversionError(code, stage, message, retryWith?, report?)`.

## Results on the fixtures

The fixtures are **procedural stand-ins** (seeded, in [`fixtures/synthetic.ts`](../../src/conversion/fixtures/synthetic.ts)): portrait,
landscape, animal fur, flowers/foliage, building, flat illustration, smooth shadows, and fine detail, each with blur and
sensor noise. They are not photographs. Separately I ran one real photograph from this Mac (a desktop-wallpaper landscape,
1800×1800; not committed: it is Apple's): Simple 276 regions / 10 colors, Standard 827 / 18, Detailed 1,681 / 25, all valid, 171-356 ms. That image is almost pure gradient, so it is also the hardest case here (see limitations).

Each sheet is **source | numbered page | colored page**, drawn by the app's real renderer (`drawPage`) and session.

| Sheet | Source | Regions | Colors | Mean color error (ΔE) | Same-color neighbours | Hit agreement | Time | Warnings |
|---|---|---|---|---|---|---|---|---|
| [portrait / simple](portrait-simple.jpg) | 360x480 | 217 | 9 | 2.22 | 0.724 | 0.9677 | 156 ms | — |
| [portrait / standard](portrait-standard.jpg) | 360x480 | 483 | 16 | 2.02 | 0.684 | 0.9683 | 260 ms | — |
| [portrait / detailed](portrait-detailed.jpg) | 360x480 | 785 | 17 | 2.16 | 0.649 | 0.975 | 611 ms | few-regions |
| [landscape / simple](landscape-simple.jpg) | 480x360 | 229 | 10 | 4.16 | 0.616 | 0.97 | 77 ms | — |
| [landscape / standard](landscape-standard.jpg) | 480x360 | 699 | 18 | 2.25 | 0.636 | 0.9682 | 196 ms | — |
| [landscape / detailed](landscape-detailed.jpg) | 480x360 | 1367 | 26 | 1.79 | 0.661 | 0.9643 | 374 ms | — |
| [animal / standard](animal-standard.jpg) | 480x360 | 509 | 10 | 2.19 | 0.732 | 0.9713 | 278 ms | — |
| [flowers / simple](flowers-simple.jpg) | 480x360 | 181 | 8 | 2.64 | 0.423 | 0.9771 | 89 ms | — |
| [flowers / standard](flowers-standard.jpg) | 480x360 | 712 | 13 | 2.01 | 0.479 | 0.9754 | 195 ms | — |
| [flowers / detailed](flowers-detailed.jpg) | 480x360 | 1623 | 23 | 1.97 | 0.511 | 0.972 | 342 ms | — |
| [building / standard](building-standard.jpg) | 480x360 | 635 | 16 | 2.38 | 0.269 | 0.9656 | 180 ms | — |
| [illustration / standard](illustration-standard.jpg) | 480x360 | 128 | 14 | 1.18 | 0.25 | 0.9943 | 252 ms | few-regions |
| [shadows / standard](shadows-standard.jpg) | 480x360 | 622 | 18 | 3.67 | 0.694 | 0.9662 | 165 ms | — |
| [detail / standard](detail-standard.jpg) | 480x360 | 193 | 11 | 0.74 | 0.296 | 0.9856 | 276 ms | few-regions |

Spec targets (starting points): Simple 8-12 colors / 100-350 regions; Standard 12-24 / 350-1,200; Detailed 20-32 /
1,000-3,000. On the landscape: Simple 229 / 10, Standard 699 / 18, Detailed 1,367 / 26: inside all three. Smooth subjects
(portrait 785, shadows 906 at Detailed) fall a little under 1,000 and flat or sparse images (the illustration, the fine-detail test) are far under range because they simply have few shapes at the working resolution;
`few-regions` is reported as a warning, not an error.

## Performance (measured: `npm run convert:bench`, 3 runs each, median)

Time / regions for Simple · Standard · Detailed. The working copy is at most 260 / 360 / 480 px on the long side, so
cost barely depends on the source size; peak memory is the extra over the process baseline (sampled every 4 ms).

| Subject | Source | Simple | Standard | Detailed | Peak extra memory |
|---|---|---|---|---|---|
| landscape | 0.3 MP | 108 ms / 220 | 169 ms / 689 | 366 ms / 1384 | +77.3 MB (source 1.2 MB) |
| landscape | 2 MP | 128 ms / 227 | 205 ms / 707 | 390 ms / 1368 | +73.4 MB (source 7.7 MB) |
| landscape | 12 MP | 177 ms / 223 | 256 ms / 703 | 378 ms / 1386 | +64.2 MB (source 48.8 MB) |
| flowers | 0.3 MP | 144 ms / 172 | 234 ms / 710 | 394 ms / 1751 | +74.6 MB (source 1.2 MB) |
| flowers | 2 MP | 156 ms / 178 | 243 ms / 693 | 383 ms / 1646 | +77.2 MB (source 7.7 MB) |
| flowers | 12 MP | 205 ms / 178 | 299 ms / 695 | 453 ms / 1605 | +75.2 MB (source 48.8 MB) |
| building | 0.3 MP | 124 ms / 155 | 231 ms / 668 | 346 ms / 1337 | +82.5 MB (source 1.2 MB) |
| building | 2 MP | 136 ms / 158 | 241 ms / 631 | 380 ms / 1315 | +81.3 MB (source 7.7 MB) |
| building | 12 MP | 181 ms / 156 | 291 ms / 635 | 428 ms / 1346 | +74.3 MB (source 48.8 MB) |

Per stage, flowers 2 MP (ms):

| Stage | Simple | Standard | Detailed |
|---|---|---|---|
| normalize | 2 | 2 | 2 |
| resize | 50 | 63 | 66 |
| quantize | 41 | 47 | 69 |
| segment | 32 | 47 | 68 |
| adjacency | 1 | 2 | 5 |
| merge | 9 | 18 | 44 |
| cleanup | 7 | 15 | 35 |
| assign | 3 | 7 | 9 |
| boundaries | 6 | 9 | 19 |
| labels | 2 | 5 | 9 |
| validate | 8 | 20 | 50 |

No stage dominates, so nothing has been optimised. A 12-megapixel photo never exists as a second full-size copy (tested:
< 40 MB of extra ArrayBuffer memory for a 48 MB source). **Not measured: a phone.** Expect several times slower there.

### Worker or not (measured in Chrome: `npm run convert:jank`)

A `requestAnimationFrame` loop runs while the conversion works; gaps are time between callbacks (60 fps = 16.7 ms).

| Case | Mode | Conversion | Median gap | Max gap | Gaps > 50 ms |
|---|---|---|---|---|---|
| flowers standard | inline (no yield) | 238 ms | 249.3 | 249.3 | 1 |
| flowers standard | inline (yielding) | 200 ms | 17.4 | 53.8 | 1 |
| flowers standard | worker | 248 ms | 16.7 | 17.5 | 0 |
| flowers detailed | inline (yielding) | 294 ms | 18.3 | 76 | 1 |
| flowers detailed | worker | 392 ms | 16.7 | 17.6 | 0 |
| large4000x3000 standard | inline (yielding) | 181 ms | 19.5 | 43.4 | 0 |
| large4000x3000 standard | worker | 248 ms | 16.7 | 17.4 | 0 |

Inline without yielding freezes the page for the whole conversion. Inline with cooperative yielding is mostly smooth but
still drops a frame or three. In a worker the page never misses a beat (the one 22.7 ms gap is copying the 48 MB source
in). **Decision: run it in a Web Worker** ([`worker.ts`](../../src/conversion/worker.ts), [`client.ts`](../../src/conversion/client.ts));
the cooperative inline mode stays as a fallback and is what the unit tests use. Decoding a large photo
([`decode.ts`](../../src/conversion/decode.ts)) still happens on the main thread today; moving it into the worker with
`OffscreenCanvas` is a follow-up. Browser decoding was checked against Node's pixels (identical) and refuses non-images
with `invalid-image`.

## What changed because of looking at the output

Numbers alone passed long before the pages were good. Defects found by inspecting sheets, each now covered by a test:

1. **Eyes vanished** (portrait). Two causes: the palette spent its colors on gradients (median cut ignores a few hundred
   blue/white pixels), and `cleanup` judged fragments from a stale list, swallowing a region that had just been
   reassembled from small pieces. Fixed by residual-error palette refinement and re-checking size before absorbing.
2. **Windows and doors had rounded corners**: corner-cutting smoothing moved long straight edges. Capped the cut distance
   (hit agreement on the building 0.977 → 0.993 at the time) and gave short chains (small features) a lighter touch,
   after validation caught a 34-pixel region losing 40% of its area.
3. **Pages were posterised or confetti**: joining every same-colored neighbour left ~50 regions; joining none left lines
   between same-numbered neighbours. Now joined up to a size and compactness cap.
4. **Streaky "wood-grain" regions** on the real gradient photo: the compactness guard allowed ~12:1 slivers. Tightened it
   (merge penalty 0.8 → 2, join limit 0.22 → 0.4); streaks shortened but did not disappear, because a vertical gradient
   quantized into bands is horizontal strips by nature. This is the main open quality problem (see limitations).

## Limitations (known)

* **Gradients become contour rings or tiles.** A smooth sky, a vignette, skin shading: limited palette → banded or
  tiled regions with wobbly edges. Visible in the portrait background and the real-photo gradient.
* **Boundaries are blocky-smooth, not hand-drawn.** Working resolution ≤ 480 px and lattice tracing leave some
  staircase character; stronger smoothing rounded real corners, so it was backed off.
* **Detail below ~2 working pixels is removed** by design (thin lines, fine hatching, the detail fixture's rings).
* **Dense Detailed pages** (1,000-1,500+ regions) are heavy at fit zoom; fine on the canvas at zoom, untested on phones.
* **Region counts are targets, not guarantees**: they follow the picture's content.
* Same-colored neighbours still occur (25-73% of neighbouring pairs, fixture-dependent) because regions are capped in
  size; reported as `stats.sameColorNeighbourFraction`.
* **Quality is judged from sheets by me**; no one has colored these pages on a phone. Whether they are *pleasant* is open.
* The engine's own `ConversionResult` assets are `Uint8Array`s; the Slice 1A `MemoryStore` JSON-encodes values, so storing
  assets needs the IndexedDB store (or a small adapter). No library or import integration yet (non-goal for this slice).
* Not tested: other JavaScript engines, big-endian, Safari memory limits, HEIC decoding (browser-dependent), CMYK or
  wide-gamut sources (assumed sRGB).

## Reproduce

```bash
npm test                      # 75 tests, including 27 for the engine (and Slice 1A's)
npm run convert:gallery       # sheets into docs/conversion/ (add -- --real photo.png for your own, e.g. into /tmp)
npm run convert:bench         # time + memory
npm run convert:jank          # worker vs inline, Node vs Chrome determinism
```


## Region formers: `watershed` (default) and `slic`

`options.regionFormer` picks how the picture is cut into regions. Everything after that step (cleanup, palette,
boundaries, labels, validation) is shared, so the two are comparable on equal terms and a document says which made it
(`algorithm.name`).

**Why watershed replaced SLIC as the default.** On five real phone photos, SLIC pages looked like cracked paving: the
regions follow a grid, not the subject. VTracer's watershed regions follow contours, so faces, clothing and objects read
as shapes. The decision was a visual one (side-by-side colored and numbered sheets, judged by the product owner); the
numeric metrics did not separate the two. Details and method: [quality-probe.md](quality-probe.md).

**How it is used.** [`watershed.ts`](../../src/conversion/watershed.ts) asks VTracer (a vendored WebAssembly build,
[`src/vendor/vtracer`](../../src/vendor/vtracer/README.md), MIT OR Apache-2.0) to vectorize the working copy as
non-overlapping flat polygons, rasterizes those polygons back onto the pixel grid, and discards the SVG. VTracer's own
"detail" is steep and picture-dependent (a dark photo needs far more of it than a bright one to get the same regions), so
the engine bisects it until the raw region count reaches the profile's `watershedRegions` (260 / 900 / 3000). That gives a
plain and a busy photo about the same page density. Cleanup and joining same-colored neighbours then remove a third to
a half, leaving roughly 100-200 / 450-700 / 1400-2000 regions at Simple / Standard / Detailed on the test photos.

| Property | Result |
|---|---|
| Deterministic | VTracer's WASM output is byte-identical to its native build and between runs; the engine's document is identical in Node and in Chrome's worker (`npm run convert:jank`) |
| Speed (Chrome, M-series Mac) | ~0.5 s Standard, ~1 s Detailed. Synchronous: it **must** run in the worker (`convertInWorker`); on the main thread it blocks a frame for hundreds of ms. In the worker: 0 frames over 50 ms |
| Size | ~700 KB of WASM, loaded by the worker on first use |
| `preserveEdges` | Affects `slic` only |
| Fine slivers | A very fine page can leave a thin diagonal region that outline smoothing collapses; validation catches it, and the engine retries once with a stricter thin-region cut (rare; seen once at an extreme setting) |

Not yet measured: iPhone Safari speed and memory for the WASM path; an offline first run (the service worker caches the
worker script and WASM only after they are first fetched, so the "Create from photo" screen must warm them up).


## A number is one unbroken area of color, and the palette follows the photo (watershed-vtracer 2.1.0)

Two rules from looking at real pages on a phone:

1. **No two neighbouring regions share a number.** Same-numbered neighbours are joined (no size cap) unless the joined
   shape would be a thin snaking strip (4πA/P² < 0.15), which the page format cannot represent safely; those pairs instead
   give the smaller region the nearest palette color none of its neighbours has. Where no such color exists they are joined
   anyway. Validation rejects any page that still has two same-numbered neighbours (`same-number-neighbours`). The original
   `slic` engine keeps its capped joining and is unchanged.
2. **The palette is chosen from the original's variety of colors, not its biggest areas.** Each sample is weighted by how rare
   its color is (`TUNING.paletteBalance` 0.8: 0 = by pixel count, 1 = every distinct color equal) before median cut and
   k-means, so a brick wall no longer takes most of the palette and a small dog, a red harness or a stage light keeps a color of
   its own. Watershed pages also use more colors (12 / 24 / 32).

Consequence: far fewer, larger regions than before. On the eight test photos: Simple 47-113, Standard 257-462, Detailed
477-1118 (the original 5: Standard 387-660 before). A busy photo at Standard is about 250-460 regions.

Measured, not assumed: pixel-level color error against the original (mean ΔE 5-11, chroma retained 93-99%) barely moves with
palette weighting, because the error is dominated by texture inside regions; the gain is in *which* colors exist (the dog's
harness, the stage lights), judged on side-by-side sheets.

Also fixed: `scripts/lib/decode-photo.swift` now redraws into plain 8-bit sRGB so wide-gamut (Display P3), 16-bit and
screenshot PNGs decode the way a browser shows them.
