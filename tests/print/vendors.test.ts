/**
 * Vendor adapters against the shapes in the vendors' own documentation (Prodigi v4 docs, Stripe API reference). These
 * are stand-ins for the vendors, not the vendors: real API results are recorded separately
 * (docs/print-fulfillment/api-test-log.md).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PRODIGI_CAPABILITIES, orderPayload, parseOrder, parseProduct, prodigiProvider } from "../../shared/print/prodigi.js";
import { FAA_CAPABILITIES, faaProvider } from "../../shared/print/faa.js";
import { PrintError, isPrintError, type Fetch } from "../../shared/print/provider.js";
import { checkoutParams, formEncode, parseSession, stripeClient } from "../../shared/print/stripe.js";
import { money } from "../../shared/print/money.js";

type Handler = (url: string, init: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array }) => { status: number; body: unknown } | Promise<{ status: number; body: unknown }>;

function fakeFetch(handler: Handler): Fetch & { calls: Array<{ url: string; method: string; headers: Record<string, string>; body: string }> } {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: string }> = [];
  const f = (async (url: string, init?: Parameters<Fetch>[1]) => {
    calls.push({ url, method: init?.method ?? "GET", headers: init?.headers ?? {}, body: typeof init?.body === "string" ? init.body : "" });
    const r = await handler(url, init ?? {});
    return { status: r.status, text: async () => (typeof r.body === "string" ? r.body : JSON.stringify(r.body)) };
  }) as Fetch & { calls: typeof calls };
  f.calls = calls;
  return f;
}

// From the v4 docs' product details example (GLOBAL-CAN-10X10), with a second variant to check attribute matching.
const CANVAS = {
  outcome: "Ok",
  product: {
    sku: "GLOBAL-CAN-10X10",
    description: "Standard canvas on 38mm stretcher bar 10x10",
    productDimensions: { width: 10, height: 10, units: "in" },
    attributes: { wrap: ["Black", "ImageWrap", "MirrorWrap", "White"] },
    printAreas: { default: { required: true } },
    variants: [
      { attributes: { wrap: "Black" }, shipsTo: ["GB", "US"], printAreaSizes: { default: { horizontalResolution: 2137, verticalResolution: 2137 } } },
      { attributes: { wrap: "MirrorWrap" }, shipsTo: ["GB", "US", "DE"], printAreaSizes: { default: { horizontalResolution: 2400, verticalResolution: 2400 } } },
    ],
  },
};

const ORDER = (over: Record<string, unknown> = {}) => ({
  id: "ord_840797",
  merchantReference: "po_1",
  status: { stage: "InProgress", issues: [], details: { downloadAssets: "NotStarted", printReadyAssetsPrepared: "NotStarted", allocateProductionLocation: "NotStarted", inProduction: "NotStarted", shipping: "NotStarted" } },
  charges: [],
  shipments: [],
  ...over,
});

const prodigi = (handler: Handler) => {
  const fetch = fakeFetch(handler);
  return { fetch, p: prodigiProvider({ apiKey: "test-key", baseUrl: "https://api.sandbox.prodigi.com", fetch, timeoutMs: 200 }) };
};

test("Prodigi product details: print-area pixels and shipsTo for the variant with our attributes", async () => {
  const { fetch, p } = prodigi(() => ({ status: 200, body: CANVAS }));
  const d = await p.productDetails("GLOBAL-CAN-10X10", { wrap: "MirrorWrap" });
  assert.equal(fetch.calls[0]!.url, "https://api.sandbox.prodigi.com/v4.0/products/GLOBAL-CAN-10X10");
  assert.equal(fetch.calls[0]!.headers["X-API-Key"], "test-key");
  assert.deepEqual(d.printAreas, [{ name: "default", required: true, width: 2400, height: 2400 }]);
  assert.deepEqual(d.shipsTo, ["GB", "US", "DE"]);
  assert.equal(d.widthIn, 10);
  assert.equal(parseProduct(CANVAS.product, { wrap: "Nope" }).printAreas, null, "an attribute no variant has matches nothing");
  assert.equal(parseProduct({ ...CANVAS.product, productDimensions: { width: 25.4, height: 50.8, units: "cm" } }, {}).heightIn, 20);
  assert.equal(parseProduct(CANVAS.product, {}).printAreas, null, "a choice left unmade matches nothing (Prodigi: MissingRequiredAttributes)");
  // Seen in the real sandbox (GLOBAL-BLP-11X14): the same attributes listed once per lab, each with its own shipsTo.
  const perLab = {
    sku: "GLOBAL-BLP-11X14",
    productDimensions: { width: 11, height: 14, units: "in" },
    attributes: { paperType: ["Silk"] },
    variants: [
      { attributes: { paperType: "Silk" }, shipsTo: ["AU", "CA"], printAreaSizes: { default: { horizontalResolution: 3300, verticalResolution: 4200 } } },
      { attributes: { paperType: "Silk" }, shipsTo: ["US", "GB", "CA"], printAreaSizes: { default: { horizontalResolution: 3400, verticalResolution: 4300 } } },
    ],
  };
  const both = parseProduct(perLab, {});
  assert.deepEqual(both.shipsTo, ["AU", "CA", "US", "GB"], "every lab's countries, once each");
  assert.deepEqual(both.printAreas, [{ name: "default", required: true, width: 3400, height: 4300 }], "quality judged against the most demanding lab");
  const { p: missing } = prodigi(() => ({ status: 404, body: { outcome: "EntityNotFound" } }));
  await assert.rejects(missing.productDetails("GLOBAL-NOPE", {}), (e) => isPrintError(e, "NOT_FOUND"));
});

test("Prodigi quote: costs parsed exactly from the docs' shape, tax kept separate, outcome errors classified", async () => {
  const { fetch, p } = prodigi(() => ({
    status: 200,
    body: {
      outcome: "Created",
      quotes: [
        {
          shipmentMethod: "Budget",
          costSummary: { items: { amount: "7.50", currency: "GBP" }, shipping: { amount: "1.50", currency: "GBP" }, branding: { amount: "0.25", currency: "GBP" }, totalTax: { amount: "1.85", currency: "GBP" }, totalCost: { amount: "11.10", currency: "GBP" } },
          shipments: [{ carrier: { name: "Royal Mail", service: "Tracked" }, fulfillmentLocation: { countryCode: "GB", labCode: "uk1" }, cost: { amount: "1.50", currency: "GBP" }, items: ["qit_1"] }],
        },
      ],
    },
  }));
  const [q] = await p.quote({ sku: "GLOBAL-FAP-11X14", copies: 1, attributes: {} }, "GB", "GBP");
  const sent = JSON.parse(fetch.calls[0]!.body);
  assert.equal(sent.destinationCountryCode, "GB");
  assert.equal(sent.currencyCode, "GBP");
  assert.deepEqual(sent.items[0].assets, [{ printArea: "default" }]);
  assert.equal(q!.items.amount, 750);
  assert.equal(q!.shipping.amount, 150);
  assert.equal(q!.tax.amount, 185);
  assert.equal(q!.total.amount, 1110, "totalCost is authoritative (includes branding)");
  assert.equal(q!.fulfillmentCountry, "GB");
  const { p: bad } = prodigi(() => ({ status: 400, body: { outcome: "ValidationFailed", failures: { destinationCountryCode: [{ code: "NotValid" }] } } }));
  await assert.rejects(bad.quote({ sku: "X", copies: 1, attributes: {} }, "ZZ", "USD"), (e) => isPrintError(e, "REJECTED") && /destinationCountryCode: NotValid/.test(e.message));
  const { p: down } = prodigi(() => ({ status: 503, body: "" }));
  await assert.rejects(down.quote({ sku: "X", copies: 1, attributes: {} }, "US", "USD"), (e) => isPrintError(e, "UNAVAILABLE"), "a failed quote changed nothing");
  const { p: unauth } = prodigi(() => ({ status: 401, body: { statusText: "Unauthorized" } }));
  await assert.rejects(unauth.quote({ sku: "X", copies: 1, attributes: {} }, "US", "USD"), (e) => isPrintError(e, "AUTH"));
});

const SUBMIT = {
  orderId: "po_1",
  shippingMethod: "Standard" as const,
  recipient: { name: "Sam Rivera", address: { line1: "1 Main St", postalOrZipCode: "12345", countryCode: "US", townOrCity: "Springfield", stateOrCounty: "IL" } },
  item: { sku: "GLOBAL-FAP-11X14", copies: 1, attributes: {} },
  assetUrl: "https://store.example/orders/po_1/print.png?sig",
  assetMd5: "daa1c811c6038e718a23f0d816914b7b",
  recipientCost: money(3900, "USD"),
};

test("Prodigi create order: idempotency key and merchant reference are our order id; every documented outcome handled", async () => {
  const payload = orderPayload(SUBMIT);
  assert.equal(payload.idempotencyKey, "po_1");
  assert.equal(payload.merchantReference, "po_1");
  assert.equal(payload.items[0]!.sizing, "fillPrintArea");
  assert.deepEqual(payload.items[0]!.assets, [{ printArea: "default", url: SUBMIT.assetUrl, md5Hash: SUBMIT.assetMd5 }]);
  assert.deepEqual(payload.items[0]!.recipientCost, { amount: "39.00", currency: "USD" });
  assert.doesNotMatch(JSON.stringify(payload.metadata), /Sam|Main/, "no customer details in metadata");

  const created = prodigi(() => ({ status: 200, body: { outcome: "Created", order: ORDER() } }));
  assert.equal((await created.p.submitOrder(SUBMIT)).kind, "created");
  const withIssues = prodigi(() => ({ status: 200, body: { outcome: "CreatedWithIssues", order: ORDER() } }));
  assert.deepEqual(((await withIssues.p.submitOrder(SUBMIT)) as { withIssues: boolean }).withIssues, true);
  const again = prodigi(() => ({ status: 200, body: { outcome: "AlreadyExists", order: ORDER() } }));
  const r = await again.p.submitOrder(SUBMIT);
  assert.equal(r.kind, "already-exists");
  assert.equal((r as { order: { vendorOrderId: string } }).order.vendorOrderId, "ord_840797");
  const held = prodigi(() => ({ status: 200, body: { outcome: "OnHold", order: { id: "ord_9" } } }));
  assert.deepEqual(await held.p.submitOrder(SUBMIT), { kind: "on-hold", vendorOrderId: "ord_9" });
  const refused = prodigi(() => ({ status: 400, body: { outcome: "ValidationFailed", failures: { "recipient.address.postalOrZipCode": [{ code: "Required" }] } } }));
  await assert.rejects(refused.p.submitOrder(SUBMIT), (e) => isPrintError(e, "REJECTED"));
});

test("Prodigi create order: a lost answer is OUTCOME_UNKNOWN, never 'failed', so it is never blindly re-sent", async () => {
  const started = Date.now();
  const lost = fakeFetch(() => Promise.reject(new Error("socket hang up")));
  await assert.rejects(prodigiProvider({ apiKey: "k", baseUrl: "https://x", fetch: lost }).submitOrder(SUBMIT), (e) => isPrintError(e, "OUTCOME_UNKNOWN"));
  const refused = fakeFetch(() => Promise.reject(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), {})));
  await assert.rejects(prodigiProvider({ apiKey: "k", baseUrl: "https://x", fetch: refused }).submitOrder(SUBMIT), (e) => isPrintError(e, "UNAVAILABLE"), "never connected: certainly not created");
  const fiveHundred = prodigi(() => ({ status: 500, body: { outcome: "InternalServerError" } }));
  await assert.rejects(fiveHundred.p.submitOrder(SUBMIT), (e) => isPrintError(e, "OUTCOME_UNKNOWN"));
  assert.ok(Date.now() - started < 5000);
});

test("Prodigi order status: stage, production details, shipments and tracking mapped to our words", () => {
  assert.equal(parseOrder(ORDER()).stage, "received");
  assert.equal(parseOrder(ORDER({ status: { stage: "InProgress", details: { downloadAssets: "Complete", inProduction: "InProgress", shipping: "NotStarted" } } })).stage, "in_production");
  const shipped = parseOrder(
    ORDER({
      status: { stage: "InProgress", details: { downloadAssets: "Complete", inProduction: "Complete", shipping: "InProgress" } },
      shipments: [{ id: "shp_1", status: "Shipped", carrier: { name: "USPS", service: "Ground" }, dispatchDate: "2026-12-16T10:00:00Z", tracking: { number: "9400100000000000000000", url: "https://tools.usps.com/go/TrackConfirmAction?tLabels=9400100000000000000000" } }],
      charges: [{ chargeType: "Item", totalCost: { amount: "14.50", currency: "USD" } }, { chargeType: "Shipping", totalCost: { amount: "6.12", currency: "USD" } }],
    }),
  );
  assert.equal(shipped.stage, "shipped");
  assert.equal(shipped.assetsDownloaded, true);
  assert.deepEqual(shipped.shipments[0], { carrier: "USPS", trackingNumber: "9400100000000000000000", trackingUrl: "https://tools.usps.com/go/TrackConfirmAction?tLabels=9400100000000000000000", dispatchedAt: "2026-12-16T10:00:00Z", status: "shipped" });
  assert.equal(shipped.charged!.amount, 2062);
  assert.equal(parseOrder(ORDER({ status: { stage: "Complete", details: {} } })).stage, "complete");
  assert.equal(parseOrder(ORDER({ status: { stage: "Cancelled", details: {} } })).stage, "cancelled");
  const problem = parseOrder(ORDER({ status: { stage: "InProgress", details: { downloadAssets: "Error" }, issues: [{ errorCode: "order.items.assets.FailedToDownloaded", description: "Could not download" }] } }));
  assert.equal(problem.stage, "problem");
  assert.deepEqual(problem.issues, ["order.items.assets.FailedToDownloaded: Could not download"]);
});

test("Prodigi find by merchant reference and cancel outcomes", async () => {
  const { fetch, p } = prodigi((url) => ({ status: 200, body: { outcome: "Ok", orders: url.includes("po_1") ? [ORDER({ merchantReference: "po_1" })] : [], hasMore: false } }));
  assert.equal((await p.findOrder("po_1"))!.vendorOrderId, "ord_840797");
  assert.match(fetch.calls[0]!.url, /\/v4\.0\/orders\?merchantReferences=po_1&top=10$/);
  assert.equal(await p.findOrder("po_2"), null);
  for (const [outcome, expected] of [["Cancelled", "cancelled"], ["ActionNotAvailable", "not-cancellable"], ["FailedToCancel", "failed"]] as const) {
    const c = prodigi(() => ({ status: 200, body: { outcome } }));
    assert.equal(await c.p.cancelOrder("ord_1"), expected);
    assert.match(c.fetch.calls[0]!.url, /\/v4\.0\/orders\/ord_1\/actions\/cancel$/);
  }
});

test("Fine Art America: no invented endpoints; every operation refuses with the reason, and no capability claims to be usable", async () => {
  const faa = faaProvider();
  for (const op of [() => faa.quote({ sku: "x", copies: 1, attributes: {} }, "US", "USD"), () => faa.submitOrder(SUBMIT), () => faa.productDetails("x", {}), () => faa.getOrder("x"), () => faa.findOrder("x"), () => faa.cancelOrder("x")]) {
    await assert.rejects(op(), (e) => e instanceof PrintError && e.code === "NOT_SUPPORTED" && /no API/.test(e.message));
  }
  for (const [name, c] of Object.entries(FAA_CAPABILITIES)) {
    assert.equal(c.usable, false, name);
    assert.ok(c.evidence === "BLOCKED" || c.evidence === "UNVERIFIED", name);
  }
  // Prodigi: VERIFIED only with the sandbox run it came from; a vendor's own statement is UNVERIFIED, never VERIFIED.
  for (const [name, c] of Object.entries(PRODIGI_CAPABILITIES)) {
    if (c.evidence === "VERIFIED") assert.match(c.note, /api-test-log\.md/, `${name} claims VERIFIED without the sandbox log`);
    if (c.evidence === "UNAVAILABLE") assert.equal(c.usable, false, name);
  }
  for (const name of ["privateArtwork", "whiteLabel", "tracking"] as const) assert.notEqual(PRODIGI_CAPABILITIES[name].evidence, "VERIFIED", `${name} cannot be observed in a sandbox`);
});

test("Stripe Checkout: parameters, idempotency key, and the paid session read back", async () => {
  const params = checkoutParams({
    orderId: "po_1",
    item: { name: "Fine art print, 11 × 14 in", description: "Your photo", amount: money(3900, "USD") },
    shipping: money(650, "USD"),
    countryCode: "US",
    successUrl: "https://color-by-number.fly.dev/#/print/po_1/paid",
    cancelUrl: "https://color-by-number.fly.dev/#/print/po_1/cancelled",
    automaticTax: false,
    expiresAt: 1_800_000_000,
  });
  const form = formEncode(params);
  assert.ok(form.includes("mode=payment"));
  assert.ok(form.includes(`${encodeURIComponent("line_items[0][price_data][unit_amount]")}=3900`));
  assert.ok(form.includes(`${encodeURIComponent("line_items[1][price_data][unit_amount]")}=650`));
  assert.ok(form.includes(`${encodeURIComponent("shipping_address_collection[allowed_countries][0]")}=US`));
  assert.ok(form.includes(`${encodeURIComponent("automatic_tax[enabled]")}=false`));
  assert.ok(form.includes("client_reference_id=po_1"));

  const fetch = fakeFetch((url) =>
    url.endsWith("/v1/checkout/sessions")
      ? { status: 200, body: { id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1", status: "open", payment_status: "unpaid", amount_total: 4550, currency: "usd" } }
      : { status: 200, body: { id: "cs_test_1", status: "complete", payment_status: "paid", payment_intent: "pi_1", amount_total: 4550, currency: "usd", customer_details: { email: "sam@example.com", name: "Sam" }, collected_information: { shipping_details: { name: "Sam Rivera", address: { line1: "1 Main St", line2: null, city: "Springfield", state: "IL", postal_code: "12345", country: "US" } } } } },
  );
  const stripe = stripeClient({ secretKey: "sk_test_x", fetch });
  const created = await stripe.createCheckout({ orderId: "po_1", item: { name: "x", description: "y", amount: money(3900, "USD") }, shipping: money(650, "USD"), countryCode: "US", successUrl: "https://a/", cancelUrl: "https://a/", automaticTax: false, expiresAt: 1 });
  assert.equal(created.url, "https://checkout.stripe.com/c/pay/cs_test_1");
  assert.equal(fetch.calls[0]!.headers["Idempotency-Key"], "checkout-po_1");
  assert.equal(fetch.calls[0]!.headers.Authorization, "Bearer sk_test_x");
  const paid = await stripe.getCheckout("cs_test_1");
  assert.equal(paid.paymentStatus, "paid");
  assert.equal(paid.paymentIntent, "pi_1");
  assert.deepEqual(paid.recipient, { name: "Sam Rivera", email: "sam@example.com", phoneNumber: undefined, address: { line1: "1 Main St", line2: undefined, postalOrZipCode: "12345", countryCode: "US", townOrCity: "Springfield", stateOrCounty: "IL" } });
  // the older top-level field is read too
  assert.equal(parseSession({ id: "cs", status: "complete", payment_status: "paid", shipping_details: { name: "A", address: { line1: "1", city: "C", postal_code: "1", country: "GB" } } }).recipient!.address.countryCode, "GB");
  assert.equal(parseSession({ id: "cs", status: "open", payment_status: "unpaid" }).recipient, null);
  const refusing = stripeClient({ secretKey: "sk_test_x", fetch: fakeFetch(() => ({ status: 400, body: { error: { message: "Invalid currency" } } })) });
  await assert.rejects(refusing.refund("pi_1", "po_1"), (e) => isPrintError(e, "REJECTED") && /Invalid currency/.test(e.message));
});
