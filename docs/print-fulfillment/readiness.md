# Production readiness

**Verdict: not ready for real customers.** The ordering system is built and tested end to end against stand-ins. Prodigi
works in its real sandbox. Below is exactly what stands between this and live orders.

## Evidence

| What | Result | How to repeat |
| --- | --- | --- |
| Whole test suite | All pass, 48 of them for printing | `npm test` |
| Typecheck: server and web | Clean | `npm run typecheck` |
| Typecheck: iOS screens against the generated Expo project | Clean | `npx feltkit build ios && npm run typecheck:native` |
| Web build | Builds | `npm run build` |
| Prodigi **real sandbox** | 34/34 products, 250/250 quotes; a print, a mug, a cushion and a phone case each created / repeated (no duplicate) / looked up / cancelled | [api-test-log.md](api-test-log.md) |
| End-to-end screenshots | 15 steps; one vendor order; file md5 matches; nothing left in storage; no page errors | `node --import tsx scripts/print-flow/run.mts` → [screenshots/](screenshots/) |

The screenshot run uses the **real iOS screens** (`native/App.tsx`, rendered in Chromium with react-native-web) against
the **real order service** (FeltKit development instance) and the real web return page. Prodigi, Stripe and storage are
the local stand-ins, and the payment page is a labelled stand-in for Stripe Checkout. It is not the iOS Simulator and
not a device.

Defects found by real runs, all fixed and covered by regression tests:
- Eight found by the sandbox ([api-test-log.md](api-test-log.md)): US posters would have been refused; metal quotes
  rejected; parcels chosen from abroad or through customs; greeting cards cropped across the fold; metric frame sizes
  mislabelled; metal is US-only; mug wraps and cushion spreads would have been cropped as one face; a UK-only mouse mat
  would have been shipped across the Atlantic to US customers.
- One found by the screenshot run: a payment-provider failure reached the customer as "stripe refused the credentials
  (HTTP 401)". Customers now see a neutral message, and the details go only to the server log.

## Blockers

These must be done before live orders, in this order:

1. **Orders must advance without the app.** Today an order moves forward only when the person opens it in the app, or
   when an operator runs `prints.reconcile`. A customer who pays and never reopens the app would have an order that is
   never sent to the printer. Fix by running `reconcile` every 5 minutes, using one of:
   - FeltKit's schedules service (`services: { jobs, schedules }`), which FeltKit lists as an untested surface; or
   - an external scheduler calling `reconcile` with an API key that holds the admin role.

   Both are small; neither was done because neither could be verified here.
2. **Stripe, against Stripe itself.** Make one test-mode checkout end to end with an `sk_test_` key: parameters, the
   `#/print/…` success URL, `collected_information.shipping_details`, expiry and refund. It was never run against Stripe
   because the key was declined in this session.
3. **Accounts and keys** (all in [onboarding.md](onboarding.md)):
   - a live Prodigi account with a card on file;
   - live Stripe keys;
   - a private storage bucket with a 30-day lifecycle rule;
   - `PRINT_ORDER_SECRET`;
   - Fly secrets.
4. **A device run.** Run the iOS app on an iPhone against a sandbox configuration and check three things the browser
   harness cannot: the photo upload through `expo/fetch`, the payment page opening and coming back, and Apple Pay
   appearing on Stripe's page.
5. **Physical samples** (below): needs your authorization. Color, paper and frame quality cannot be judged through an
   API.
6. **Privacy policy and App Store privacy label** updated for order data (name, address, e-mail, phone, photos) and for
   sharing with the print vendor and Stripe.
7. **Sales tax decision** (below), before the first US sale.

Not blockers, but known:
- Prodigi does not send a signed status push, so status is polled.
- Callbacks cannot be received anyway, because FeltKit has no custom routes.
- Greeting cards, puzzles, notebooks, tote bags, laptop sleeves and blankets are held back, each for a recorded reason
  (catalog.ts, api-test-log.md).
- Fine Art America stays blocked.

## Decisions for you

- **Paying with Apple.** Apple distinguishes two things:
  - *In-app purchase* (charging the Apple account / Apple ID balance) is **not allowed** for physical goods. Guideline
    3.1.3(e) requires a purchase method *other than* in-app purchase for goods used outside the app. Using it for prints
    would be rejected at review.
  - **Apple Pay is allowed**, and is the right native option. Today it is offered on Stripe's checkout page in Safari,
    which shows Apple Pay on an iPhone when Apple Pay is enabled for the Stripe account (on by default). This is
    **unverified**: no Stripe key, no device.
  - A **native Apple Pay sheet inside the app**, with no browser hop, would use Stripe's React Native SDK (Apple Pay /
    Payment Sheet). It needs:
    - an Apple Pay merchant ID and certificate (in your Apple Developer account and Stripe);
    - the SDK added to the native build;
    - a server path that creates a PaymentIntent and reads the shipping address from the Apple Pay sheet, instead of a
      Checkout session.

    About a day of work, verifiable only on a device with your merchant setup. Recommended next step after the
    blockers.
- **Sales tax.** Prodigi's US quotes exclude sales tax (`UsSalesTaxWarning`). Choose one before selling in the US:
  - Stripe Tax (`STRIPE_AUTOMATIC_TAX=1`, needs Stripe Tax registrations);
  - or tax-inclusive pricing, decided with an accountant.
- **Retail prices.** Gross margin ranges from 8% to 68% (sandbox costs):
  - Metal 12×12: $6.46 on an $84 sale.
  - Metal 16×20: $11.37.

  Consider raising metal to about $79 / $119 retail, or dropping it. The margin floor (`PRINT_MIN_MARGIN`, default
  $3.00) is a business choice too.
- **Countries.** The US, Canada, the UK, Australia, Ireland, Germany, France and the Netherlands. Canada and Australia
  sometimes get parcels from abroad, so duties are possible.

## Physical samples

**Not ordered. Authorization needed.** Estimated cost of one of each product type shipped to a US address, at
Prodigi's **sandbox** prices (live may differ; excludes sales tax):

| Sample | Shipping (made in) | Prodigi cost |
| --- | --- | --- |
| Fine art print 11×14 | Budget (US) | $21.60 |
| Budget poster 11×14 | Budget (US) | $12.60 |
| Canvas 12×16 | Standard (US) | $54.30 |
| Framed 11×14, black | Standard (US) | $65.30 |
| Metal 12×12 | Standard (US) | $74.80 |
| **Total** | | **≈ $228.60** |

Gifts, sandbox prices to a US address (the layouts that most need a sample are the two-sided ones):

| Sample | Shipping (made in) | Prodigi cost |
| --- | --- | --- |
| 11oz mug, picture on both sides | Standard (GB) | $11.82 |
| 14×14 in cushion, both sides | Standard (US) | $31.95 |
| iPhone 16 case | Standard (US) | $21.13 |
| Mouse mat | Standard (US) | $14.45 |
| Coasters, set of 4 | Standard (GB) | $24.35 |
| **Gift total** | | **≈ $103.70** |

A minimal set (fine art + framed) costs about $87; add the mug and cushion (≈ $44) to check the both-sides layout. Each sample should be one finished picture and one photo, to judge:
- color against the screen;
- the sharpness the quality check promised;
- the crop;
- packaging with no vendor branding (white label).

They must be placed as live Prodigi orders, which needs the live account. To proceed, reply with the set and the
shipping address.
