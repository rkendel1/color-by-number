/**
 * Pricing (retail is ours; gross margin is not profit) now lives in @feltdb/commerce (feltkit/packages/commerce), shared by every FeltKit app that sells physical
 * products. This module re-exports it so existing imports keep working.
 */
export { DEFAULT_POLICY, policyFrom, price, type PriceBreakdown, type PricingPolicy } from "@feltdb/commerce";
