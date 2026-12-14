/**
 * Customer prices and gross margin.
 *
 *   customer pays   = retail item price (ours, catalog.ts) + shipping charge (vendor shipping, rounded up) [+ sales tax, if Stripe Tax is on]
 *   vendor cost     = vendor total cost (items + shipping + tax the vendor charges us)
 *   payment fee     = an ESTIMATE of the card processor's fee (Stripe's standard US card rate unless configured)
 *   gross margin    = customer pays (before customer sales tax) − vendor cost − payment fee
 *
 * Gross margin is not profit: it leaves out refunds and reprints we absorb, chargebacks, currency conversion,
 * international card surcharges, hosting and storage, and income tax. Customer sales tax collected is passed on to the
 * tax authority, so it is never counted as revenue.
 *
 * A sale whose gross margin is under the floor is refused (`sellable: false`), so a vendor price rise never turns into
 * a silent loss.
 */
import { add, money, roundUp, subtract, type Money } from "./money.js";
import type { VendorQuote } from "./provider.js";

export interface PricingPolicy {
  /** Shipping charged to the customer is the vendor's shipping cost rounded up to this many minor units. */
  shippingRoundTo: number;
  /** Payment fee estimate: percentage (2.9 = 2.9%) plus fixed minor units. */
  feePercent: number;
  feeFixed: number;
  /** The smallest acceptable gross margin, minor units. */
  minMargin: number;
}

export const DEFAULT_POLICY: PricingPolicy = { shippingRoundTo: 50, feePercent: 2.9, feeFixed: 30, minMargin: 300 };

export interface PriceBreakdown {
  item: Money;
  shipping: Money;
  /** What the customer pays before any customer sales tax. */
  subtotal: Money;
  vendorCost: Money;
  vendorTax: Money;
  paymentFeeEstimate: Money;
  grossMargin: Money;
  /** grossMargin ÷ subtotal, 0..1 (rounded to 3 places). */
  marginRatio: number;
  sellable: boolean;
  /** Why it is not sellable, for operators (never shown to customers as-is). */
  reason: string | null;
}

export function price(retailItem: Money, quote: VendorQuote, policy: PricingPolicy = DEFAULT_POLICY): PriceBreakdown {
  if (quote.total.currency !== retailItem.currency) throw new Error(`quote is in ${quote.total.currency} but the retail price is in ${retailItem.currency}`);
  const shipping = roundUp(quote.shipping, policy.shippingRoundTo);
  const subtotal = add(retailItem, shipping);
  const fee = money(Math.ceil((subtotal.amount * policy.feePercent) / 100) + policy.feeFixed, subtotal.currency);
  const grossMargin = subtract(subtract(subtotal, quote.total), fee);
  const marginRatio = subtotal.amount > 0 ? Math.round((grossMargin.amount / subtotal.amount) * 1000) / 1000 : 0;
  const sellable = grossMargin.amount >= policy.minMargin;
  return {
    item: retailItem,
    shipping,
    subtotal,
    vendorCost: quote.total,
    vendorTax: quote.tax,
    paymentFeeEstimate: fee,
    grossMargin,
    marginRatio,
    sellable,
    reason: sellable ? null : `gross margin ${grossMargin.amount} is under the floor ${policy.minMargin} (${retailItem.currency} minor units)`,
  };
}

/** Policy from server configuration, with the defaults above for anything not set. */
export function policyFrom(env: Record<string, string | undefined>): PricingPolicy {
  const num = (name: string, fallback: number) => {
    const v = env[name];
    if (v === undefined || v === "") return fallback;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a non-negative number`);
    return n;
  };
  return {
    shippingRoundTo: Math.max(1, Math.round(num("PRINT_SHIPPING_ROUND_TO", DEFAULT_POLICY.shippingRoundTo))),
    feePercent: num("PRINT_FEE_PERCENT", DEFAULT_POLICY.feePercent),
    feeFixed: Math.round(num("PRINT_FEE_FIXED", DEFAULT_POLICY.feeFixed)),
    minMargin: Math.round(num("PRINT_MIN_MARGIN", DEFAULT_POLICY.minMargin)),
  };
}
