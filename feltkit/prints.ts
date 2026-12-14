/**
 * Print orders: a person turns their own photo, or their finished picture, into a physical print, pays once, and the
 * vendor makes and ships it. Color Anything holds no stock and ships nothing.
 *
 * Who owns what:
 * - This module (FeltDB, `printOrders`) owns the ORDER: its state, every state change (`printEvents`, append-only),
 *   what was quoted and charged. Customer address and card never land here: Stripe holds them, and the address is read
 *   from Stripe only at the moment the order is sent to the vendor.
 * - Stripe owns whether the customer PAID (read from the Checkout Session, never assumed).
 * - The vendor owns whether the print EXISTS and where it is (read from the vendor's order, never assumed).
 *
 * No account: each order has a token, HMAC(PRINT_ORDER_SECRET, order id), returned once by `start` and sent by the app
 * with every call. Nothing token-related is stored, so a database read reveals no tokens. The app keeps its own list
 * of orders on the device.
 *
 * Integrity rules:
 * - No payment without a prepared, checked print file and a fresh vendor quote with an acceptable margin.
 * - No vendor order without a confirmed payment (Stripe says paid).
 * - One vendor order per order: the vendor's idempotency key is our order id, the state machine allows one submitter
 *   at a time (`paid → submitting` is a compare-and-set), and an unanswered submission is settled by looking the
 *   order up at the vendor before anything is sent again.
 * - Every payment ends in an order, a refund, or `needs_attention` for a person: no path drops a paid order.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { fail, s, type Doc } from "@feltdb/feltkit";
import { app } from "./app.js";
import { api } from "./_generated/api.js";
import { CATEGORIES, GROUPS, SELL_TO, STORE_CURRENCY, VARIANTS, layoutOf, sourcesFor, turnableOf, variantById, type Variant } from "../shared/print/catalog.js";
import { formatMoney, money } from "../shared/print/money.js";
import { canTransition, chooseOffer, chooseShipping, customerStatus, whatsNext, isTerminal, type Offer, type OrderState } from "../shared/print/orders.js";
import { price, type PriceBreakdown } from "../shared/print/pricing.js";
import { PrintError, isPrintError, type PrintArea, type PrintProvider, type ProductDetails, type ShippingMethod, type VendorOrder, type VendorQuote } from "../shared/print/provider.js";
import { areaInches, assess, copiesFor, pictureTarget, type Assessment, type PrintTarget, type SourceKind } from "../shared/print/quality.js";
import { adaptFetch, readConfig, type PrintConfig } from "./print/config.js";
import { inspectPhoto, preparePhoto, PHOTO_MAX_BYTES } from "./print/photo.js";
import { BUNDLE_MAX_BYTES, openBundle, pageCrop, pageSize, renderPng } from "./print/render.js";
import { keys, presign, UPLOAD_SECONDS, VENDOR_SECONDS } from "./print/storage.js";

const STATES = [
  "draft",
  "awaiting_payment",
  "paid",
  "submitting",
  "submit_unknown",
  "submitted",
  "in_production",
  "shipped",
  "complete",
  "abandoned",
  "expired",
  "cancelled",
  "fulfillment_failed",
  "refunded",
  "needs_attention",
] as const satisfies readonly OrderState[];

const Shipment = s.object({
  carrier: s.nullable(s.string()),
  trackingNumber: s.nullable(s.string()),
  trackingUrl: s.nullable(s.string()),
  dispatchedAt: s.nullable(s.string()),
  status: s.enum(["processing", "shipped", "cancelled"]),
});

export const printOrders = app.collection(
  "printOrders",
  {
    /** The app's key for "start this order", so a double tap or a retried request makes one order, not two. */
    clientKey: s.string({ minLength: 16, maxLength: 80 }),
    state: s.enum(STATES),
    mode: s.enum(["test", "live"]),
    variantId: s.string(),
    provider: s.enum(["prodigi", "faa"]),
    sku: s.string(),
    attributes: s.record(s.string()),
    source: s.enum(["photo", "artwork"]),
    contentType: s.string(),
    countryCode: s.string({ minLength: 2, maxLength: 2 }),
    shippingMethod: s.string(),
    acknowledgedLowQuality: s.boolean(),
    qualityLevel: s.optional(s.string()),
    ppi: s.optional(s.integer()),
    printKey: s.optional(s.string()),
    printMd5: s.optional(s.string()),
    printWidth: s.optional(s.integer()),
    printHeight: s.optional(s.integer()),
    sourceDeleted: s.boolean(),
    printDeleted: s.boolean(),
    /** Prices, minor units of `currency`, fixed when checkout is created. */
    currency: s.string(),
    itemAmount: s.optional(s.integer()),
    shippingAmount: s.optional(s.integer()),
    subtotalAmount: s.optional(s.integer()),
    vendorCostAmount: s.optional(s.integer()),
    feeEstimateAmount: s.optional(s.integer()),
    marginAmount: s.optional(s.integer()),
    checkoutExpiresAt: s.optional(s.integer()),
    stripeSessionId: s.optional(s.string()),
    checkoutUrl: s.optional(s.string()),
    paymentIntent: s.optional(s.string()),
    amountPaid: s.optional(s.integer()),
    vendorOrderId: s.optional(s.string()),
    vendorChargedAmount: s.optional(s.integer()),
    shipments: s.array(Shipment),
    refundId: s.optional(s.string()),
    submitAttempts: s.integer({ minimum: 0 }),
    lastError: s.optional(s.string()),
    createdAt: s.number(),
    updatedAt: s.number(),
  },
  { unique: [["clientKey"]], description: "Print orders. No customer address or card: those stay with Stripe." },
);

/** Every state change, never rewritten: the order's evidence trail. */
export const printEvents = app.collection("printEvents", {
  orderId: s.string(),
  at: s.number(),
  from: s.string(),
  to: s.string(),
  note: s.string({ maxLength: 2000 }),
});

