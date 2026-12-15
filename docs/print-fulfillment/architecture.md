# Architecture

## 1. Assessment of the repository before this work

What existed, inspected rather than assumed:

- **Coloring on your own is local-only.** Web: IndexedDB. iOS (React Native via FeltKit's Expo build): files in the app's
  documents folder: `pictures/<id>.json` (the conversion: a vector `ColoringPage` of polygons plus a palette),
  `pictures/<id>.original` (the person's photo, byte for byte), `progress-<id>.json` (which shapes are colored).
- **A server already existed**: a FeltKit app (`feltkit/`) deployed at https://color-by-number.fly.dev with FeltDB, used for
  accounts and "play with a friend". It had no payments, no files, no outbound integrations.
- **Colored artwork is vector, not pixels.** The conversion's working image is ≤1600 px (`document.source` is that working
  image, not the photo). A print-sized raster has to be drawn from the polygons; scaling a screenshot up would be a silent
  upscale.
- **FeltKit facts that shaped the design** (from its source and docs): `app.action` can call out with `ctx.fetch` (egress
  policy applies); `app.mutation` is version-checked (compare-and-swap); functions can be `visibility: "internal"`; request
  bodies are capped at **2 MiB**; there are **no custom HTTP routes**, so an unsigned vendor callback or a Stripe webhook has
  nowhere to land; jobs and schedules exist as services but FeltKit lists schedules as an untested surface.

Decision: **reuse the existing FeltKit server**; add no new service, database or sidecar. A server is unavoidable for this
feature (vendor and payment secrets must never be in the app, and someone must hold the order while the vendor works), and
one already exists. Offline coloring is untouched: nothing in this feature runs until the person opens "Order a print".

## 2. Integration architecture

```
 iPhone app (native/Order.tsx)              FeltKit server (feltkit/prints.ts)                 Vendors
 ─────────────────────────────              ───────────────────────────────────                ───────
 catalog ───────────────────────────────▶   static catalog (shared/print/catalog.ts)
 offer(variant, country, size) ─────────▶   product details + quote ─────────────────────────▶ Prodigi
                                            quality check, price, choose vendor+shipping       (FAA: refuses)
 "Continue to payment"
   start(clientKey,…) ──────────────────▶   create draft order; presigned PUT URL (15 min)
   PUT source ──────────────────────────────────────────────────────────▶ private bucket (S3 API)
   checkout(orderId, token) ────────────▶   read source; render artwork / prepare photo at print size
                                            PUT print file; md5; fresh quote; margin check
                                            delete source; create Stripe Checkout ─────────────▶ Stripe
   open Stripe page (Safari) ◀──────────── checkout URL
 Stripe returns to color-by-number.fly.dev/#/print/<id>/paid  →  "Back to the app" (coloranything://order/<id>)
 refresh(orderId, token) ───────────────▶   advance(): Stripe session paid? → submit to vendor (idempotent)
                                            poll vendor: production, shipped, tracking ─────────▶ Prodigi
                                            print file deleted once the vendor has downloaded it
```

### The contract

`shared/print/provider.ts` defines `PrintProvider` (productDetails, quote, submitOrder, getOrder, findOrder, cancelOrder),
a capability record per operation (`usable`, `evidence`, `note`, `source`), and one error type with codes the order
service acts on:

| Code | Meaning | What the service does |
| --- | --- | --- |
| `OUTCOME_UNKNOWN` | A consequential request (create order) may or may not have happened (timeout, connection lost after sending, 5xx/408/429) | Never resubmits blindly: looks the order up by our reference first |
| `UNAVAILABLE` | Nothing was sent or it is safe to retry (connection refused, DNS, egress) | Retry later |
| `REJECTED` | The vendor refused the content (validation, unsupported country) | Fail the order and refund |
| `AUTH`, `CONFIGURATION` | Our setup is wrong | Order needs attention; nothing retried |
| `NOT_FOUND`, `NOT_SUPPORTED` | As named | FAA uses `NOT_SUPPORTED` for everything |

Adapters are independent: `prodigi.ts` and `faa.ts` share only the contract. Adding a vendor is one adapter and catalog
entries; `chooseOffer` already compares vendors (quality first, then production time within 2 days of the fastest, then
customer price, then margin), so the cheapest vendor does not win by default.

### Order state machine (`shared/print/orders.ts`)

```
draft ─▶ awaiting_payment ─▶ paid ─▶ submitting ─▶ submitted ─▶ in_production ─▶ shipped ─▶ complete
  │            │               │          │            │              │
  ▼            ▼               │          ▼            ▼              ▼
abandoned    expired           │    submit_unknown ─▶ (lookup) ─▶ submitted
                               ▼          │
                           cancelled ◀────┴── fulfillment_failed ─▶ refunded
                                                needs_attention (any money mismatch or refund failure)
```

Every transition is a compare-and-swap mutation (`move`) plus an append-only `printEvents` row. `submitting` is claimed by
one caller only; a crash or a lost answer leaves it `submitting`/`submit_unknown`, and the next `advance` **looks the order
up at the vendor by our reference before anything else** (`findOrder`), resubmitting only with the same idempotency key.
Tested: three concurrent refreshes make one vendor order; a create whose answer is lost is settled by lookup with exactly
one create call; a vendor 500 followed by a retry makes one order.

### What progresses an order

Only calls: the app's `refresh` (every order in the **Orders tab** is refreshed when the tab opens and when the app returns to the front; the order screen likewise) and the operator's `reconcile`. Tracking exists only once the vendor ships, days after payment, so until then each order says when to expect it (`whatsNext`).
There is no webhook and no timer yet. **If a person pays and never opens the app again, the order waits.** That is a
production blocker with a stated fix ([readiness.md](readiness.md#blockers)).

## 3. Artwork preparation

Two sources, kept distinct from the first screen to the vendor's file:

- **Finished artwork** (`kind: "artwork"`): the phone uploads the conversion it colors from (polygons, palette, which shapes
  are filled, black-and-white setting), never pixels. The server refuses an unfinished picture, then draws it at the
  vendor's print-area pixel size (`feltkit/print/render.ts`: banded scanline fill, streaming PNG, no outlines, no numbers;
  uncovered areas white). Vector art at print resolution is not an upscale: it is drawn at that size.
- **Original photo** (`kind: "photo"`): the original file as the camera wrote it. `feltkit/print/photo.ts` reads its real
  size and EXIF orientation; an upright JPEG already in the print's shape goes to the vendor **byte for byte**; otherwise it
  is rotated and center-cropped to the print's shape and re-encoded (JPEG q95 with its ICC profile carried over, or PNG with
  transparency flattened onto white). **It is never enlarged**: the vendor scales it to the print area.

Quality (`shared/print/quality.ts`), from the pixels that would actually be printed after the crop:

| Effective resolution | Level | What happens |
| --- | --- | --- |
| ≥ 250 ppi | great | |
| ≥ 150 ppi | good | |
| ≥ 100 ppi | low | Ordering needs an explicit "I understand it may look soft" |
| < 100 ppi | too low | Not orderable at that size |

The quality is checked twice: in the offer (from the size the phone read from the photo's header) and at checkout (from
the uploaded file itself, which is authoritative).

## 4. Data ownership

| Data | Authoritative home | Lifetime |
| --- | --- | --- |
| Pictures, photos, progress | The person's phone | Theirs |
| Which orders this phone placed (order id, access token, label) | `print-orders.json` on the phone | Theirs |
| Order state, prices, vendor ids, event trail | `printOrders`, `printEvents` (FeltDB) | Kept (financial record); **no name, address, e-mail or card** |
| Name, shipping address, e-mail, card | Stripe (Checkout collects them) | Stripe's; read once at submission time and passed to the vendor |
| Uploaded source | Private bucket `orders/<id>/source` | Deleted once the print file is made (or when the order is abandoned/expires) |
| Print file | Private bucket `orders/<id>/print.<ext>` | Deleted once the vendor reports the asset downloaded; also on cancel/expire |
| Vendor's copy | The vendor | The vendor's retention policy ([payments-privacy.md](payments-privacy.md)) |

Order access without accounts: the server issues a token, `HMAC-SHA256(PRINT_ORDER_SECRET, "print-order:" + orderId)`,
compared in constant time. Nothing about it is stored; without the secret the order functions refuse to run.

## 5. Shared physical-commerce capability (2026-12-15)

The provider-independent parts of this feature now live in **`@feltdb/commerce`** (feltkit/packages/commerce), and
the Prodigi adapter in **`@appport/prodigi`** (appport-services/providers/prodigi), so RoutePrint and any later
application reuse them instead of copying. The platform decision, audit and the FeltKit gap found are in FeltKit's
docs/PHYSICAL-COMMERCE.md.

| Here | Now |
| --- | --- |
| `shared/print/money.ts`, `quality.ts`, `pricing.ts`, `orders.ts`, `provider.ts` | re-exports of `@feltdb/commerce` (identical code; `ProviderId` stays narrowed here) |
| `feltkit/print/storage.ts` | re-export of `@feltdb/commerce/storage` |
| Prodigi calls | default: `appportFulfillment` + `localInvoker` (`feltkit/print/config.ts`, `sharedProdigi`); `PRINT_PRODIGI_PATH=direct` keeps the original adapter `shared/print/prodigi.ts` until the shared path has run in production |
| Catalog, retail prices, renderer, UX, order records | unchanged: this application's |

Why `localInvoker` and not FeltKit's provider host: FeltKit runs a provider capability as its caller and publishes
it, so customers would need `prodigi.*` and could then order without paying. `localInvoker` hosts the package
privately in this server; the key stays a server secret as before. When FeltKit can invoke with the application's
authority, `sharedProdigi` swaps its invoker for `ctx.integrations.invoke` and nothing else changes.

Found while migrating: a host-side idempotency store would refuse the resend this service makes after it has confirmed
at Prodigi that a lost submission does not exist (orders test "the vendor is down when payment lands"); the embedded
host therefore keeps none, and the order record plus Prodigi's idempotencyKey own retries, as before.

Packages are vendored as tarballs in `vendor/` (`file:` dependencies) until they are published to npm.

### 5.1 The order lifecycle is shared too (2026-12-15)

`feltkit/prints.ts` no longer implements checkout or the order lifecycle. It calls `defineOrderService` from
`@feltdb/commerce/feltkit`, the service every Boundry application uses (RoutePrint included), and supplies only what
is Color Anything's: the catalog and retail prices, the photo and finished-picture renderers (`kinds`), and its
wording. Collections keep their names (`printOrders`, `printEvents`), so existing orders and links still work; new
orders also record `applicationId`, `tenantId` and `customerId`. The Stripe client is `@feltdb/commerce/stripe`
(`shared/print/stripe.ts` re-exports it); the payment description stays `Color Anything print <id>`.

Verified: the 14 existing order tests pass unchanged on the shared and the legacy (`PRINT_PRODIGI_PATH=direct`)
Prodigi paths, plus a new test for the ownership fields; full suite 230/230; typecheck and native typecheck clean.
