/**
 * Prodigi Print API v4 adapter. Every path, field and outcome here is from Prodigi's v4 documentation
 * (https://www.prodigi.com/print-api/docs/v4/), read 2026-12-14; nothing is inferred from other vendors.
 *
 * - Auth: `X-API-Key` header. Sandbox https://api.sandbox.prodigi.com (never printed, never charged), live https://api.prodigi.com.
 * - Create order is idempotent on `idempotencyKey`: a repeat answers 200 `AlreadyExists` with the existing order.
 * - Assets are fetched by Prodigi from a public URL with a plain GET.
 */
import { parseMoney, add, type Money } from "./money.js";
import {
  PrintError,
  send,
  type CancelOutcome,
  type Capabilities,
  type Fetch,
  type ItemSpec,
  type PrintArea,
  type PrintProvider,
  type ProductDetails,
  type Shipment,
  type ShippingMethod,
  type SubmitOrder,
  type SubmitOutcome,
  type VendorOrder,
  type VendorQuote,
  type VendorStage,
} from "./provider.js";

export const PRODIGI_SANDBOX = "https://api.sandbox.prodigi.com";
export const PRODIGI_LIVE = "https://api.prodigi.com";
const DOCS = "https://www.prodigi.com/print-api/docs/v4/";

export interface ProdigiConfig {
  apiKey: string;
  baseUrl: string;
  fetch: Fetch;
  /** Per request. Create order gets longer: an unanswered create is OUTCOME_UNKNOWN, so give it room to answer. */
  timeoutMs?: number;
}

const doc = (note: string, evidence: "VERIFIED" | "IMPLEMENTED" | "UNVERIFIED" = "IMPLEMENTED", usable = true) => ({ usable, evidence, note, source: DOCS });
const SANDBOX = "Prodigi sandbox, 2026-12-14 (docs/print-fulfillment/api-test-log.md)";

/**
 * Evidence, strictly:
 * - VERIFIED: observed in a real call to Prodigi's sandbox by scripts/prodigi-sandbox.mts through this adapter. The sandbox
 *   never prints, ships or charges, so nothing about the physical product, delivery or live prices is VERIFIED.
 * - IMPLEMENTED: documented by Prodigi and implemented here, tested only against the local stand-in of the documented API.
 * - UNVERIFIED: Prodigi's own statement (policy, packaging), which no API call can confirm.
 */
export const PRODIGI_CAPABILITIES: Capabilities = {
  catalog: { usable: false, evidence: "UNAVAILABLE", note: "v4 has no catalog listing endpoint; products are chosen by SKU (our catalog.ts) and checked with product details.", source: DOCS },
  productDetails: doc(`GET /v4.0/products/{sku}: all 34 catalog SKUs read (and 11 products not sold, with the reason); variants repeat per lab with their own shipsTo, which are merged. ${SANDBOX}.`, "VERIFIED"),
  artworkUpload: doc("Assets are a public URL Prodigi downloads (GET, up to 10 attempts). We host a short-lived presigned URL. A sandbox order accepted the URL; the download itself was not observed (assets stayed NotStarted until cancel)."),
  privateArtwork: doc("Prodigi states images are processed only to fulfil orders and not shared for marketing; its privacy policy says deleted 45 days after dispatch, other Prodigi pages say 30 days or ~2 weeks. Not independently confirmable.", "UNVERIFIED"),
  singleOrders: doc(`Single orders, one copy, no minimum: a one-copy sandbox order was accepted. ${SANDBOX}.`, "VERIFIED"),
  preview: { usable: false, evidence: "UNAVAILABLE", note: "No mockup/preview endpoint in v4. The app previews from our own render; Prodigi returns an asset thumbnailUrl only after the order exists.", source: DOCS },
  quote: doc(`POST /v4.0/quotes: 98 quotes (14 SKUs to each of our countries they ship to) parsed; costs per method with the fulfilment country. Sandbox prices may differ from live. ${SANDBOX}.`, "VERIFIED"),
  shippingEstimate: doc("Shipping cost per method from the quote (VERIFIED in the sandbox). No transit-time estimate in the quote; production times only from Prodigi's FAQ."),
  tax: doc("Quote totalTax is tax Prodigi charges the merchant (e.g. UK VAT); US quotes carry UsSalesTaxWarning (sales tax not included). Customer-facing sales tax is ours to collect (Stripe Tax or a decision)."),
  submitOrder: doc(`POST /v4.0/orders: created a print, a mug, a double-sided cushion and a phone case (ord_1221608 to ord_1221611; earlier ord_1221491, ord_1221502, ord_1221529; all cancelled). ${SANDBOX}.`, "VERIFIED"),
  idempotentSubmit: doc(`A repeat create with the same idempotencyKey answered AlreadyExists with the same order. ${SANDBOX}.`, "VERIFIED"),
  orderStatus: doc(`GET /v4.0/orders/{id} and GET /v4.0/orders?merchantReferences= (found ours; an unknown reference returns none). ${SANDBOX}.`, "VERIFIED"),
  tracking: doc("shipments[].tracking { number, url }, carrier, dispatchDate. The sandbox never ships, so not observed."),
  cancel: doc(`POST /v4.0/orders/{id}/actions/cancel: Cancelled, then a second cancel ActionNotAvailable. ${SANDBOX}.`, "VERIFIED"),
  statusCallbacks: { usable: false, evidence: "IMPLEMENTED", note: "CloudEvents POSTs exist but are unsigned and FeltKit serves no custom route, so we poll GET order instead.", source: DOCS },
  whiteLabel: doc("Prodigi states packaging carries no Prodigi branding and delivery notes never show cost prices. Needs a physical sample to confirm.", "UNVERIFIED"),
};

