# Print fulfillment: ordering prints and gifts from Color Anything

A person turns **their finished coloring** or **the original photo it was made from** into a physical product. That can
be wall art (fine art print, poster, canvas, framed, metal or acrylic) or a gift: an 11oz mug (picture on both sides), a
cushion (both sides), a set of coasters, a tea towel, an iPhone case (iPhone 14 to 17 Pro Max) or a mouse mat. They pay Color Anything once; a print-on-demand vendor makes and ships it. Color Anything
holds no stock and ships nothing. The customer needs no vendor account, never sees a vendor name, and their picture is
never published.

**Status, plainly** (2026-12-14):

| Layer | State |
| --- | --- |
| Design | Done: [architecture.md](architecture.md) |
| Implementation | Done for Prodigi (server, adapter, iOS screens, web return page): 34 products in 12 categories and 3 groups (Wall art, Home, Phone & desk). Not offered yet, each with the evidence why: puzzles, notebooks (several print areas), tote bags and laptop sleeves (print zone size not stated), blankets (no US), greeting cards and postcards (spreads). Fine Art America: **blocked** (no API, terms), adapter refuses every operation |
| Automated tests | All pass (`npm test`), 48 of them for printing, on a real FeltDB through `ctx.fetch` against local stand-ins of Prodigi, Stripe and S3 storage |
| Real vendor API | **Prodigi sandbox verified**: 34/34 products, 250/250 quotes, orders for a print, a mug, a cushion and a phone case: create / idempotent repeat / lookup / cancel: [api-test-log.md](api-test-log.md) |
| Real payment API | **Not tested.** A Stripe test key was not provided; Stripe is tested only against a local stand-in built from Stripe's docs |
| End to end | [Screenshots](screenshots/) of all 15 steps: the real iOS screens (rendered with react-native-web) and the real order service, with stand-ins for Prodigi, Stripe and storage ([overview](screenshots/flow-overview.png)) |
| Device | Native screens typecheck against the generated Expo project; **not run on an iPhone or the iOS Simulator** |
| Physical samples | **None ordered** (needs your authorization; costs in [readiness.md](readiness.md#physical-samples)) |
| Production | **Not ready**: exact blockers in [readiness.md](readiness.md#blockers) |

## Documents

- [architecture.md](architecture.md): repository assessment, integration architecture, order state machine, data ownership.
- [vendor-research.md](vendor-research.md): what each vendor actually offers, with sources, and the capability matrix.
- [comparison.md](comparison.md): vendor comparison and recommendation.
- [payments-privacy.md](payments-privacy.md): pricing and margin, payment integrity, Apple's rules, privacy and retention.
- [api-test-log.md](api-test-log.md) (+ [api-test-log.json](api-test-log.json)): the real Prodigi sandbox run.
- [onboarding.md](onboarding.md): accounts, keys and settings to turn it on.
- [readiness.md](readiness.md): production readiness, blockers, physical sample costs.

## Code

| Where | What |
| --- | --- |
| `shared/print/provider.ts` | The fulfillment contract: `PrintProvider`, capabilities with evidence, error classes |
| `shared/print/prodigi.ts` | Prodigi v4 adapter |
| `shared/print/faa.ts` | Fine Art America adapter: refuses, with the reason and sources |
| `shared/print/catalog.ts` | What we sell (our ids → vendor SKUs), retail prices, countries |
| `shared/print/quality.ts` | Print-resolution check, crop, orientation; never enlarges a photo |
| `shared/print/pricing.ts`, `money.ts` | Retail − vendor cost − fees = gross margin, in integer cents |
| `shared/print/orders.ts` | Order state machine, customer wording, vendor and shipping choice |
| `shared/print/stripe.ts` | Stripe Checkout client (hosted page, idempotency keys) |
| `shared/print/imageInfo.ts` | JPEG/PNG header reader (size, EXIF orientation), shared by phone and server |
| `feltkit/prints.ts` | The order service: FeltKit collections and functions |
| `feltkit/print/` | Server-only: config, S3 presigning, artwork renderer, photo preparation |
| `native/Order.tsx`, `native/printOrders.ts` | iOS ordering, the Orders tab (each order's live status and tracking) and the order screen |
| `src/app/PrintReturn.tsx` | Web page Stripe returns to (hands back to the app) |
| `scripts/prodigi-sandbox.mts` | The real-sandbox check |
| `scripts/print-flow/` | End-to-end screenshot run (browser host for the native screens, stand-ins, Playwright) |
| `tests/print/` | Unit, vendor-contract and full order-flow tests; `standins.ts` are the local stand-ins (not the vendors) |
