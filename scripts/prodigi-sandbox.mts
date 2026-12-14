// Runs the Prodigi adapter (shared/print/prodigi.ts) against Prodigi's REAL sandbox: never printed, never charged.
// Usage: PRODIGI_API_KEY=<sandbox key> node --import tsx scripts/prodigi-sandbox.mts [--order]
//   (in a Claude Code cloud session the proxy injects the saved key: PRODIGI_API_KEY=proxy-injected)
//   Node must send through the proxy there: NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt
// Checks every catalog SKU + attributes, quotes each to every country we sell to, prices them with our policy, and with
// --order runs one order's lifecycle: create, repeat create (idempotency), find by our reference, get, cancel.
// Writes docs/print-fulfillment/api-test-log.json. The test recipient is fictional; the asset is Prodigi's own sample.
import { writeFileSync } from "node:fs";
import { prodigiProvider, PRODIGI_SANDBOX } from "../shared/print/prodigi.ts";
import { VARIANTS, SELL_TO, STORE_CURRENCY } from "../shared/print/catalog.ts";
import { price, DEFAULT_POLICY } from "../shared/print/pricing.ts";
import { chooseShipping } from "../shared/print/orders.ts";
import { isPlainFace } from "../shared/print/quality.ts";
import { money, formatMoney } from "../shared/print/money.ts";
import { PrintError, type Fetch, type VendorQuote } from "../shared/print/provider.ts";

const key = process.env.PRODIGI_API_KEY;
if (!key) {
  console.error("PRODIGI_API_KEY is not set (a sandbox key).");
  process.exit(2);
}
const calls: { method: string; path: string; status: number; ms: number }[] = [];
const fetchImpl: Fetch = async (url, init) => {
  const t = Date.now();
  const res = await fetch(url, { method: init?.method, headers: init?.headers, body: init?.body as BodyInit | undefined, signal: init?.signal });
  const text = await res.text();
  calls.push({ method: init?.method ?? "GET", path: new URL(url).pathname + new URL(url).search, status: res.status, ms: Date.now() - t });
  return { status: res.status, text: async () => text };
};
const prodigi = prodigiProvider({ apiKey: key, baseUrl: PRODIGI_SANDBOX, fetch: fetchImpl, timeoutMs: 30_000 });
const err = (e: unknown) => (e instanceof PrintError ? `${e.code}: ${e.message}` : e instanceof Error ? e.message : String(e));
// The same choice the order service makes (shared/print/orders.ts).
const pick = (qs: VendorQuote[], destination: string) => chooseShipping(qs, destination);

const log: Record<string, unknown> = { at: new Date().toISOString(), baseUrl: PRODIGI_SANDBOX, policy: DEFAULT_POLICY };
const products: unknown[] = [];
const quotes: unknown[] = [];

for (const v of VARIANTS) {
  for (const src of v.sources.filter((s) => s.provider === "prodigi")) {
    try {
      const d = await prodigi.productDetails(src.sku, src.attributes);
      const area = d.printAreas?.find((a) => a.name === "default") ?? d.printAreas?.[0] ?? null;
      const badAttrs = Object.entries(src.attributes).filter(([k, val]) => !(d.attributes[k] ?? []).includes(val));
      const missingCountries = SELL_TO.filter((c) => !d.shipsTo.includes(c.code)).map((c) => c.code);
      const nominal = [v.shortIn, v.longIn].sort((a, b) => a - b);
      const actual = [d.widthIn, d.heightIn].sort((a, b) => a - b);
      products.push({
        variant: v.id, sku: src.sku, ok: !!area && badAttrs.length === 0, description: d.description,
        sizeIn: actual, nominalIn: nominal, sizeMatches: Math.abs(nominal[0] - actual[0]) < 0.25 && Math.abs(nominal[1] - actual[1]) < 0.25,
        attributes: d.attributes, sentAttributes: src.attributes, attributesRejected: badAttrs,
        printArea: area, plainFace: area ? isPlainFace(area, { width: d.widthIn, height: d.heightIn }) : null, ppiAtRecommended: area ? Math.round(Math.max(area.width, area.height) / actual[1]) : null,
        missingCountries,
      });
    } catch (e) {
      products.push({ variant: v.id, sku: src.sku, ok: false, error: err(e) });
      continue;
    }
    const shipsTo = (products.at(-1) as { missingCountries: string[] }).missingCountries;
    for (const c of SELL_TO) {
      // The order service never quotes where the product doesn't ship (feltkit/prints.ts); neither does this check.
      if (shipsTo.includes(c.code)) {
        quotes.push({ variant: v.id, country: c.code, ok: true, skipped: "does not ship there", sellable: true });
        continue;
      }
      try {
        const all = await prodigi.quote({ sku: src.sku, copies: 1, attributes: src.attributes }, c.code, STORE_CURRENCY);
        const q = pick(all, c.code);
        if (!q) {
          quotes.push({ variant: v.id, country: c.code, ok: false, error: "no shipping method" });
          continue;
        }
        const p = price(money(v.retailUsd, STORE_CURRENCY), q, DEFAULT_POLICY);
        quotes.push({
          variant: v.id, country: c.code, ok: true, offered: all.map((x) => `${x.shippingMethod}@${x.fulfillmentCountry}:${formatMoney(x.total)}`), method: q.shippingMethod, fulfilledIn: q.fulfillmentCountry, issues: q.issues,
          vendorItems: formatMoney(q.items), vendorShipping: formatMoney(q.shipping), vendorTax: formatMoney(q.tax), vendorTotal: formatMoney(q.total),
          retail: formatMoney(p.item), shippingCharged: formatMoney(p.shipping), customerSubtotal: formatMoney(p.subtotal), feeEstimate: formatMoney(p.paymentFeeEstimate),
          grossMargin: formatMoney(p.grossMargin), marginRatio: p.marginRatio, sellable: p.sellable,
        });
      } catch (e) {
        quotes.push({ variant: v.id, country: c.code, ok: false, error: err(e) });
      }
    }
  }
}
log.products = products;
// Looked at but not sold (catalog.ts says why): recorded so the reason stays checkable.
const investigated: unknown[] = [];
for (const sku of ["GLOBAL-GRE-GLOS-7X5-BLA"]) {
  try {
    const d = await prodigi.productDetails(sku, {});
    const area = d.printAreas?.find((a) => a.name === "default") ?? null;
    investigated.push({ sku, description: d.description, sizeIn: [d.widthIn, d.heightIn], printArea: area, plainFace: area ? isPlainFace(area, { width: d.widthIn, height: d.heightIn }) : null });
  } catch (e) {
    investigated.push({ sku, error: err(e) });
  }
}
log.investigated = investigated;
log.quotes = quotes;