const lower = (v: unknown) => (typeof v === "string" ? v.toLowerCase() : "");

export function prodigiProvider(config: ProdigiConfig): PrintProvider {
  const timeoutMs = config.timeoutMs ?? 20_000;
  const headers = { "X-API-Key": config.apiKey, "Content-Type": "application/json", Accept: "application/json" };
  const url = (path: string) => `${config.baseUrl.replace(/\/+$/, "")}/v4.0${path}`;
  const read = (path: string) => send(config.fetch, "prodigi", url(path), { method: "GET", headers }, { consequential: false, timeoutMs });

  return {
    id: "prodigi",
    capabilities: PRODIGI_CAPABILITIES,

    async productDetails(sku, attributes) {
      const { status, body } = await read(`/products/${encodeURIComponent(sku)}`);
      if (status === 404) throw new PrintError("NOT_FOUND", "prodigi", `Prodigi has no product ${sku}`, body);
      expectOk(status, body, "product details");
      return parseProduct((body as { product: unknown }).product, attributes);
    },

    async quote(item, destinationCountryCode, currency) {
      const payload = {
        destinationCountryCode,
        currencyCode: currency,
        items: [{ sku: item.sku, copies: item.copies, attributes: item.attributes, assets: [{ printArea: "default" }] }],
      };
      // A quote changes nothing, so a lost answer is just unavailable.
      const { status, body } = await send(config.fetch, "prodigi", url("/quotes"), { method: "POST", headers, body: JSON.stringify(payload) }, { consequential: false, timeoutMs });
      const outcome = lower((body as { outcome?: unknown })?.outcome);
      if (status === 400 || outcome === "validationfailed") throw new PrintError("REJECTED", "prodigi", `Prodigi refused the quote: ${failures(body)}`, body);
      expectOk(status, body, "quote");
      const issues = ((body as { issues?: Array<{ errorCode?: string }> }).issues ?? []).map((i) => String(i.errorCode ?? "issue"));
      return ((body as { quotes?: unknown[] }).quotes ?? []).map((q) => parseQuote(q, issues));
    },

    async submitOrder(order) {
      const payload = orderPayload(order);
      const { status, body } = await send(
        config.fetch,
        "prodigi",
        url("/orders"),
        { method: "POST", headers, body: JSON.stringify(payload) },
        { consequential: true, timeoutMs: Math.max(timeoutMs, 30_000) },
      );
      const outcome = lower((body as { outcome?: unknown })?.outcome);
      if (status === 400 || outcome === "validationfailed") throw new PrintError("REJECTED", "prodigi", `Prodigi refused the order: ${failures(body)}`, body);
      if (status !== 200 && status !== 201) throw new PrintError("OUTCOME_UNKNOWN", "prodigi", `Prodigi answered HTTP ${status} to create order`, body);
      const raw = (body as { order?: { id?: string } })?.order;
      if (outcome === "onhold") return { kind: "on-hold", vendorOrderId: String(raw?.id ?? "") };
      if (!raw?.id) throw new PrintError("OUTCOME_UNKNOWN", "prodigi", `Prodigi answered ${outcome || "without an outcome"} but no order`, body);
      const parsed = parseOrder(raw);
      if (outcome === "alreadyexists") return { kind: "already-exists", order: parsed };
      if (outcome === "created" || outcome === "createdwithissues") return { kind: "created", order: parsed, withIssues: outcome === "createdwithissues" };
      throw new PrintError("OUTCOME_UNKNOWN", "prodigi", `unexpected create outcome ${outcome}`, body);
    },

    async getOrder(vendorOrderId) {
      const { status, body } = await read(`/orders/${encodeURIComponent(vendorOrderId)}`);
      if (status === 404) throw new PrintError("NOT_FOUND", "prodigi", `Prodigi has no order ${vendorOrderId} (or it is paused)`, body);
      expectOk(status, body, "get order");
      return parseOrder((body as { order: unknown }).order);
    },

    async findOrder(orderId) {
      const { status, body } = await read(`/orders?merchantReferences=${encodeURIComponent(orderId)}&top=10`);
      expectOk(status, body, "list orders");
      const orders = ((body as { orders?: Array<{ merchantReference?: string }> }).orders ?? []).filter((o) => o.merchantReference === orderId);
      if (orders.length > 1) throw new PrintError("REJECTED", "prodigi", `Prodigi has ${orders.length} orders for ${orderId}; resolve by hand`, body);
      return orders[0] ? parseOrder(orders[0]) : null;
    },

    async cancelOrder(vendorOrderId): Promise<CancelOutcome> {
      const { status, body } = await send(
        config.fetch,
        "prodigi",
        url(`/orders/${encodeURIComponent(vendorOrderId)}/actions/cancel`),
        { method: "POST", headers, body: "" },
        { consequential: true, timeoutMs },
      );
      if (status === 404) throw new PrintError("NOT_FOUND", "prodigi", `Prodigi has no order ${vendorOrderId}`, body);
      const outcome = lower((body as { outcome?: unknown })?.outcome);
      if (outcome === "cancelled") return "cancelled";
      if (outcome === "actionnotavailable") return "not-cancellable";
      if (outcome === "failedtocancel") return "failed";
      throw new PrintError("OUTCOME_UNKNOWN", "prodigi", `unexpected cancel outcome ${outcome || status}`, body);
    },
  };
}

