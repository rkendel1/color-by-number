# Real API test log

Raw results: [api-test-log.json](api-test-log.json) (every product, quote, order step and HTTP call with status and latency).
Reproduce: [onboarding.md](onboarding.md#run-the-sandbox-check).

## Prodigi sandbox through the shared path: 2026-12-15

The same check, through the path the server now uses by default: `@appport/prodigi` (the shared provider package,
appport-services/providers/prodigi) hosted privately by `localInvoker`, behind `@feltdb/commerce`'s
`appportFulfillment` (`scripts/prodigi-sandbox.mts --order --shared`). Raw results:
[api-test-log-shared.json](api-test-log-shared.json).

| Check | Result |
| --- | --- |
| Product details, every catalog SKU | **34/34** (metal 12×12 and 16×20: US only, as before) |
| Quotes, each routed SKU × country | **264/264** parsed and priced |
| Orders `fineart-11x14`, `mug-11oz`, `cushion-14-linen`, `case-ip16` | `ord_1221715`, `ord_1221717`, `ord_1221718`, `ord_1221719`: created → same key `AlreadyExists` → found by reference → get `received` → `Cancelled` → cancel again not cancellable; unknown order `NOT_FOUND` |
| HTTP | 331 calls, 327 × 200 (4 × 404 deliberate); median 0.75 s, slowest 6.4 s |

The provider package's own sandbox test (through an AppPort host, `npm run test:sandbox`) created `ord_1221661`, and a
second host sending the same key got `alreadyexists` from Prodigi itself. All of these orders were cancelled.

## Prodigi sandbox: 2026-12-14

`https://api.sandbox.prodigi.com/v4.0`, through **our adapter** (`shared/print/prodigi.ts`) by `scripts/prodigi-sandbox.mts`,
not hand-written requests. The sandbox never prints, ships or charges. Nothing sent contains customer data: the recipient
is fictional ("Sandbox Test", 1 Test Street, Austin TX) and the asset is Prodigi's own published sample image.

| Check | Result |
| --- | --- |
| Product details, every catalog SKU (34: prints, canvas, framed, metal, acrylic, mug, cushions, coasters, tea towel, 10 iPhone cases, 2 mouse mats) | **34/34** parsed; our attributes accepted; every print area has the shape its layout needs (one face; or, for the mug and double-sided cushions, two faces side by side); ≈ 300 ppi at the stated size for prints, cases, mug, coasters; ≈ 150–165 ppi for cushions and the tea towel |
| Quotes, each SKU × each of our 8 countries it is routed to and ships to | **250/250** parsed and priced; all clear the margin floor (gross margin 8%–68%; lowest: metal 12×12 to the US); 14 skipped because Prodigi does not ship metal outside the US (the server refuses those too) |
| Orders: `fineart-11x14`, `mug-11oz`, `cushion-14-linen`, `case-ip16`, each to the US, Standard | `Created` → `ord_1221608`, `ord_1221609`, `ord_1221610`, `ord_1221611`: the vendor accepts every new kind of product with our SKU and attributes |
| Create again with the same idempotency key (each order) | `AlreadyExists`, same order id: **no duplicate** |
| Find by our reference (`merchantReferences=`) | Found each; an unknown reference returns none |
| Get order | Stage `received` (Prodigi `InProgress`), assets not yet downloaded |
| Cancel | `Cancelled`; get afterwards: `cancelled` |
| Cancel again | `ActionNotAvailable` → not cancellable |
| Get an order that doesn't exist | 404 → `NOT_FOUND` |
| HTTP | 331 calls: 327 × 200, 4 × 404 (the deliberate unknown order, once per lifecycle). Median 0.7 s, slowest 4.0 s |

Earlier runs the same day created and cancelled `ord_1221491`, `ord_1221502` and `ord_1221529` (fine art print) with the
same results. Every sandbox order is cancelled.

**Not verified by the sandbox:** how the printed mug and cushion look. The sandbox accepts the order and the file; that
both halves of the wrap or spread end up on the two sides as intended is the reason for the layout (the same picture on
each half, so nothing depends on which half is the front), but only a physical sample confirms it (readiness.md).

### What the real sandbox found that the documentation and our stand-in did not

Each was a defect that would have reached customers; each is fixed and has a regression test.

1. **Per-lab duplicate variants** (`GLOBAL-BLP-*`): the same attributes appear once per lab, each with its own `shipsTo`.
   The adapter took the first, so US poster orders would have been refused. Now merged (`tests/print/vendors.test.ts`).
2. **Required choices** (`GLOBAL-MET-*`): quoting without `finish` → `MissingRequiredAttributes`. Catalog now sends
   `finish: high gloss`; matching treats an unchosen multi-valued attribute as no match.
3. **Shipping method ≠ origin**: "Standard" to the US was made in the Netherlands for paper prints (cheaper, but
   international), "Budget" in the US; to Germany, "Budget" came from Great Britain (customs). Shipping is now chosen by
   fulfilment country first (`chooseShipping`, tested with these real quotes).
4. **Greeting card spread** (`GLOBAL-GRE-GLOS-7X5-BLA`): the print area is 6118×2161 px, the card's whole outside, on a
   7×5 in card. Our crop would have printed a thin strip across front and back. Cards are held back; the server refuses any
   print area that is not one face of its product (`isPlainFace`, tested with these real numbers).
5. **Metric frames**: `GLOBAL-CFP-12X16` is 30×40 cm, `-18X24` is 45×60 cm. Labels corrected.
6. **Metal ships to the US only** (every variant). Labelled "US only"; other countries are refused before quoting.
7. **Wraps and spreads are the norm beyond prints.** The 11oz mug's print area is its whole wrap (2670×1110 px for
   22.9×9.5 cm); a double-sided cushion's is front and back side by side (4650×2325 px for a 14×14 in cushion: the stated
   size is one face). The layout check (`areaInches`) accepts exactly these two shapes for "both sides" and refuses
   anything else, tested with these numbers.
