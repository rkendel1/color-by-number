/**
 * An order's life, as the order service records it. Only the transitions below are allowed; every change of state
 * goes through `transition`, so an order can never jump (for example from awaiting payment straight to submitted).
 *
 *   draft ──▶ awaiting_payment ──▶ paid ──▶ submitting ──▶ submitted ──▶ in_production ──▶ shipped ──▶ complete
 *     │              │                          │  ▲            │              │
 *     ▼              ▼                          ▼  │            ▼              ▼
 *  abandoned   expired / cancelled        submit_unknown    cancelled ──▶ refunded
 *                                               │
 *                                               ▼
 *                                   fulfillment_failed ──▶ refunded
 *
 * `submit_unknown`: we asked the vendor to make it and got no clear answer. It is never re-sent blindly: the next
 * attempt first looks the order up at the vendor (by our order id) and only then decides.
 * `needs_attention`: something a person must look at (a refund that failed, a vendor problem). Reachable from any
 * non-terminal state.
 */
import type { QualityLevel } from "./quality.js";
import type { ProviderId, ShippingMethod, VendorQuote } from "./provider.js";
import type { PriceBreakdown } from "./pricing.js";

export type OrderState =
  | "draft"
  | "awaiting_payment"
  | "paid"
  | "submitting"
  | "submit_unknown"
  | "submitted"
  | "in_production"
  | "shipped"
  | "complete"
  | "abandoned"
  | "expired"
  | "cancelled"
  | "fulfillment_failed"
  | "refunded"
  | "needs_attention";

const NEXT: Record<OrderState, readonly OrderState[]> = {
  draft: ["awaiting_payment", "abandoned"],
  awaiting_payment: ["paid", "expired", "cancelled"],
  paid: ["submitting", "cancelled"],
  submitting: ["submitted", "submit_unknown", "fulfillment_failed"],
  submit_unknown: ["submitting", "submitted", "fulfillment_failed"],
  submitted: ["in_production", "shipped", "complete", "cancelled"],
  in_production: ["shipped", "complete", "cancelled"],
  shipped: ["complete"],
  complete: [],
  abandoned: [],
  expired: [],
  cancelled: ["refunded"],
  fulfillment_failed: ["refunded"],
  refunded: [],
  needs_attention: ["submitted", "in_production", "shipped", "complete", "cancelled", "refunded"],
};

const TERMINAL: ReadonlySet<OrderState> = new Set(["complete", "abandoned", "expired", "refunded"]);

export const isTerminal = (s: OrderState): boolean => TERMINAL.has(s);

export function canTransition(from: OrderState, to: OrderState): boolean {
  if (to === "needs_attention") return !isTerminal(from) && from !== "needs_attention";
  return NEXT[from].includes(to);
}

export function transition(from: OrderState, to: OrderState): OrderState {
  if (!canTransition(from, to)) throw new Error(`an order cannot go from ${from} to ${to}`);
  return to;
}

/** Where the customer's money is, so no state can be reached that loses track of a payment. */
export function moneyHeld(s: OrderState): "none" | "held" | "spent" | "returned" {
  if (s === "draft" || s === "awaiting_payment" || s === "abandoned" || s === "expired") return "none";
  if (s === "refunded") return "returned";
  if (s === "paid" || s === "submitting" || s === "submit_unknown" || s === "fulfillment_failed" || s === "cancelled" || s === "needs_attention") return "held";
  return "spent";
}

/** What the customer sees: plain words, no vendor names. */
export function customerStatus(s: OrderState): { title: string; detail: string } {
  switch (s) {
    case "draft":
      return { title: "Getting your print ready", detail: "Preparing your picture for printing." };
    case "awaiting_payment":
      return { title: "Waiting for payment", detail: "Finish checkout to place your order." };
    case "paid":
    case "submitting":
    case "submit_unknown":
      return { title: "Order placed", detail: "Payment received. Sending your order to the printer." };
    case "submitted":
      return { title: "Order placed", detail: "Your print is queued for production." };
    case "in_production":
      return { title: "Being made", detail: "Your print is being made." };
    case "shipped":
      return { title: "On its way", detail: "Your print has shipped." };
    case "complete":
      return { title: "Delivered or on its way", detail: "Everything in your order has shipped." };
    case "abandoned":
    case "expired":
      return { title: "Not ordered", detail: "Checkout wasn't finished. You weren't charged." };
    case "cancelled":
      return { title: "Cancelled", detail: "Your order was cancelled. Your refund is being processed." };
    case "fulfillment_failed":
      return { title: "We couldn't make this print", detail: "The printer couldn't accept this order. Your refund is being processed." };
    case "refunded":
      return { title: "Refunded", detail: "Your payment has been refunded." };
    case "needs_attention":
      return { title: "We're looking into it", detail: "Something needs our attention. We'll sort it out; you don't need to do anything." };
  }
}