function expectOk(status: number, body: unknown, what: string): void {
  if (status !== 200) throw new PrintError("UNAVAILABLE", "prodigi", `Prodigi ${what} answered HTTP ${status}`, body);
}

function failures(body: unknown): string {
  const f = (body as { failures?: Record<string, Array<{ code?: string }>> })?.failures;
  if (!f) return "validation failed";
  return Object.entries(f)
    .map(([field, list]) => `${field}: ${list.map((x) => x.code).join(", ")}`)
    .join("; ");
}

export function orderPayload(order: SubmitOrder) {
  return {
    merchantReference: order.orderId,
    idempotencyKey: order.orderId,
    shippingMethod: order.shippingMethod,
    recipient: order.recipient,
    items: [
      {
        merchantReference: order.orderId,
        sku: order.item.sku,
        copies: order.item.copies,
        // We send a file already cut to the print area's shape, so fill and fit agree; fill avoids a white sliver from rounding.
        sizing: "fillPrintArea",
        attributes: order.item.attributes,
        ...(order.recipientCost ? { recipientCost: { amount: (order.recipientCost.amount / 100).toFixed(2), currency: order.recipientCost.currency } } : {}),
        assets: [{ printArea: "default", url: order.assetUrl, ...(order.assetMd5 ? { md5Hash: order.assetMd5 } : {}) }],
      },
    ],
    // No customer details here: metadata is for our reference only.
    metadata: { source: "color-anything" },
  };
}

