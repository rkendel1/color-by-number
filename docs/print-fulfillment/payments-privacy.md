# Payments, pricing, Apple's rules, privacy

## Pricing: who owns which number

| Number | Owner | Where |
| --- | --- | --- |
| Retail price of each product | **Color Anything** | `shared/print/catalog.ts` (`retailUsd`) |
| Shipping charged to the customer | Color Anything: the vendor's shipping, rounded **up** to 50¢ | `PRINT_SHIPPING_ROUND_TO` |
| Vendor production + shipping + vendor-charged tax | The vendor, fetched fresh at checkout | Prodigi quote `totalCost` (authoritative, never rebuilt from parts) |
| Card fee | Estimated 2.9% + 30¢ (Stripe's US list rate) | `PRINT_FEE_PERCENT`, `PRINT_FEE_FIXED` |
| Sales tax / VAT to the customer | Stripe Tax if `STRIPE_AUTOMATIC_TAX=1`, else none collected | A business decision ([readiness.md](readiness.md#decisions-for-you)) |

`gross margin = (retail + shipping charged) − vendor total − estimated card fee`. An offer is sold only if the gross margin
is at least `PRINT_MIN_MARGIN` (default $3.00); otherwise the customer sees "not available to your country". **Gross margin
is not profit**: refunds, remakes, support, chargebacks, storage and income tax come after it. All money is integer minor
units (`shared/print/money.ts`); vendor amounts are parsed exactly from their decimal strings; no floating point.

The price the customer sees in the app is re-quoted at checkout and **persisted before** the Stripe session is created, so a
retried checkout sends identical parameters (Stripe idempotency keys require that) and the customer is charged what the
order records.

## Payment integrity

- **Hosted Stripe Checkout** in Safari. The app never sees card data; Color Anything's server never sees it either.
- **One payment per order**: the session is created with `Idempotency-Key: checkout-<orderId>`; calling checkout again
  returns the same URL. Expire, refund: keyed the same way (`expire-<id>`, `refund-<id>`).
- **Paid means paid**: the server reads the session from Stripe (`status: complete`, `payment_status: paid`). Amount or
  currency different from the order's → `needs_attention`, nothing sent to the vendor (tested).
- **No duplicate vendor orders**: the vendor's idempotency key is our order id; a lost answer is resolved by lookup before
  any resubmission; concurrent refreshes are serialized by a compare-and-swap claim (all tested; idempotency and lookup also
  verified against Prodigi's real sandbox).
- **Failed fulfillment refunds**: a vendor rejection → `fulfillment_failed` → Stripe refund (once, keyed) → `refunded`.
  A refund that fails → `needs_attention` for a person.
- **Cancel**: unpaid → the checkout is expired, no charge. Paid but not yet sent → refunded. Sent but not in production →
  vendor cancel, then refund. In production → refused with a plain reason. All tested.
- **No secrets in the app**: the app holds only its order id and an order token. Prodigi and Stripe keys, the storage keys
  and the token secret are server environment variables (`feltkit/print/config.ts`), which refuses to mix a live vendor with
  a test payment key or the reverse.

## Apple App Store

Guideline **3.1.3(e) Goods and Services Outside of the App**: an app that sells physical goods consumed outside the app
must use a purchase method *other than* in-app purchase (Apple Pay or card entry). Prints are physical goods, so the app
uses Stripe Checkout (which offers Apple Pay in Safari and cards) and not StoreKit. Paying with the Apple account (in-app purchase) is therefore not an option for prints; Apple Pay is, and a native in-app Apple Pay sheet is the recommended next step ([readiness.md](readiness.md#decisions-for-you)). Things to get right at review:
the App Privacy "nutrition label" must add the data collected for orders (name, address, e-mail, phone, photos/user
content, purchases), and the review notes should explain where printing happens and give a test path (sandbox mode
shows "Test mode: nothing will be printed or charged").

## Privacy and retention

- **Nothing leaves the phone until the person taps "Continue to payment"** for one specific order. Browsing products and
  prices sends only the product id, the country and the picture's pixel dimensions.
- **Transfer**: HTTPS only; the source goes straight from the phone to a private bucket by a presigned PUT (15 minutes,
  one object). The vendor fetches the print file by a presigned GET (7 days, one object).
- **Storage**: private bucket, objects keyed by order id. The source is deleted as soon as the print file exists; the print
  file is deleted as soon as the vendor reports it downloaded, or when the order is cancelled/expired/abandoned. A bucket
  lifecycle rule (30 days, [onboarding.md](onboarding.md)) is the backstop for anything a failure leaves behind.
- **Our database keeps no personal data for orders**: no name, address, e-mail, phone or card (a test asserts the schema has
  no such fields and the event trail carries none). The shipping address is read from Stripe at submission time and passed
  to the vendor once.
- **Logs**: no image bytes, URLs with signatures, addresses or tokens are logged; vendor errors are logged by product,
  country and reason only.
- **Vendor retention, honestly**: Prodigi's privacy policy says images are deleted 45 days after dispatch; other Prodigi
  pages say 30 days or about two weeks. We cannot verify deletion at a vendor and do not promise it. Customer-facing wording
  says only that the picture is sent to be printed and deleted from *our* storage once the printer has it.
- **Fine Art America** would license uploads across its sites; that alone rules it out for private photos
  ([vendor-research.md](vendor-research.md#fine-art-america)).
- **The app's own privacy text** (About screen) now says what printing sends. The published privacy policy
  (`shared/links.ts`) must be updated before live: a blocker in [readiness.md](readiness.md#blockers).