8. **One SKU, one lab.** `GLOBAL-MOUSEMAT` is made in the UK only ($29.87 to a US address), `H-MOUSEMAT` in the US only.
   The catalog routes each to the countries it serves (`sourcesFor`), so the SKU priced is the SKU ordered. The faux suede
   cushion is UK-only too ($50 to the US) and was dropped.
9. **Not offered, with the reason recorded in `catalog.ts` and checked by the script (`investigated` in the JSON):**
   puzzles and notebooks need several print areas (puzzle + tin lid; covers, spine, pages); tote bags and laptop sleeves
   have a print zone that is not the product's shape and whose size is not stated; fleece blankets don't ship to the US;
   latte and travel mugs have a wrap geometry the product size doesn't explain; postcards and greeting cards are spreads.

Also observed: US quotes carry `destinationCountryCode.UsSalesTaxWarning` ("Quote does not include sales tax, which may
apply"); see [readiness.md](readiness.md#decisions-for-you).

### Not verifiable in a sandbox

- Asset download: the sandbox order stayed at `downloadAssets: NotStarted` until cancelled, so Prodigi fetching our
  presigned URL is **not observed**. The local stand-in does download it and checks its MD5.
- Production, shipping, tracking, delivery time, print color, packaging (white label), live prices.

## Stripe: not run

A Stripe test-mode key was requested and declined, so nothing was sent to Stripe. The Stripe client is tested only
against `tests/print/standins.ts`, built from Stripe's documentation: Checkout parameters, idempotency-key replay with a
parameter check, session read-back, expiry, refund. Unverified against Stripe itself: that it accepts our exact
parameters (including the `#/print/...` success URL and `automatic_tax`), and the shape of
`collected_information.shipping_details` in a real session.

## Fine Art America: nothing to run

No API exists to call ([vendor-research.md](vendor-research.md#fine-art-america)). `https://fineartamerica.com/api/`
answered 403 when probed during research.
