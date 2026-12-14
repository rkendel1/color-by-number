# Vendor comparison and recommendation

| | Prodigi | Fine Art America |
| --- | --- | --- |
| Can an app order through it today? | **Yes**: documented REST API, sandbox verified | **No**: no public API; Terms require written consent for automated access |
| Customer's photo stays private | Prodigi states images are used only to fulfil orders (UNVERIFIED) | Terms license uploads across FAA's sites, including marketing |
| Customer needs a vendor account | No | Yes for the website; the Shopify app needs a Shopify store |
| Vendor name visible to the customer | No: unbranded packaging per Prodigi (UNVERIFIED until a sample arrives); our app never names it | n/a |
| Single orders, no minimum | Yes (sandbox order of one copy) | Website only |
| Products here | Fine art paper, budget poster, canvas, framed, metal (US only). Greeting card held back: its print area is the unfolded outside, layout unverified | Website: prints, canvas, framed, metal and more |
| Quotes before payment | Yes, per shipping method with fulfilment country (VERIFIED) | No pricing endpoint |
| Idempotent order creation | Yes, `idempotencyKey` (VERIFIED) | n/a |
| Lookup by our reference | Yes (VERIFIED) | n/a |
| Cancel before production | Yes (VERIFIED) | n/a |
| Tracking | In the order resource (documented; the sandbox never ships) | n/a |
| Status push | Unsigned callbacks (not used: we poll) | n/a |
| Labs | US, CA, GB, NL (EU), AU seen in the sandbox | n/a |

## Example costs (Prodigi **sandbox** prices, USD, final run 2026-12-14; live prices may differ, and sandbox prices moved by cents between runs)

Vendor total = product + shipping + any tax Prodigi charges us, for the shipping option our rule picks. Customer pays
retail + shipping rounded up to 50¢ (+ sales tax if enabled). Gross margin = customer subtotal − vendor total − estimated
card fee (2.9% + 30¢). Full table: [api-test-log.json](api-test-log.json).

| Product | To | Made in | Vendor total | Customer pays | Gross margin |
| --- | --- | --- | --- | --- | --- |
| Fine art 11×14 | US | US | $21.60 | $47.00 | $23.73 (50%) |
| Fine art 11×14 | DE | NL | $16.94 | $47.00 | $28.39 (60%) |
| Poster 18×24 | US | US | $14.60 | $42.00 | $25.88 (62%) |
| Canvas 16×20 | US | US | $63.40 | $113.50 | $46.50 (41%) |
| Framed 11×14, black | GB | GB | $58.66 | $89.50 | $27.94 (31%) |
| Metal 12×12 | US | US | $74.80 | $84.00 | **$6.46 (8%)** |

Gross margin is not profit: it is before refunds, remakes, support, storage, chargebacks, sales-tax handling and income tax.
Metal prints clear the $3 floor but leave very little; their retail prices are a business
decision flagged in [readiness.md](readiness.md#decisions-for-you).

## How the app chooses (deterministic, no AI)

1. **Vendor** (`chooseOffer`): highest print quality for this picture at this size; among those, production no more than
   2 business days slower than the fastest; then the lower customer price; then the higher margin. With FAA blocked, this
   always lands on Prodigi today, but it is written for more than one vendor.
2. **Shipping** (`chooseShipping`): only Standard or Budget (never express without the customer asking); made in the
   destination country first, then inside the same customs union (EU), then Standard before Budget, then the lower total.
   Real reason: the cheapest "Standard" to the US was a parcel from the Netherlands, and the cheapest to Germany came from
   Great Britain, where the customer could owe import charges.

## Recommendation

- **Use Prodigi** as the only vendor now. It is the only one an app can order from: documented, sandbox-verified for every
  operation the order flow needs, private by its stated policy, white-label by its stated policy, single orders, labs in
  each region we sell to.
- **Do not use Fine Art America** for customers' private photos, even if an API appeared: its Terms license uploads for use
  across its sites. Revisit only with a partnership agreement that gives an ordering API, written consent for automated
  access, and contract terms that keep uploads private. FAA could make sense as a separate, opt-in marketplace channel for
  people who *want* to sell their art publicly; that is a different product from this one.
- **Before live**: order the physical samples in [readiness.md](readiness.md#physical-samples) and judge color and paper
  against the screen. No API can tell whether the print looks right.