if (process.argv.includes("--order")) {
  const steps: Record<string, unknown> = {};
  const orderId = `sandbox-check-${Date.now()}`;
  const variant = VARIANTS.find((v) => v.id === "fineart-11x14")!;
  const src = variant.sources.find((s) => s.provider === "prodigi")!;
  const order = {
    orderId,
    shippingMethod: "Standard" as const,
    // Fictional: a sandbox order is never made or shipped.
    recipient: { name: "Sandbox Test", address: { line1: "1 Test Street", postalOrZipCode: "78701", countryCode: "US", townOrCity: "Austin", stateOrCounty: "TX" } },
    item: { sku: src.sku, copies: 1, attributes: src.attributes },
    // Prodigi's own published sample image (its documentation's example asset).
    assetUrl: "https://pwintyimages.blob.core.windows.net/samples/stars/test-sample-grey.png",
    recipientCost: money(variant.retailUsd, STORE_CURRENCY),
  };
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      steps[name] = { ok: true, result: await fn() };
    } catch (e) {
      steps[name] = { ok: false, error: err(e) };
    }
  };
  let vendorOrderId = "";
  await step("create", async () => {
    const r = await prodigi.submitOrder(order);
    vendorOrderId = r.kind === "on-hold" ? r.vendorOrderId : r.order.vendorOrderId;
    return r;
  });
  await step("createAgainSameKey", () => prodigi.submitOrder(order));
  await step("findByOurReference", () => prodigi.findOrder(orderId));
  await step("findUnknownReference", () => prodigi.findOrder(`${orderId}-never-made`));
  if (vendorOrderId) {
    await step("get", () => prodigi.getOrder(vendorOrderId));
    await step("cancel", () => prodigi.cancelOrder(vendorOrderId));
    await step("getAfterCancel", () => prodigi.getOrder(vendorOrderId));
    await step("cancelAgain", () => prodigi.cancelOrder(vendorOrderId));
  }
  await step("getUnknownOrder", () => prodigi.getOrder("ord_000000"));
  log.order = { orderId, vendorOrderId, steps };
}
log.calls = calls;
writeFileSync(new URL("../docs/print-fulfillment/api-test-log.json", import.meta.url), JSON.stringify(log, null, 2) + "\n");
const okP = products.filter((p) => (p as { ok: boolean }).ok).length;
const okQ = quotes.filter((q) => (q as { ok: boolean }).ok).length;
console.log(`products ${okP}/${products.length} ok, quotes ${okQ}/${quotes.length} ok, ${calls.length} calls`);
for (const p of products as { ok: boolean; variant: string; sku: string; error?: string; attributesRejected?: unknown[]; missingCountries?: string[]; sizeMatches?: boolean }[])
  if (!p.ok || p.missingCountries?.length || p.sizeMatches === false) console.log("  product", p.variant, p.sku, p.error ?? "", JSON.stringify({ rejected: p.attributesRejected, missing: p.missingCountries, sizeMatches: p.sizeMatches }));
for (const q of quotes as { ok: boolean; sellable?: boolean; variant: string; country: string; error?: string; grossMargin?: string; vendorTotal?: string; customerSubtotal?: string }[])
  if (!q.ok || !q.sellable) console.log("  quote", q.variant, q.country, q.error ?? `vendor ${q.vendorTotal} customer ${q.customerSubtotal} margin ${q.grossMargin}`);
if (log.order) console.log(JSON.stringify(log.order, null, 1).slice(0, 6000));
