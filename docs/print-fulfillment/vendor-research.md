# Vendor research and capability matrix

Researched 2026-12-14 from each vendor's own documentation and terms; Prodigi then exercised through its real sandbox
([api-test-log.md](api-test-log.md)). No endpoint in this repository is inferred from another vendor or invented.

Evidence levels used everywhere (the code carries the same values: `shared/print/prodigi.ts`, `shared/print/faa.ts`):

| Level | Means |
| --- | --- |
| **VERIFIED** | Observed in a real call to the vendor's sandbox through our adapter |
| **IMPLEMENTED** | Documented by the vendor and implemented here; tested only against our local stand-in of the documented API |
| **BLOCKED** | Would need an agreement or permission we do not have |
| **UNAVAILABLE** | The vendor does not offer it |
| **UNVERIFIED** | The vendor's own statement (policy, packaging) that no API call can confirm, or not established either way |

## Prodigi

- **API**: Print API v4, https://www.prodigi.com/print-api/docs/v4/ (Prodigi's documentation now defaults to v5; v4 is
  current and documented). Sandbox `https://api.sandbox.prodigi.com` (orders never printed or charged), live
  `https://api.prodigi.com`; header `X-API-Key`. Self-serve sign-up, no fee; live orders are charged to the card on the
  Prodigi account.
- **Used here**: `GET /v4.0/products/{sku}`, `POST /v4.0/quotes`, `POST /v4.0/orders` (with `idempotencyKey` and
  `merchantReference` = our order id), `GET /v4.0/orders/{id}`, `GET /v4.0/orders?merchantReferences=`,
  `POST /v4.0/orders/{id}/actions/cancel`.
- **Assets** are a public URL Prodigi downloads. We give it a 7-day presigned URL to a private bucket object, with its MD5.
- **Callbacks** exist (CloudEvents) but are unsigned, and FeltKit has no route to receive them: we poll instead.
- **Found only by the real sandbox** (the documentation did not make these clear, and our stand-in did not model them):
  1. A product lists the same attributes **once per lab**, each with its own `shipsTo`. Reading the first match made the
     budget poster look unavailable in the US, and the server would have refused US poster orders. Fixed: merged.
  2. An attribute with several values must be chosen (`MissingRequiredAttributes` for metal prints without `finish`);
     single-valued ones may be omitted. Fixed in the catalog and in matching.
  3. **The shipping method does not say where a parcel comes from.** To the US, "Standard" fine art and posters are made in
     the Netherlands while "Budget" is made in the US; to Germany, "Budget" is made in Great Britain (outside the EU customs
     union). Fixed: we choose by fulfilment country first ([comparison.md](comparison.md)).
  4. Metal prints ship to the US only; the 12×16 and 18×24 frames are metric (30×40 cm, 45×60 cm). Catalog corrected.
  5. The 7×5 greeting card's print area is 6118×2161 px: the card's unfolded outside (back and front side by side), not
     its front. Cropping a picture to it would spread it across the back. The API does not say which half is the front,
     so cards are held back, and the server now refuses any product whose print area is not one face of it.
- **Retention**: Prodigi's privacy policy says images are deleted 45 days after dispatch; other Prodigi pages say 30 days or
  about two weeks. These conflict, and we cannot verify any of them. We state only that Prodigi keeps the file for its own
  retention period.

## Fine Art America

- **No public API.** `https://fineartamerica.com/api/` answers 403. FAA's integrations are its own Shopify and BigCommerce
  apps (orders flow from those stores, not from a public API) and a wholesale program (designerprints.com).
