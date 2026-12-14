/**
 * The few Stripe calls the print flow needs, over Stripe's REST API (form-encoded, `Authorization: Bearer <secret>`).
 * Field names are from Stripe's API reference (docs.stripe.com/api, read 2026-12-14).
 *
 * Why hosted Checkout: physical goods bought in an iOS app must be paid for outside in-app purchase (App Review
 * Guideline 3.1.3(e)). Checkout takes the card (and Apple Pay where enabled), collects the shipping address and
 * optionally tax, and keeps card data away from the app and our server entirely.
 *
 * Payment is confirmed by READING the Checkout Session (status / payment_status), not from a webhook: FeltKit serves
 * no custom HTTP route here, and reading the source of truth needs no signature scheme. Every POST carries an
 * Idempotency-Key derived from our order id, so a retried request can never create a second session or refund.
 */
import { PrintError, send, type Fetch } from "./provider.js";
import type { Money } from "./money.js";
import type { Recipient } from "./provider.js";

export interface StripeConfig {
  secretKey: string;
  fetch: Fetch;
  baseUrl?: string;
  timeoutMs?: number;
}

export interface CheckoutRequest {
  orderId: string;
  /** Exactly what the customer pays before customer sales tax: one line for the print, one for shipping. */
  item: { name: string; description: string; amount: Money };
  shipping: Money;
  /** The country the shipping was quoted for; Checkout accepts only an address there. */
  countryCode: string;
  successUrl: string;
  cancelUrl: string;
  automaticTax: boolean;
  /** Unix seconds; Stripe allows 30 minutes to 24 hours from now. */
  expiresAt: number;
}

export interface CheckoutSession {
  id: string;
  url: string | null;
  status: "open" | "complete" | "expired";
  paymentStatus: "paid" | "unpaid" | "no_payment_required";
  paymentIntent: string | null;
  amountTotal: number | null;
  currency: string | null;
  email: string | null;
  recipient: Recipient | null;
}

/** Stripe's bracket notation: { a: { b: 1 } } → a[b]=1. */
export function formEncode(value: Record<string, unknown>, prefix = ""): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(value)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((item, i) => (typeof item === "object" && item !== null ? out.push(...formEncode(item as Record<string, unknown>, `${key}[${i}]`)) : out.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(item))}`)));
    else if (typeof v === "object") out.push(...formEncode(v as Record<string, unknown>, key));
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out;
}

export function checkoutParams(r: CheckoutRequest): Record<string, unknown> {
  return {
    mode: "payment",
    client_reference_id: r.orderId,
    metadata: { order_id: r.orderId },
    payment_intent_data: { metadata: { order_id: r.orderId }, description: `Color Anything print ${r.orderId}` },
    line_items: [
      { quantity: 1, price_data: { currency: r.item.amount.currency.toLowerCase(), unit_amount: r.item.amount.amount, product_data: { name: r.item.name, description: r.item.description } } },
      { quantity: 1, price_data: { currency: r.shipping.currency.toLowerCase(), unit_amount: r.shipping.amount, product_data: { name: "Shipping" } } },
    ],
    shipping_address_collection: { allowed_countries: [r.countryCode] },
    phone_number_collection: { enabled: true },
    automatic_tax: { enabled: r.automaticTax },
    expires_at: r.expiresAt,
    success_url: r.successUrl,
    cancel_url: r.cancelUrl,
  };
}

export function stripeClient(config: StripeConfig) {
  const base = (config.baseUrl ?? "https://api.stripe.com").replace(/\/+$/, "");
  const timeoutMs = config.timeoutMs ?? 20_000;
  const auth = { Authorization: `Bearer ${config.secretKey}` };

  async function post(path: string, params: Record<string, unknown>, idempotencyKey: string) {
    const { status, body } = await send(
      config.fetch,
      "stripe",
      `${base}${path}`,
      { method: "POST", headers: { ...auth, "Content-Type": "application/x-www-form-urlencoded", "Idempotency-Key": idempotencyKey }, body: formEncode(params).join("&") },
      { consequential: true, timeoutMs },
    );
    return check(status, body);
  }

  async function get(path: string) {
    const { status, body } = await send(config.fetch, "stripe", `${base}${path}`, { method: "GET", headers: auth }, { consequential: false, timeoutMs });
    return check(status, body);
  }

  return {
    async createCheckout(r: CheckoutRequest): Promise<CheckoutSession> {
      return parseSession(await post("/v1/checkout/sessions", checkoutParams(r), `checkout-${r.orderId}`));
    },
    async getCheckout(sessionId: string): Promise<CheckoutSession> {
      return parseSession(await get(`/v1/checkout/sessions/${encodeURIComponent(sessionId)}`));
    },
    async expireCheckout(sessionId: string, orderId: string): Promise<CheckoutSession> {
      return parseSession(await post(`/v1/checkout/sessions/${encodeURIComponent(sessionId)}/expire`, {}, `expire-${orderId}`));
    },
    /** A full refund of the order's payment. The key makes a repeat a no-op at Stripe. */
    async refund(paymentIntent: string, orderId: string): Promise<{ id: string; status: string }> {
      const body = (await post("/v1/refunds", { payment_intent: paymentIntent, reason: "requested_by_customer", metadata: { order_id: orderId } }, `refund-${orderId}`)) as { id: string; status: string };
      return { id: body.id, status: body.status };
    },
  };
}

export type StripeClient = ReturnType<typeof stripeClient>;

function check(status: number, body: unknown): unknown {
  if (status >= 200 && status < 300) return body;
  const err = (body as { error?: { message?: string; code?: string; type?: string } })?.error;
  if (status === 404) throw new PrintError("NOT_FOUND", "stripe", err?.message ?? "not found", body);
  throw new PrintError("REJECTED", "stripe", err?.message ?? `Stripe answered HTTP ${status}`, body);
}

export function parseSession(raw: unknown): CheckoutSession {
  const s = raw as {
    id: string;
    url?: string | null;
    status: CheckoutSession["status"];
    payment_status: CheckoutSession["paymentStatus"];
    payment_intent?: string | { id: string } | null;
    amount_total?: number | null;
    currency?: string | null;
    customer_details?: { email?: string | null; phone?: string | null; name?: string | null } | null;
    collected_information?: { shipping_details?: ShippingDetails | null } | null;
    shipping_details?: ShippingDetails | null;
  };
  // collected_information.shipping_details is the documented field; older API versions answer shipping_details.
  const ship = s.collected_information?.shipping_details ?? s.shipping_details ?? null;
  const a = ship?.address;
  const recipient: Recipient | null =
    ship && a?.line1 && a.postal_code && a.country && a.city
      ? {
          name: ship.name ?? s.customer_details?.name ?? "",
          email: s.customer_details?.email ?? undefined,
          phoneNumber: s.customer_details?.phone ?? undefined,
          address: { line1: a.line1, line2: a.line2 ?? undefined, postalOrZipCode: a.postal_code, countryCode: a.country, townOrCity: a.city, stateOrCounty: a.state ?? undefined },
        }
      : null;
  return {
    id: s.id,
    url: s.url ?? null,
    status: s.status,
    paymentStatus: s.payment_status,
    paymentIntent: typeof s.payment_intent === "string" ? s.payment_intent : (s.payment_intent?.id ?? null),
    amountTotal: s.amount_total ?? null,
    currency: s.currency?.toUpperCase() ?? null,
    email: s.customer_details?.email ?? null,
    recipient,
  };
}

interface ShippingDetails {
  name?: string | null;
  address?: { line1?: string | null; line2?: string | null; city?: string | null; state?: string | null; postal_code?: string | null; country?: string | null } | null;
}
