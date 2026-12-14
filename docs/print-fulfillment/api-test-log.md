# Real API test log

Raw results: [api-test-log.json](api-test-log.json) (every product, quote, order step and HTTP call with status and latency).
Reproduce: [onboarding.md](onboarding.md#run-the-sandbox-check).

## Prodigi sandbox: 2026-12-14

`https://api.sandbox.prodigi.com/v4.0`, through **our adapter** (`shared/print/prodigi.ts`) by `scripts/prodigi-sandbox.mts`,
not hand-written requests. The sandbox never prints, ships or charges. Nothing sent contains customer data: the recipient
is fictional ("Sandbox Test", 1 Test Street, Austin TX) and the asset is Prodigi's own published sample image.

| Check | Result |
| --- | --- |
| Product details, every catalog SKU (14) | **14/14** parsed; our attributes accepted; every print area is one face of its product; print areas ≈ 300 ppi at the stated size |
| Quotes, each SKU × each of our 8 countries it ships to | **98/98** parsed and priced; all clear the margin floor (gross margin 8%–68%); 14 skipped because Prodigi does not ship metal outside the US (the server refuses those too) |
| Create order (`fineart-11x14` to the US, Standard) | `Created` → `ord_1221529` |
| Create again with the same idempotency key | `AlreadyExists`, same `ord_1221529`: **no duplicate** |
| Find by our reference (`merchantReferences=`) | Found `ord_1221529`; an unknown reference returns none |
| Get order | Stage `received` (Prodigi `InProgress`), assets not yet downloaded |
| Cancel | `Cancelled`; get afterwards: `cancelled` |
| Cancel again | `ActionNotAvailable` → not cancellable |
| Get an order that doesn't exist | 404 → `NOT_FOUND` |
| HTTP | 122 calls: 121 × 200, 1 × 404 (the deliberate unknown order). Median 0.9 s, slowest 2.4 s |

Two earlier runs the same day created and cancelled `ord_1221491` and `ord_1221502` with the same results. All three
sandbox orders are cancelled.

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
