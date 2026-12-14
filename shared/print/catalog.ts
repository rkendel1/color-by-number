/**
 * What Color Anything sells, at what retail price, and which vendor product makes it.
 *
 * - SKUs come from Prodigi's own product pages and API docs (docs/print-fulfillment/vendor-research.md). Each one is
 *   checked against Prodigi's product-details endpoint at quote time (print area pixels, attributes, shipsTo): a SKU or
 *   attribute that does not match is shown as unavailable, never guessed at.
 * - Retail prices are OURS (Color Anything owns the customer price). They are starting values for the business to
 *   review against live quotes: the order service refuses any sale whose gross margin falls under the floor
 *   (pricing.ts), so a vendor cost change can never silently make a sale lose money.
 * - Production times are Prodigi's FAQ figures for its US lab, in business days; shipping time comes on top and is not
 *   promised.
 */
import type { ProviderId } from "./provider.js";

export type CategoryId = "fine-art" | "poster" | "canvas" | "framed" | "metal";

export interface Category {
  id: CategoryId;
  title: string;
  blurb: string;
}

export const CATEGORIES: readonly Category[] = [
  { id: "fine-art", title: "Fine art print", blurb: "Museum-grade matte paper, unframed." },
  { id: "poster", title: "Poster", blurb: "Lighter paper, an easy way to put it on the wall." },
  { id: "canvas", title: "Canvas", blurb: "Stretched on a wooden frame, ready to hang." },
  { id: "framed", title: "Framed print", blurb: "Printed and framed, ready to hang." },
  { id: "metal", title: "Metal print", blurb: "Printed on aluminium, bright and durable." },
];

export interface VendorProduct {
  provider: ProviderId;
  sku: string;
  /** Attributes sent with the item; checked against the product's own attribute list. */
  attributes: Record<string, string>;
}

export interface Variant {
  /** Ours, stable: what the app and stored orders refer to. Never a vendor SKU. */
  id: string;
  category: CategoryId;
  /** "11 × 14 in" */
  label: string;
  /** Nominal print size in inches, short side first; the vendor's product details are authoritative. */
  shortIn: number;
  longIn: number;
  /** Retail price of the item in USD cents, before shipping and tax. */
  retailUsd: number;
  /** Production (not delivery) time in business days. */
  productionDays: [number, number];
  /** Every vendor that can make it. Several entries let the order service compare. */
  sources: VendorProduct[];
  /** Extra words for the customer, e.g. "Black frame". */
  detail?: string;
}

const prodigi = (sku: string, attributes: Record<string, string> = {}): VendorProduct => ({ provider: "prodigi", sku, attributes });