export function parseProduct(raw: unknown, attributes: Record<string, string>): ProductDetails {
  const p = raw as {
    sku: string;
    description?: string;
    productDimensions?: { width: number; height: number; units?: string };
    attributes?: Record<string, string[]>;
    printAreas?: Record<string, { required?: boolean }>;
    variants?: Array<{ attributes?: Record<string, string>; shipsTo?: string[]; printAreaSizes?: Record<string, { horizontalResolution: number; verticalResolution: number }> }>;
  };
  if (!p?.sku) throw new PrintError("UNAVAILABLE", "prodigi", "product details without a sku", raw);
  const dims = p.productDimensions;
  const perInch = dims?.units === "cm" ? 2.54 : dims?.units === "mm" ? 25.4 : 1;
  const inches = (v: number | undefined) => Math.round(((v ?? 0) / perInch) * 1000) / 1000;
  const want = Object.entries(attributes);
  // An attribute with a choice must be chosen: Prodigi refuses the item otherwise (MissingRequiredAttributes, seen in
  // the sandbox for GLOBAL-MET-*'s `finish`). Single-valued attributes may be left out (sandbox: GLOBAL-FAP-* with {}).
  const unchosen = Object.entries(p.attributes ?? {}).some(([k, values]) => values.length > 1 && !(k in attributes));
  // Prodigi lists the same attributes more than once, one entry per lab, each with its own shipsTo (sandbox:
  // GLOBAL-BLP-11X14 has one entry for Asia-Pacific and Canada and one for everywhere else). All of them count.
  const matches = unchosen ? [] : (p.variants ?? []).filter((v) => want.every(([k, val]) => lower(v.attributes?.[k]) === lower(val)));
  let printAreas: PrintArea[] | null = null;
  if (matches.length) {
    const areas = new Map<string, PrintArea>();
    for (const v of matches)
      for (const [name, size] of Object.entries(v.printAreaSizes ?? {})) {
        const seen = areas.get(name);
        // Where labs differ, judge quality against the most demanding one.
        if (!seen || size.horizontalResolution * size.verticalResolution > seen.width * seen.height)
          areas.set(name, { name, required: p.printAreas?.[name]?.required ?? name === "default", width: size.horizontalResolution, height: size.verticalResolution });
      }
    printAreas = [...areas.values()];
  }
  return {
    sku: p.sku,
    description: p.description ?? p.sku,
    widthIn: inches(dims?.width),
    heightIn: inches(dims?.height),
    attributes: p.attributes ?? {},
    printAreas,
    shipsTo: [...new Set(matches.flatMap((v) => v.shipsTo ?? []))],
  };
}

function parseQuote(raw: unknown, issues: string[]): VendorQuote {
  const q = raw as {
    shipmentMethod: ShippingMethod;
    costSummary: Record<string, { amount: string; currency: string } | undefined>;
    shipments?: Array<{ fulfillmentLocation?: { countryCode?: string } }>;
  };
  const c = q.costSummary;
  const m = (x: { amount: string; currency: string } | undefined, currency: string): Money => (x ? parseMoney(x.amount, x.currency) : parseMoney("0", currency));
  const currency = c.totalCost?.currency ?? c.items?.currency ?? "USD";
  const items = m(c.items, currency);
  const shipping = m(c.shipping, currency);
  const tax = m(c.totalTax, currency);
  // totalCost is authoritative (it includes branding inserts and tax); we never rebuild it from the parts.
  if (!c.totalCost) throw new PrintError("UNAVAILABLE", "prodigi", "quote without totalCost", raw);
  const total = m(c.totalCost, currency);
  return { shippingMethod: q.shipmentMethod, items, shipping, tax, total, issues, fulfillmentCountry: q.shipments?.[0]?.fulfillmentLocation?.countryCode ?? null };
}

export function parseOrder(raw: unknown): VendorOrder {
  const o = raw as {
    id: string;
    status?: { stage?: string; details?: Record<string, string>; issues?: Array<{ errorCode?: string; description?: string }> };
    shipments?: Array<{ status?: string; carrier?: { name?: string; service?: string } | string; dispatchDate?: string; tracking?: { number?: string; url?: string } }>;
    charges?: Array<{ chargeType?: string; totalCost?: { amount: string; currency: string } }>;
  };
  const stage = lower(o.status?.stage);
  const details = o.status?.details ?? {};
  const shipments: Shipment[] = (o.shipments ?? []).map((s) => ({
    carrier: typeof s.carrier === "string" ? s.carrier : (s.carrier?.name ?? null),
    trackingNumber: s.tracking?.number ?? null,
    trackingUrl: s.tracking?.url ?? null,
    dispatchedAt: s.dispatchDate ?? null,
    status: lower(s.status) === "shipped" ? "shipped" : lower(s.status) === "cancelled" ? "cancelled" : "processing",
  }));
  const issues = (o.status?.issues ?? []).map((i) => `${i.errorCode ?? "issue"}${i.description ? `: ${i.description}` : ""}`);
  const anyError = Object.values(details).some((v) => lower(v) === "error");
  let vstage: VendorStage;
  if (stage === "cancelled") vstage = "cancelled";
  else if (stage === "complete") vstage = "complete";
  else if (anyError) vstage = "problem";
  else if (shipments.some((s) => s.status === "shipped") || lower(details.shipping) === "complete") vstage = "shipped";
  else if (["inprogress", "complete"].includes(lower(details.inProduction))) vstage = "in_production";
  else vstage = "received";
  const charges = (o.charges ?? []).filter((c) => c.totalCost);
  const charged = charges.length ? add(...charges.map((c) => parseMoney(c.totalCost!.amount, c.totalCost!.currency))) : null;
  return { vendorOrderId: o.id, stage: vstage, assetsDownloaded: lower(details.downloadAssets) === "complete", shipments, issues, charged };
}

export type { ItemSpec };