- **Terms of Use** (https://fineartamerica.com/termsofuse.html): automated access needs FAA's written consent, and content
  uploaded to FAA may be made available across all FAA-owned sites and used for any purpose, including marketing. Neither
  fits "your private photo, never published".
- **Conclusion: BLOCKED.** `faaProvider()` implements the contract and refuses every operation with that reason, so the
  order service and the comparison treat FAA as present but unusable. Nothing about FAA's API is invented. Unblocking needs
  a partnership: a documented ordering API, written consent, and contract terms that keep uploads private.

## Capability matrix

| Capability | Prodigi | Fine Art America |
| --- | --- | --- |
| catalog | **UNAVAILABLE**: v4 has no catalog listing endpoint; products are chosen by SKU (our catalog.ts) and checked with product details. | **BLOCKED**: No documented API. Needs a partnership with FAA, and written consent under its Terms of Use. The website lists 15 print sizes and 7 papers; there is no machine-readable catalog. |
| productDetails | **VERIFIED**: GET /v4.0/products/{sku}: all 34 catalog SKUs read (and 11 products not sold, with the reason); variants repeat per lab with their own shipsTo, which are merged. Prodigi sandbox, 2026-12-14 (docs/print-fulfillment/api-test-log.md). | **BLOCKED**: No documented API. Needs a partnership with FAA, and written consent under its Terms of Use. |
| artworkUpload | **IMPLEMENTED**: Assets are a public URL Prodigi downloads (GET, up to 10 attempts). We host a short-lived presigned URL. A sandbox order accepted the URL; the download itself was not observed (assets stayed NotStarted until cancel). | **BLOCKED**: No documented API. Needs a partnership with FAA, and written consent under its Terms of Use. The website uploads through a browser form only. |
| privateArtwork | **UNVERIFIED**: Prodigi states images are processed only to fulfil orders and not shared for marketing; its privacy policy says deleted 45 days after dispatch, other Prodigi pages say 30 days or ~2 weeks. Not independently confirmable. | **UNVERIFIED**: Terms of Use: uploaded content may be made available on all FAA-owned sites and used for any purpose including marketing. No private-upload clause found. |
| singleOrders | **VERIFIED**: Single orders, one copy, no minimum: a one-copy sandbox order was accepted. Prodigi sandbox, 2026-12-14 (docs/print-fulfillment/api-test-log.md). | **UNVERIFIED**: Consumers can order one custom print on the website; not available to an app. |
| preview | **UNAVAILABLE**: No mockup/preview endpoint in v4. The app previews from our own render; Prodigi returns an asset thumbnailUrl only after the order exists. | **BLOCKED**: No documented API. Needs a partnership with FAA, and written consent under its Terms of Use. |
| quote | **VERIFIED**: POST /v4.0/quotes: 98 quotes (14 SKUs to each of our countries they ship to) parsed; costs per method with the fulfilment country. Sandbox prices may differ from live. Prodigi sandbox, 2026-12-14 (docs/print-fulfillment/api-test-log.md). | **BLOCKED**: No documented API. Needs a partnership with FAA, and written consent under its Terms of Use. Website prices start at $10; no pricing endpoint. |
| shippingEstimate | **IMPLEMENTED**: Shipping cost per method from the quote (VERIFIED in the sandbox). No transit-time estimate in the quote; production times only from Prodigi's FAQ. | **BLOCKED**: No documented API. Needs a partnership with FAA, and written consent under its Terms of Use. Website: ships in 3–4 business days. |
| tax | **IMPLEMENTED**: Quote totalTax is tax Prodigi charges the merchant (e.g. UK VAT); US quotes carry UsSalesTaxWarning (sales tax not included). Customer-facing sales tax is ours to collect (Stripe Tax or a decision). | **BLOCKED**: No documented API. Needs a partnership with FAA, and written consent under its Terms of Use. |
| submitOrder | **VERIFIED**: POST /v4.0/orders: created a print, a mug, a double-sided cushion and a phone case (ord_1221608 to ord_1221611; earlier ord_1221491, ord_1221502, ord_1221529; all cancelled). Prodigi sandbox, 2026-12-14 (docs/print-fulfillment/api-test-log.md). | **BLOCKED**: No documented API. Needs a partnership with FAA, and written consent under its Terms of Use. Shopify app orders are sent by Shopify, not by a public API. |
| idempotentSubmit | **VERIFIED**: A repeat create with the same idempotencyKey answered AlreadyExists with the same order. Prodigi sandbox, 2026-12-14 (docs/print-fulfillment/api-test-log.md). | **BLOCKED**: No documented API. Needs a partnership with FAA, and written consent under its Terms of Use. |
| orderStatus | **VERIFIED**: GET /v4.0/orders/{id} and GET /v4.0/orders?merchantReferences= (found ours; an unknown reference returns none). Prodigi sandbox, 2026-12-14 (docs/print-fulfillment/api-test-log.md). | **BLOCKED**: No documented API. Needs a partnership with FAA, and written consent under its Terms of Use. |
| tracking | **IMPLEMENTED**: shipments[].tracking { number, url }, carrier, dispatchDate. The sandbox never ships, so not observed. | **BLOCKED**: No documented API. Needs a partnership with FAA, and written consent under its Terms of Use. Shipments are reported back only to Shopify by its app. |
| cancel | **VERIFIED**: POST /v4.0/orders/{id}/actions/cancel: Cancelled, then a second cancel ActionNotAvailable. Prodigi sandbox, 2026-12-14 (docs/print-fulfillment/api-test-log.md). | **BLOCKED**: No documented API. Needs a partnership with FAA, and written consent under its Terms of Use. Website: 30-day money-back guarantee. |
| statusCallbacks | **IMPLEMENTED**: CloudEvents POSTs exist but are unsigned and FeltKit serves no custom route, so we poll GET order instead. | **BLOCKED**: No documented API. Needs a partnership with FAA, and written consent under its Terms of Use. |
| whiteLabel | **UNVERIFIED**: Prodigi states packaging carries no Prodigi branding and delivery notes never show cost prices. Needs a physical sample to confirm. | **UNVERIFIED**: The Shopify app drop-ships to buyers; packaging branding not documented. |