/** One vendor's offer for one variant to one country. */
export interface Offer {
  provider: ProviderId;
  quality: QualityLevel;
  orderable: boolean;
  price: PriceBreakdown;
  productionDays: [number, number];
}

const RANK: Record<QualityLevel, number> = { great: 3, good: 2, low: 1, "too-low": 0 };

/**
 * Picks the offer to sell, when more than one vendor can make it. Not simply the cheapest:
 * 1. only orderable, sellable offers;
 * 2. the best print quality available;
 * 3. among those, production no more than 2 business days slower than the fastest;
 * 4. then the lowest customer price, then the higher margin.
 */
export function chooseOffer(offers: readonly Offer[]): Offer | null {
  const ok = offers.filter((o) => o.orderable && o.price.sellable);
  if (ok.length === 0) return null;
  const bestQuality = Math.max(...ok.map((o) => RANK[o.quality]));
  const top = ok.filter((o) => RANK[o.quality] === bestQuality);
  const fastest = Math.min(...top.map((o) => o.productionDays[1]));
  const timely = top.filter((o) => o.productionDays[1] <= fastest + 2);
  return [...timely].sort((a, b) => a.price.subtotal.amount - b.price.subtotal.amount || b.price.grossMargin.amount - a.price.grossMargin.amount)[0]!;
}

/** EU members we sell to or fulfil from: inside the customs union a parcel carries no import duty or customs fee. */
const EU = new Set(["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE"]);
const sameCustoms = (a: string, b: string) => a === b || (EU.has(a) && EU.has(b));

/**
 * Which of a vendor's shipping options we sell. Only the everyday methods (Standard, Budget): express is never chosen
 * for the customer silently. Among those, in order:
 * 1. made in the destination country, then made inside the same customs union (no import charges for the customer);
 * 2. Standard before Budget;
 * 3. the lower total.
 * Why: in Prodigi's sandbox (2026-12-14) "Standard" to the US was made in the Netherlands for fine art and posters while
 * "Budget" was made in the US, and to Germany "Budget" was made in Great Britain (outside the EU) while "Standard" was
 * made in the Netherlands. Method name alone does not say where a parcel comes from; fulfilment country does.
 */
export function chooseShipping(quotes: readonly VendorQuote[], destination: string): VendorQuote | null {
  const everyday: ShippingMethod[] = ["Standard", "Budget"];
  const rank = (q: VendorQuote) => (q.fulfillmentCountry === destination ? 0 : q.fulfillmentCountry && sameCustoms(q.fulfillmentCountry, destination) ? 1 : 2);
  const candidates = quotes.filter((q) => everyday.includes(q.shippingMethod));
  candidates.sort((a, b) => rank(a) - rank(b) || everyday.indexOf(a.shippingMethod) - everyday.indexOf(b.shippingMethod) || a.total.amount - b.total.amount);
  return candidates[0] ?? null;
}

/**
 * What the customer should expect next, while there is no tracking yet: tracking exists only once the vendor ships,
 * which is days after payment. Production times are the catalog's (from Prodigi's published FAQ, not a promise).
 */
export function whatsNext(s: OrderState, productionDays: readonly [number, number] | null, hasTracking: boolean): string | null {
  const days = productionDays ? (productionDays[0] === productionDays[1] ? `${productionDays[0]}` : `${productionDays[0]}–${productionDays[1]}`) : null;
  switch (s) {
    case "paid":
    case "submitting":
    case "submit_unknown":
    case "submitted":
    case "in_production":
      return `Tracking appears here when your print ships${days ? `: it's usually made in ${days} business days, then handed to the carrier` : ""}. Check back any time.`;
    case "shipped":
    case "complete":
      return hasTracking ? null : "It has shipped. The carrier's tracking number will appear here as soon as the printer shares it.";
    default:
      return null;
  }
}