export const VARIANTS: readonly Variant[] = [
  // Enhanced matte fine art paper: https://www.prodigi.com/products/prints-and-posters/art-prints/enhanced-matte-art/
  { id: "fineart-11x14", category: "fine-art", label: "11 × 14 in", shortIn: 11, longIn: 14, retailUsd: 3900, productionDays: [1, 3], sources: [prodigi("GLOBAL-FAP-11X14")] },
  { id: "fineart-12x16", category: "fine-art", label: "12 × 16 in", shortIn: 12, longIn: 16, retailUsd: 4500, productionDays: [1, 3], sources: [prodigi("GLOBAL-FAP-12X16")] },
  { id: "fineart-16x24", category: "fine-art", label: "16 × 24 in", shortIn: 16, longIn: 24, retailUsd: 6500, productionDays: [1, 3], sources: [prodigi("GLOBAL-FAP-16X24")] },
  { id: "fineart-24x36", category: "fine-art", label: "24 × 36 in", shortIn: 24, longIn: 36, retailUsd: 9900, productionDays: [1, 3], sources: [prodigi("GLOBAL-FAP-24X36")] },
  // Budget poster: https://www.prodigi.com/products/prints-and-posters/posters/budget-poster/
  { id: "poster-11x14", category: "poster", label: "11 × 14 in", shortIn: 11, longIn: 14, retailUsd: 2400, productionDays: [1, 4], sources: [prodigi("GLOBAL-BLP-11X14")] },
  { id: "poster-18x24", category: "poster", label: "18 × 24 in", shortIn: 18, longIn: 24, retailUsd: 3400, productionDays: [1, 4], sources: [prodigi("GLOBAL-BLP-18X24")] },
  // Stretched canvas: https://www.prodigi.com/products/wall-art/canvas/stretched-canvas/stretched-canvas/
  // MirrorWrap keeps the whole picture on the front (wrap values from the v4 docs' GLOBAL-CAN example).
  { id: "canvas-12x16", category: "canvas", label: "12 × 16 in", shortIn: 12, longIn: 16, retailUsd: 6900, productionDays: [3, 5], sources: [prodigi("GLOBAL-CAN-12X16", { wrap: "MirrorWrap" })] },
  { id: "canvas-16x20", category: "canvas", label: "16 × 20 in", shortIn: 16, longIn: 20, retailUsd: 8500, productionDays: [3, 5], sources: [prodigi("GLOBAL-CAN-16X20", { wrap: "MirrorWrap" })] },
  { id: "canvas-24x32", category: "canvas", label: "24 × 32 in", shortIn: 24, longIn: 32, retailUsd: 13900, productionDays: [3, 5], sources: [prodigi("GLOBAL-CAN-24X32", { wrap: "MirrorWrap" })] },
  // Classic frames: https://www.prodigi.com/products/wall-art/framed-prints/classic-frames/ ("color" attribute per the v4 docs' framed example).
  { id: "framed-11x14-black", category: "framed", label: "11 × 14 in", detail: "Black frame", shortIn: 11, longIn: 14, retailUsd: 7900, productionDays: [4, 4], sources: [prodigi("GLOBAL-CFP-11X14", { color: "black" })] },
  // 12x16 and 18x24 frames are metric (Prodigi sandbox product details, 2026-12-14): 30 × 40 cm and 45 × 60 cm.
  { id: "framed-12x16-black", category: "framed", label: "30 × 40 cm (11.8 × 15.7 in)", detail: "Black frame", shortIn: 11.8, longIn: 15.7, retailUsd: 8900, productionDays: [4, 4], sources: [prodigi("GLOBAL-CFP-12X16", { color: "black" })] },
  { id: "framed-18x24-black", category: "framed", label: "45 × 60 cm (17.7 × 23.6 in)", detail: "Black frame", shortIn: 17.7, longIn: 23.6, retailUsd: 12900, productionDays: [4, 4], sources: [prodigi("GLOBAL-CFP-18X24", { color: "black" })] },
  // Aluminium: https://www.prodigi.com/products/wall-art/metal-prints/aluminium-prints/
  // `finish` must be chosen (sandbox: MissingRequiredAttributes without it); every variant ships to the US only.
  { id: "metal-12x12", category: "metal", label: "12 × 12 in", detail: "High gloss, US only", shortIn: 12, longIn: 12, retailUsd: 5900, productionDays: [1, 4], sources: [prodigi("GLOBAL-MET-12X12", { finish: "high gloss" })] },
  { id: "metal-16x20", category: "metal", label: "16 × 20 in", detail: "High gloss, US only", shortIn: 16, longIn: 20, retailUsd: 9500, productionDays: [1, 4], sources: [prodigi("GLOBAL-MET-16X20", { finish: "high gloss" })] },
  // Greeting cards are not offered yet. Prodigi's card (GLOBAL-GRE-GLOS-7X5-BLA) prints from one 6118×2161 px area: the
  // card's outside, back and front side by side (sandbox, 2026-12-14). Which half is the front is not in the API; laying
  // the picture out on a guess could print it on the back. Needs Prodigi's card template or a sample (readiness.md).
];

export const variantById = (id: string): Variant | undefined => VARIANTS.find((v) => v.id === id);
export const variantsIn = (category: CategoryId): Variant[] => VARIANTS.filter((v) => v.category === category);

/** Countries we sell to at launch. All quotes and charges are in USD. A country here still needs the product to ship there. */
export const SELL_TO: readonly { code: string; name: string }[] = [
  { code: "US", name: "United States" },
  { code: "CA", name: "Canada" },
  { code: "GB", name: "United Kingdom" },
  { code: "AU", name: "Australia" },
  { code: "IE", name: "Ireland" },
  { code: "DE", name: "Germany" },
  { code: "FR", name: "France" },
  { code: "NL", name: "Netherlands" },
];

export const STORE_CURRENCY = "USD";