type OrderRecord = Doc<typeof printOrders.shape>;

/** The order's access token. Null when the server has no secret (then no order can be read: fail closed). */
function orderToken(orderId: string): string | null {
  const secret = process.env.PRINT_ORDER_SECRET;
  if (!secret || secret.length < 32) return null;
  return createHmac("sha256", secret).update(`print-order:${orderId}`, "utf8").digest("base64url");
}

function tokenMatches(orderId: string, token: string): boolean {
  const expected = orderToken(orderId);
  if (!expected) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A retried `start` (the first answer was lost) gets the same order back only briefly, and only before checkout. */
const REPLAY_MS = 10 * 60_000;

const DRAFT_TTL_MS = 2 * 3600_000;
const CHECKOUT_MINUTES = 60;
const SUBMIT_STALE_MS = 2 * 60_000;

// ---------------------------------------------------------------- internal state functions (no surface)

/** Moves an order from one of `from` to `to` (or patches it in place when to === its state). Compare-and-set. */
export const move = app.mutation({
  access: "public",
  visibility: "internal",
  args: { orderId: s.string(), from: s.array(s.string()), to: s.string(), patch: s.string(), note: s.string() },
  handler: async (ctx, { orderId, from, to, patch, note }) => {
    const order = await ctx.db.get(printOrders, orderId);
    if (!order) return fail("NOT_FOUND", "There is no such order.");
    if (!from.includes(order.state)) return { ok: false as const, state: order.state as string };
    const next = to as OrderState;
    if (next !== order.state && !canTransition(order.state, next)) return fail("FAILED_PRECONDITION", `an order cannot go from ${order.state} to ${next}`);
    const fields = JSON.parse(patch) as Partial<OrderRecord>;
    const now = Date.now();
    await ctx.db.patch(printOrders, orderId, { ...fields, state: next, updatedAt: now });
    if (next !== order.state || note) await ctx.db.insert(printEvents, { orderId, at: now, from: order.state, to: next, note: note.slice(0, 2000) });
    return { ok: true as const, state: next as string };
  },
});

export const create = app.mutation({
  access: "public",
  visibility: "internal",
  args: { record: s.string() },
  handler: async (ctx, { record }) => {
    const value = JSON.parse(record) as Omit<OrderRecord, "id" | "__version">;
    const existing = await ctx.db.find(printOrders, { clientKey: value.clientKey });
    if (existing[0]) {
      const o = existing[0];
      if (o.state !== "draft" || value.createdAt - o.createdAt > REPLAY_MS || o.variantId !== value.variantId || o.source !== value.source) return fail("CONFLICT", "This order key is already in use.");
      return { orderId: o.id, existing: true };
    }
    const orderId = await ctx.db.insert(printOrders, value);
    await ctx.db.insert(printEvents, { orderId, at: value.createdAt, from: "", to: "draft", note: `${value.source} as ${value.variantId} to ${value.countryCode}` });
    return { orderId, existing: false };
  },
});

export const record = app.query({
  access: "public",
  visibility: "internal",
  args: { orderId: s.string() },
  handler: async (ctx, { orderId }) => ctx.db.get(printOrders, orderId),
});

export const open = app.query({
  access: "public",
  visibility: "internal",
  args: {},
  handler: async (ctx) => (await ctx.db.find(printOrders, {})).filter((o) => !isTerminal(o.state)).map((o) => o.id),
});

export const events = app.query({
  access: "prints.operate",
  args: { orderId: s.string() },
  handler: async (ctx, { orderId }) => ctx.db.find(printEvents, { orderId }, { orderBy: [{ field: "at", direction: "asc" }] }),
});

// ---------------------------------------------------------------- helpers

type ActionCtx = Parameters<Parameters<typeof app.action>[0]["handler"]>[0];

function configOrFail(ctx: ActionCtx): PrintConfig {
  const result = readConfig(process.env, adaptFetch(ctx.fetch as never));
  if (!result.ok) return fail("FAILED_PRECONDITION", "Print ordering isn't available right now.", { reason: result.problem });
  return result.config;
}

async function load(ctx: ActionCtx, orderId: string, token: string): Promise<OrderRecord> {
  const order = (await ctx.runQuery(api.prints.record, { orderId })) as OrderRecord | null;
  if (!order || !tokenMatches(order.id, token)) return fail("NOT_FOUND", "There is no such order.");
  return order;
}

async function moveOrder(ctx: ActionCtx, order: OrderRecord, from: OrderState[], to: OrderState, patch: Partial<OrderRecord>, note = ""): Promise<OrderRecord | null> {
  const r = (await ctx.runMutation(api.prints.move, { orderId: order.id, from, to, patch: JSON.stringify(patch), note })) as { ok: boolean };
  if (!r.ok) return null;
  return (await ctx.runQuery(api.prints.record, { orderId: order.id })) as OrderRecord;
}

const productCache = new Map<string, { at: number; details: ProductDetails }>();

async function productDetails(provider: PrintProvider, sku: string, attributes: Record<string, string>): Promise<ProductDetails> {
  const key = `${provider.id}:${sku}:${JSON.stringify(attributes)}`;
  const hit = productCache.get(key);
  if (hit && Date.now() - hit.at < 3600_000) return hit.details;
  const details = await provider.productDetails(sku, attributes);
  productCache.set(key, { at: Date.now(), details });
  return details;
}

/** The print area we fill and the target one copy of the picture fills there; or why this product can't take it. */
function printArea(details: ProductDetails, attributes: Record<string, string>, variant: Variant): { area: PrintArea; target: PrintTarget; copies: number } | string {
  for (const [name, value] of Object.entries(attributes)) {
    const allowed = details.attributes[name];
    if (allowed && !allowed.some((a) => a.toLowerCase() === value.toLowerCase())) return `attribute ${name}=${value} is not one of ${allowed.join(", ")}`;
  }
  if (!details.printAreas) return `no variant of ${details.sku} matches ${JSON.stringify(attributes)}`;
  const others = details.printAreas.filter((a) => a.required && a.name !== "default");
  if (others.length) return `${details.sku} also needs print areas ${others.map((a) => a.name).join(", ")}`;
  const area = details.printAreas.find((a) => a.name === "default");
  if (!area) return `${details.sku} has no default print area`;
  const layout = layoutOf(variant);
  const product = details.widthIn > 0 && details.heightIn > 0 ? { width: details.widthIn, height: details.heightIn } : { width: variant.shortIn, height: variant.longIn };
  const inches = areaInches(area, product, layout);
  if (!inches) return `${details.sku}'s print area (${area.width}×${area.height}) does not fit the ${layout} layout on a ${product.width}×${product.height} in product`;
  return { area, target: pictureTarget(area, inches, layout, turnableOf(variant)), copies: copiesFor(layout) };
}

function pickQuote(quotes: VendorQuote[], method?: string, destination?: string): VendorQuote | null {
  if (method) return quotes.find((q) => q.shippingMethod === method) ?? null;
  return chooseShipping(quotes, destination ?? "");
}

interface ProviderOffer extends Offer {
  sku: string;
  attributes: Record<string, string>;
  shippingMethod: ShippingMethod;
  assessment: Assessment;
  area: PrintArea;
}

/** What each configured vendor offers for this variant, source and country; and why not, where it doesn't. */
async function offersFor(config: PrintConfig, variant: Variant, kind: SourceKind, source: { width: number; height: number }, countryCode: string) {
  const offers: ProviderOffer[] = [];
  const unavailable: Array<{ provider: string; reason: string }> = [];
  for (const product of sourcesFor(variant, countryCode)) {
    const provider = config.providers[product.provider];
    if (!provider) {
      unavailable.push({ provider: product.provider, reason: "not configured" });
      continue;
    }
    try {
      const details = await productDetails(provider, product.sku, product.attributes);
      const fit = printArea(details, product.attributes, variant);
      if (typeof fit === "string") throw new PrintError("REJECTED", provider.id, fit);
      const area = fit.area;
      if (details.shipsTo.length && !details.shipsTo.includes(countryCode)) throw new PrintError("REJECTED", provider.id, `${product.sku} does not ship to ${countryCode}`);
      const assessment = assess(kind, source, fit.target);
      const quote = pickQuote(await provider.quote({ sku: product.sku, copies: 1, attributes: product.attributes }, countryCode, STORE_CURRENCY), undefined, countryCode);
      if (!quote) throw new PrintError("REJECTED", provider.id, `no shipping method to ${countryCode}`);
      const breakdown = price(money(variant.retailUsd, STORE_CURRENCY), quote, config.policy);
      offers.push({
        provider: provider.id,
        quality: assessment.level,
        orderable: assessment.orderable,
        price: breakdown,
        productionDays: variant.productionDays,
        sku: product.sku,
        attributes: product.attributes,
        shippingMethod: quote.shippingMethod,
        assessment,
        area,
      });
    } catch (e) {
      unavailable.push({ provider: product.provider, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return { chosen: chooseOffer(offers) as ProviderOffer | null, offers, unavailable };
}

/** An error message fit for a log or the order record: a URL's query (a presigned signature) is cut off. */
const safeMessage = (e: unknown): string => String(e instanceof Error ? e.message : e).replace(/\?[^\s"']*/g, "?…").slice(0, 300);

/**
 * The customer never sees a vendor's, Stripe's or storage's own error (names, HTTP codes, credentials): those are
 * logged for us and the customer gets a plain message. Messages this file writes for customers (`fail(...)`, which carry
 * a FeltKit code) pass through unchanged.
 */
function customerSafe<C, A, R>(what: string, handler: (ctx: C, args: A) => Promise<R>): (ctx: C, args: A) => Promise<R> {
  return async (ctx, args) => {
    try {
      return await handler(ctx, args);
    } catch (e) {
      if (!isPrintError(e) && e && typeof e === "object" && "code" in e) throw e;
      console.warn(`[prints] ${what} failed: ${safeMessage(e)}`);
      return fail("UNAVAILABLE", "Printing isn't available right now. Please try again later. You haven't been charged.");
    }
  };
}

const storageUrl = (config: PrintConfig, method: "GET" | "PUT" | "DELETE" | "HEAD", key: string, seconds: number, headers: Record<string, string> = {}) =>
  presign(config.storage, method, key, seconds, new Date(), headers);

async function storageGet(config: PrintConfig, key: string, maxBytes: number): Promise<Uint8Array | null> {
  // ctx.fetch accepts maxResponseBytes per request; plain fetch ignores it.
  const res = await (config.fetch as unknown as (u: string, i: Record<string, unknown>) => Promise<{ status: number; arrayBuffer?: () => Promise<ArrayBuffer>; text(): Promise<string> }>)(
    storageUrl(config, "GET", key, 300),
    { method: "GET", maxResponseBytes: maxBytes },
  );
  if (res.status === 404) return null;
  if (res.status !== 200) throw new PrintError("UNAVAILABLE", "storage", `storage answered HTTP ${res.status}`);
  return new Uint8Array(await rawBody(res));
}

async function storagePut(config: PrintConfig, key: string, bytes: Uint8Array, contentType: string): Promise<void> {
  const res = await config.fetch(storageUrl(config, "PUT", key, 300, { "content-type": contentType }), { method: "PUT", headers: { "content-type": contentType }, body: bytes });
  if (res.status !== 200) throw new PrintError("UNAVAILABLE", "storage", `storage refused the print file (HTTP ${res.status})`);
}

async function storageDelete(config: PrintConfig, key: string): Promise<void> {
  const res = await config.fetch(storageUrl(config, "DELETE", key, 300), { method: "DELETE" });
  if (res.status !== 204 && res.status !== 200 && res.status !== 404) throw new PrintError("UNAVAILABLE", "storage", `storage could not delete (HTTP ${res.status})`);
}

/** The adapters' Fetch exposes text(); FeltKit's Response also has arrayBuffer(), which binary reads need. */
async function rawBody(res: { arrayBuffer?: () => Promise<ArrayBuffer>; text(): Promise<string> }): Promise<ArrayBuffer> {
  if (res.arrayBuffer) return res.arrayBuffer();
  return new TextEncoder().encode(await res.text()).buffer as ArrayBuffer;
}

/** Deletes whatever of this order's files are no longer needed. Never fails the caller. */
async function cleanup(ctx: ActionCtx, config: PrintConfig, order: OrderRecord, everything: boolean): Promise<void> {
  const patch: Partial<OrderRecord> = {};
  try {
    if (!order.sourceDeleted) {
      await storageDelete(config, keys.source(order.id));
      patch.sourceDeleted = true;
    }
    if (order.printKey && !order.printDeleted && everything) {
      await storageDelete(config, order.printKey);
      patch.printDeleted = true;
    }
  } catch {
    // Left for the next pass and the bucket's lifecycle rule.
  }
  if (Object.keys(patch).length) await moveOrder(ctx, order, [order.state], order.state, patch);
}

type OrderView = ReturnType<typeof view>;

function view(order: OrderRecord) {
  const status = customerStatus(order.state);
  const variant = variantById(order.variantId);
  const category = CATEGORIES.find((c) => c.id === variant?.category);
  return {
    orderId: order.id,
    state: order.state as string,
    title: status.title,
    detail: status.detail,
    product: variant ? `${category?.title ?? "Print"}, ${variant.label}${variant.detail ? `, ${variant.detail}` : ""}` : order.variantId,
    source: order.source as string,
    total: order.amountPaid !== undefined ? formatMoney(money(order.amountPaid, order.currency)) : order.subtotalAmount !== undefined ? formatMoney(money(order.subtotalAmount, order.currency)) : null,
    test: order.mode === "test",
    checkoutUrl: order.state === "awaiting_payment" ? (order.checkoutUrl ?? null) : null,
    shipments: order.shipments.map((s) => ({ carrier: s.carrier, trackingNumber: s.trackingNumber, trackingUrl: s.trackingUrl, status: s.status })),
    canCancel: ["draft", "awaiting_payment", "paid", "submitted"].includes(order.state),
    next: whatsNext(order.state, variant?.productionDays ?? null, order.shipments.some((s) => !!s.trackingNumber)),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

const View = s.object({
  orderId: s.string(),
  state: s.string(),
  title: s.string(),
  detail: s.string(),
  product: s.string(),
  source: s.string(),
  total: s.nullable(s.string()),
  test: s.boolean(),
  checkoutUrl: s.nullable(s.string()),
  shipments: s.array(s.object({ carrier: s.nullable(s.string()), trackingNumber: s.nullable(s.string()), trackingUrl: s.nullable(s.string()), status: s.string() })),
  canCancel: s.boolean(),
  next: s.nullable(s.string()),
  createdAt: s.number(),
  updatedAt: s.number(),
});

// ---------------------------------------------------------------- the order's progress (shared by refresh, cancel, reconcile)

function applyVendor(order: OrderRecord, v: VendorOrder): { to: OrderState; patch: Partial<OrderRecord>; note: string } {
  const patch: Partial<OrderRecord> = { vendorOrderId: v.vendorOrderId, shipments: v.shipments };
  if (v.charged) patch.vendorChargedAmount = v.charged.amount;
  const note = v.issues.length ? `vendor issues: ${v.issues.join("; ")}` : "";
  const to: OrderState =
    v.stage === "cancelled" ? "cancelled" : v.stage === "complete" ? "complete" : v.stage === "shipped" ? "shipped" : v.stage === "in_production" ? "in_production" : v.stage === "problem" ? "needs_attention" : order.state;
  return { to: canTransition(order.state, to) || to === order.state ? to : order.state, patch, note };
}

/** Sends the paid order to the vendor. Only the caller that won `paid|submit_unknown → submitting` gets here. */
async function submit(ctx: ActionCtx, config: PrintConfig, order: OrderRecord): Promise<OrderRecord> {
  const provider = config.providers[order.provider];
  const fallback = (await ctx.runQuery(api.prints.record, { orderId: order.id })) as OrderRecord;
  if (!provider || !order.printKey || !order.stripeSessionId) {
    return (await moveOrder(ctx, order, ["submitting"], "submit_unknown", { lastError: "missing provider, print file or checkout" }, "cannot submit")) ?? fallback;
  }
  let session;
  try {
    session = await config.stripe.getCheckout(order.stripeSessionId);
  } catch (e) {
    return (await moveOrder(ctx, order, ["submitting"], "submit_unknown", { lastError: safeMessage(e) }, "could not read the address from Stripe; nothing sent")) ?? fallback;
  }
  if (!session.recipient) {
    return (await moveOrder(ctx, order, ["submitting"], "submit_unknown", { lastError: "Stripe has no shipping address for this session" }, "no address")) ?? fallback;
  }
  try {
    const outcome = await provider.submitOrder({
      orderId: order.id,
      shippingMethod: order.shippingMethod as ShippingMethod,
      recipient: session.recipient,
      item: { sku: order.sku, copies: 1, attributes: order.attributes },
      assetUrl: storageUrl(config, "GET", order.printKey, VENDOR_SECONDS),
      assetMd5: order.printMd5,
      recipientCost: order.itemAmount !== undefined ? money(order.itemAmount, order.currency) : undefined,
    });
    if (outcome.kind === "on-hold") {
      return (await moveOrder(ctx, order, ["submitting"], "submitted", { vendorOrderId: outcome.vendorOrderId, lastError: "" }, "vendor accepted the order on hold")) ?? fallback;
    }
    const { patch, note } = applyVendor(order, outcome.order);
    const how = outcome.kind === "already-exists" ? "vendor already had this order (idempotent replay)" : outcome.withIssues ? "vendor created the order with issues" : "vendor created the order";
    return (await moveOrder(ctx, order, ["submitting"], "submitted", { ...patch, lastError: "" }, [how, note].filter(Boolean).join("; "))) ?? fallback;
  } catch (e) {
    if (isPrintError(e, "REJECTED")) {
      return (await moveOrder(ctx, order, ["submitting"], "fulfillment_failed", { lastError: safeMessage(e) }, "vendor refused the order")) ?? fallback;
    }
    // Unknown, unavailable or auth: maybe created. The next pass looks it up before sending anything again.
    return (await moveOrder(ctx, order, ["submitting"], "submit_unknown", { lastError: safeMessage(e) }, `submission outcome unknown (${isPrintError(e) ? e.code : "error"})`)) ?? fallback;
  }
}

async function refund(ctx: ActionCtx, config: PrintConfig, order: OrderRecord, from: OrderState[]): Promise<OrderRecord> {
  const current = (await ctx.runQuery(api.prints.record, { orderId: order.id })) as OrderRecord;
  if (!order.paymentIntent) return (await moveOrder(ctx, order, from, "needs_attention", { lastError: "no payment to refund" }, "refund needed but no payment intent")) ?? current;
  try {
    const r = await config.stripe.refund(order.paymentIntent, order.id);
    return (await moveOrder(ctx, order, from, "refunded", { refundId: r.id, lastError: "" }, `refund ${r.id} ${r.status}`)) ?? current;
  } catch (e) {
    return (await moveOrder(ctx, order, from, "needs_attention", { lastError: safeMessage(e) }, "refund failed")) ?? current;
  }
}

/**
 * Moves an order forward as far as the facts allow: reads Stripe for payment, the vendor for production and
 * shipping. Safe to run any number of times, from any number of callers.
 */
async function advance(ctx: ActionCtx, config: PrintConfig, start: OrderRecord): Promise<OrderRecord> {
  let order = start;
  for (let step = 0; step < 8; step++) {
    const before = `${order.state}:${order.__version}`;
    const now = Date.now();
    switch (order.state) {
      case "draft":
        if (now - order.createdAt > DRAFT_TTL_MS) {
          order = (await moveOrder(ctx, order, ["draft"], "abandoned", {}, "checkout never started")) ?? order;
          await cleanup(ctx, config, order, true);
        }
        break;
      case "awaiting_payment": {
        if (!order.stripeSessionId) break;
        const session = await config.stripe.getCheckout(order.stripeSessionId);
        if (session.paymentStatus === "paid" || session.paymentStatus === "no_payment_required") {
          if (session.amountTotal === null || session.amountTotal < (order.subtotalAmount ?? 0) || (session.currency && session.currency !== order.currency)) {
            order = (await moveOrder(ctx, order, ["awaiting_payment"], "needs_attention", { paymentIntent: session.paymentIntent ?? undefined, lastError: "amount paid does not match the order" }, `paid ${session.amountTotal} ${session.currency}`)) ?? order;
            break;
          }
          order = (await moveOrder(ctx, order, ["awaiting_payment"], "paid", { paymentIntent: session.paymentIntent ?? undefined, amountPaid: session.amountTotal }, `Stripe session ${session.id} paid`)) ?? order;
        } else if (session.status === "expired") {
          order = (await moveOrder(ctx, order, ["awaiting_payment"], "expired", {}, "checkout expired unpaid")) ?? order;
          await cleanup(ctx, config, order, true);
        }
        break;
      }
      case "paid": {
        const claimed = await moveOrder(ctx, order, ["paid"], "submitting", { submitAttempts: order.submitAttempts + 1 }, "sending to the vendor");
        order = claimed ? await submit(ctx, config, claimed) : ((await ctx.runQuery(api.prints.record, { orderId: order.id })) as OrderRecord);
        break;
      }
      case "submitting":
        // Another caller is sending it, or one crashed mid-send. Only once it is clearly stale is it treated as unknown.
        if (now - order.updatedAt > SUBMIT_STALE_MS) order = (await moveOrder(ctx, order, ["submitting"], "submit_unknown", {}, "submission went quiet")) ?? order;
        break;
      case "submit_unknown": {
        const provider = config.providers[order.provider];
        if (!provider) break;
        let found: VendorOrder | null;
        try {
          found = await provider.findOrder(order.id);
        } catch {
          break; // can't settle it now; never resend without settling
        }
        if (found) {
          const { patch, note } = applyVendor(order, found);
          order = (await moveOrder(ctx, order, ["submit_unknown"], "submitted", { ...patch, lastError: "" }, ["found at the vendor", note].filter(Boolean).join("; "))) ?? order;
        } else if (order.submitAttempts >= 5) {
          order = (await moveOrder(ctx, order, ["submit_unknown"], "fulfillment_failed", {}, "not at the vendor after 5 attempts")) ?? order;
        } else {
          const claimed = await moveOrder(ctx, order, ["submit_unknown"], "submitting", { submitAttempts: order.submitAttempts + 1 }, "not at the vendor; sending again with the same idempotency key");
          order = claimed ? await submit(ctx, config, claimed) : order;
        }
        break;
      }
      case "submitted":
      case "in_production":
      case "shipped": {
        const provider = config.providers[order.provider];
        if (!provider || !order.vendorOrderId) break;
        let v: VendorOrder;
        try {
          v = await provider.getOrder(order.vendorOrderId);
        } catch {
          break; // on hold (404 while paused) or unreachable: try again next time
        }
        const { to, patch, note } = applyVendor(order, v);
        const changed = to !== order.state || JSON.stringify(patch.shipments) !== JSON.stringify(order.shipments);
        if (changed || note) order = (await moveOrder(ctx, order, [order.state], to, patch, note)) ?? order;
        if (v.assetsDownloaded && !order.printDeleted) await cleanup(ctx, config, order, true);
        break;
      }
      case "cancelled":
      case "fulfillment_failed":
        order = await refund(ctx, config, order, [order.state]);
        break;
      default:
        break;
    }
    const fresh = (await ctx.runQuery(api.prints.record, { orderId: order.id })) as OrderRecord;
    order = fresh;
    if (`${order.state}:${order.__version}` === before || isTerminal(order.state)) break;
  }
  return order;
}

// ---------------------------------------------------------------- the app's functions

const QUOTA = [{ per: "function" as const, limit: 600, windowMs: 60_000 }];

/** What can be ordered. Static: no vendor call, no network needed beyond reaching this server. */
export const catalog = app.query({
  access: "public",
  args: {},
  handler: async () => {
    const configured = readConfig(process.env, async () => ({ status: 0, text: async () => "" }));
    return {
      open: configured.ok,
      test: configured.ok ? configured.config.mode === "test" : false,
      groups: GROUPS.map((g) => ({ id: g.id as string, title: g.title })),
      categories: CATEGORIES.map((c) => ({ id: c.id as string, group: c.group as string, title: c.title, blurb: c.blurb, choose: c.choose })),
      variants: VARIANTS.map((v) => ({
        id: v.id,
        category: v.category as string,
        label: v.label,
        detail: v.detail ?? null,
        from: formatMoney(money(v.retailUsd, STORE_CURRENCY)),
        shortIn: v.shortIn,
        longIn: v.longIn,
        // The picture's fixed shape on products that don't turn (width, height in inches); null for wall art.
        shape: turnableOf(v) ? null : (v.shape ?? { width: v.shortIn, height: v.longIn }),
        bothSides: layoutOf(v) === "both-sides",
      })),
      countries: SELL_TO.map((c) => ({ code: c.code, name: c.name })),
    };
  },
});

/** A price and a quality check for one variant, before anything is uploaded. Sizes are re-checked from the real file at checkout. */
export const offer = app.action({
  access: "public",
  quota: QUOTA,
  args: {
    variantId: s.string(),
    countryCode: s.string({ minLength: 2, maxLength: 2 }),
    source: s.enum(["photo", "artwork"]),
    width: s.integer({ minimum: 1 }),
    height: s.integer({ minimum: 1 }),
  },
  handler: customerSafe("offer", async (ctx, { variantId, countryCode, source, width, height }) => {
    const config = configOrFail(ctx);
    const variant = variantById(variantId);
    if (!variant) return fail("NOT_FOUND", "There is no such product.");
    if (!SELL_TO.some((c) => c.code === countryCode)) return fail("INVALID_ARGUMENT", "We can't ship to that country yet.");
    const { chosen, offers, unavailable } = await offersFor(config, variant, source, { width, height }, countryCode);
    if (unavailable.length) console.warn(`[prints] ${variantId} to ${countryCode}: ${unavailable.map((u) => `${u.provider}: ${u.reason}`).join(" | ")}`);
    const best = chosen ?? offers[0] ?? null;
    if (!best) return { available: false, message: "This product isn't available right now.", quality: null, item: null, shipping: null, total: null, productionDays: null, landscape: null, cropLoss: null, needsAcknowledgement: false, taxIncluded: config.automaticTax };
    const a = best.assessment;
    const sellable = chosen !== null;
    return {
      available: sellable,
      message: !a.orderable ? a.message : !best.price.sellable ? "This product isn't available to your country right now." : a.message,
      quality: a.level as string,
      item: formatMoney(best.price.item),
      shipping: formatMoney(best.price.shipping),
      total: formatMoney(best.price.subtotal),
      productionDays: best.productionDays,
      landscape: a.landscape,
      cropLoss: Math.round(a.cropLoss * 1000) / 1000,
      needsAcknowledgement: a.needsAcknowledgement,
      taxIncluded: config.automaticTax,
    };
  }),
});

/** Creates the order and gives the app a one-time place to upload the source. Idempotent on clientKey. */
export const start = app.action({
  access: "public",
  quota: QUOTA,
  args: {
    clientKey: s.string({ minLength: 16, maxLength: 80 }),
    variantId: s.string(),
    countryCode: s.string({ minLength: 2, maxLength: 2 }),
    source: s.enum(["photo", "artwork"]),
    contentType: s.enum(["image/jpeg", "image/png", "application/json"]),
    acknowledgeLowQuality: s.boolean(),
  },
  handler: customerSafe("start", async (ctx, a) => {
    const config = configOrFail(ctx);
    const variant = variantById(a.variantId);
    if (!variant) return fail("NOT_FOUND", "There is no such product.");
    if (!SELL_TO.some((c) => c.code === a.countryCode)) return fail("INVALID_ARGUMENT", "We can't ship to that country yet.");
    if ((a.source === "artwork") !== (a.contentType === "application/json")) return fail("INVALID_ARGUMENT", "A finished picture is uploaded as its shapes; a photo as JPEG or PNG.");
    const product = sourcesFor(variant, a.countryCode).find((p) => config.providers[p.provider]);
    if (!product) return fail("FAILED_PRECONDITION", "This product isn't available to your country right now.");
    const now = Date.now();
    const created = (await ctx.runMutation(api.prints.create, {
      record: JSON.stringify({
        clientKey: a.clientKey,
        state: "draft",
        mode: config.mode,
        variantId: variant.id,
        provider: product.provider,
        sku: product.sku,
        attributes: product.attributes,
        source: a.source,
        contentType: a.contentType,
        countryCode: a.countryCode,
        shippingMethod: "",
        acknowledgedLowQuality: a.acknowledgeLowQuality,
        sourceDeleted: false,
        printDeleted: false,
        currency: STORE_CURRENCY,
        shipments: [],
        submitAttempts: 0,
        createdAt: now,
        updatedAt: now,
      }),
    })) as { orderId: string };
    return {
      orderId: created.orderId,
      token: orderToken(created.orderId)!,
      uploadUrl: storageUrl(config, "PUT", keys.source(created.orderId), UPLOAD_SECONDS, { "content-type": a.contentType }),
      uploadHeaders: { "content-type": a.contentType },
      maxBytes: a.source === "photo" ? PHOTO_MAX_BYTES : BUNDLE_MAX_BYTES,
    };
  }),
});

/**
 * After the upload: prepares the real print file from the uploaded source, checks it, gets a fresh vendor quote, and
 * opens a Stripe Checkout for exactly that price. Running it again returns the same checkout.
 */
export const checkout = app.action({
  access: "public",
  quota: QUOTA,
  args: { orderId: s.string(), token: s.string() },
  handler: customerSafe("checkout", async (ctx, { orderId, token }): Promise<{ checkoutUrl: string; total: string }> => {
    const config = configOrFail(ctx);
    let order = await load(ctx, orderId, token);
    if (order.state === "awaiting_payment" && order.checkoutUrl) return { checkoutUrl: order.checkoutUrl, total: formatMoney(money(order.subtotalAmount ?? 0, order.currency)) };
    if (order.state !== "draft") return fail("FAILED_PRECONDITION", "This order is past checkout.");
    const variant = variantById(order.variantId)!;
    const provider = config.providers[order.provider];
    if (!provider) return fail("FAILED_PRECONDITION", "This product isn't available right now.");

    if (order.checkoutExpiresAt === undefined) {
      // 1. The real source, from storage.
      const bytes = await storageGet(config, keys.source(order.id), order.source === "photo" ? PHOTO_MAX_BYTES : BUNDLE_MAX_BYTES);
      if (!bytes) return fail("FAILED_PRECONDITION", "Your picture hasn't arrived yet. Try again.");

      // 2. The product as the vendor states it today.
      const details = await productDetails(provider, order.sku, order.attributes);
      const fit = printArea(details, order.attributes, variant);
      if (typeof fit === "string") return fail("FAILED_PRECONDITION", "This product isn't available right now.", { reason: fit });
      if (details.shipsTo.length && !details.shipsTo.includes(order.countryCode)) return fail("FAILED_PRECONDITION", "This product doesn't ship to your country.");
      const { target, copies } = fit;

      // 3. The print file, from the real pixels, checked against the real print size.
      let file: { bytes: Uint8Array; type: string; ext: "png" | "jpg"; width: number; height: number };
      let assessment: Assessment;
      try {
        if (order.source === "photo") {
          const info = inspectPhoto(bytes);
          assessment = assess("photo", info.upright, target);
          if (!assessment.orderable) return fail("FAILED_PRECONDITION", assessment.message);
          if (assessment.needsAcknowledgement && !order.acknowledgedLowQuality) return fail("FAILED_PRECONDITION", assessment.message, { needsAcknowledgement: true });
          const prepared = preparePhoto(bytes, assessment.output, copies);
          file = { bytes: prepared.bytes, type: prepared.type, ext: prepared.ext, width: prepared.size.width, height: prepared.size.height };
        } else {
          const { page, bundle } = openBundle(bytes);
          assessment = assess("artwork", pageSize(page), target);
          const png = await renderPng(page, bundle.mono, assessment.output, pageCrop(page, assessment.output), assessment.ppi, undefined, copies);
          file = { bytes: png, type: "image/png", ext: "png", width: assessment.output.width * copies, height: assessment.output.height };
        }
      } catch (e) {
        if (e && typeof e === "object" && "code" in e) throw e;
        return fail("INVALID_ARGUMENT", `We couldn't prepare your picture: ${(e as Error).message}`);
      }
      const printKey = keys.print(order.id, file.ext);
      await storagePut(config, printKey, file.bytes, file.type);
      const printMd5 = createHash("md5").update(file.bytes).digest("hex");

      // 4. A fresh quote and our price for it. Refused if the margin is under the floor.
      const quote = pickQuote(await provider.quote({ sku: order.sku, copies: 1, attributes: order.attributes }, order.countryCode, order.currency), undefined, order.countryCode);
      if (!quote) return fail("FAILED_PRECONDITION", "We can't ship this to your country right now.");
      const breakdown: PriceBreakdown = price(money(variant.retailUsd, order.currency), quote, config.policy);
      if (!breakdown.sellable) {
        console.warn(`[prints] ${order.id} refused: ${breakdown.reason}`);
        return fail("FAILED_PRECONDITION", "This product isn't available to your country right now.");
      }

      // 5. Record everything before asking Stripe, so a retry sends Stripe identical parameters (its idempotency needs that).
      const prepared = await moveOrder(
        ctx,
        order,
        ["draft"],
        "draft",
        {
          printKey,
          printMd5,
          printWidth: file.width,
          printHeight: file.height,
          qualityLevel: assessment.level,
          ppi: assessment.ppi,
          shippingMethod: quote.shippingMethod,
          itemAmount: breakdown.item.amount,
          shippingAmount: breakdown.shipping.amount,
          subtotalAmount: breakdown.subtotal.amount,
          vendorCostAmount: breakdown.vendorCost.amount,
          feeEstimateAmount: breakdown.paymentFeeEstimate.amount,
          marginAmount: breakdown.grossMargin.amount,
          checkoutExpiresAt: Math.floor(Date.now() / 1000) + CHECKOUT_MINUTES * 60,
        },
        `print file ${file.width}×${file.height} (${assessment.level}, ${assessment.ppi} ppi); vendor ${formatMoney(breakdown.vendorCost)}; customer ${formatMoney(breakdown.subtotal)}; gross margin ${formatMoney(breakdown.grossMargin)}`,
      );
      if (!prepared) return fail("CONFLICT", "This order changed while it was being prepared. Try again.");
      order = prepared;
      await cleanup(ctx, config, order, false); // the source is no longer needed
      order = (await ctx.runQuery(api.prints.record, { orderId: order.id })) as OrderRecord;
    }

    // 6. The checkout: same parameters and key on every attempt, so Stripe answers with the same session.
    const category = CATEGORIES.find((c) => c.id === variant.category)!;
    const base = config.returnUrl.replace(/#.*$/, "");
    const session = await config.stripe.createCheckout({
      orderId: order.id,
      item: {
        name: `${category.title}, ${variant.label}`,
        description: `${variant.detail ? `${variant.detail}. ` : ""}${order.source === "photo" ? "Your photo" : "Your Color Anything picture"}, printed and shipped to you.`,
        amount: money(order.itemAmount!, order.currency),
      },
      shipping: money(order.shippingAmount!, order.currency),
      countryCode: order.countryCode,
      successUrl: `${base}#/print/${order.id}/paid`,
      cancelUrl: `${base}#/print/${order.id}/cancelled`,
      automaticTax: config.automaticTax,
      expiresAt: order.checkoutExpiresAt!,
    });
    const moved = await moveOrder(ctx, order, ["draft"], "awaiting_payment", { stripeSessionId: session.id, checkoutUrl: session.url ?? undefined }, `Stripe session ${session.id}`);
    const final: OrderRecord = moved ?? ((await ctx.runQuery(api.prints.record, { orderId: order.id })) as OrderRecord);
    if (!final.checkoutUrl) return fail("UNAVAILABLE", "Checkout isn't ready. Try again.");
    return { checkoutUrl: final.checkoutUrl, total: formatMoney(money(final.subtotalAmount ?? 0, final.currency)) };
  }),
});

/** The customer's view of their order, after bringing it up to date with Stripe and the vendor. */
export const refresh = app.action({
  access: "public",
  quota: QUOTA,
  args: { orderId: s.string(), token: s.string() },
  returns: View,
  handler: async (ctx, { orderId, token }): Promise<OrderView> => {
    const order = await load(ctx, orderId, token);
    const result = readConfig(process.env, adaptFetch(ctx.fetch as never));
    if (!result.ok) return view(order);
    try {
      return view(await advance(ctx, result.config, order));
    } catch (e) {
      console.warn(`[prints] refresh ${orderId}: ${safeMessage(e)}`);
      return view((await ctx.runQuery(api.prints.record, { orderId })) as OrderRecord);
    }
  },
});

export const cancel = app.action({
  access: "public",
  quota: QUOTA,
  args: { orderId: s.string(), token: s.string() },
  handler: customerSafe("cancel", async (ctx, { orderId, token }) => {
    const config = configOrFail(ctx);
    let order = await advance(ctx, config, await load(ctx, orderId, token));
    switch (order.state) {
      case "draft":
        order = (await moveOrder(ctx, order, ["draft"], "abandoned", {}, "cancelled by the customer before checkout")) ?? order;
        await cleanup(ctx, config, order, true);
        return { ok: true, message: "Cancelled. You weren't charged.", order: view(order) };
      case "awaiting_payment": {
        try {
          await config.stripe.expireCheckout(order.stripeSessionId!, order.id);
        } catch {
          // Already paid or already expired: settle from Stripe below.
        }
        order = await advance(ctx, config, order);
        if (order.state === "expired") return { ok: true, message: "Cancelled. You weren't charged.", order: view(order) };
        if (order.state !== "paid" && order.state !== "submitted") return { ok: false, message: "Your order couldn't be cancelled right now.", order: view(order) };
        return cancelPaid(ctx, config, order);
      }
      case "paid":
      case "submitted":
        return cancelPaid(ctx, config, order);
      default:
        return { ok: false, message: order.state === "in_production" || order.state === "shipped" ? "Your print is already being made, so it can't be cancelled." : "This order can't be cancelled.", order: view(order) };
    }
  }),
});

async function cancelPaid(ctx: ActionCtx, config: PrintConfig, order: OrderRecord) {
  if (order.state === "paid") {
    const moved = await moveOrder(ctx, order, ["paid"], "cancelled", {}, "cancelled by the customer before it was sent");
    if (!moved) return { ok: false, message: "Your order is being sent to the printer. Try again in a minute.", order: view(order) };
    const done = await refund(ctx, config, moved, ["cancelled"]);
    return { ok: true, message: "Cancelled. Your refund is on its way.", order: view(done) };
  }
  const provider = config.providers[order.provider];
  if (!provider || !order.vendorOrderId) return { ok: false, message: "This order can't be cancelled right now.", order: view(order) };
  const outcome = await provider.cancelOrder(order.vendorOrderId);
  if (outcome !== "cancelled") {
    const fresh = await advance(ctx, config, order);
    return { ok: false, message: "Your print is already being made, so it can't be cancelled.", order: view(fresh) };
  }
  const moved = (await moveOrder(ctx, order, [order.state], "cancelled", {}, "cancelled at the vendor by the customer")) ?? order;
  const done = await refund(ctx, config, moved, ["cancelled"]);
  await cleanup(ctx, config, done, true);
  return { ok: true, message: "Cancelled. Your refund is on its way.", order: view(done) };
}

/** Operators: bring every open order up to date. Meant to run on a schedule (docs/print-fulfillment/onboarding.md). */
export const reconcile = app.action({
  access: "prints.operate",
  args: {},
  handler: async (ctx) => {
    const config = configOrFail(ctx);
    const ids = (await ctx.runQuery(api.prints.open, {})) as string[];
    const result: Record<string, string> = {};
    for (const id of ids) {
      try {
        const order = (await ctx.runQuery(api.prints.record, { orderId: id })) as OrderRecord;
        result[id] = (await advance(ctx, config, order)).state;
      } catch (e) {
        result[id] = `error: ${safeMessage(e)}`;
      }
    }
    return result;
  },
});

