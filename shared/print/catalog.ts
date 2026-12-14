/**
 * What Color Anything sells (prints, and gifts made from the same picture), at what retail price, and which vendor
 * product makes it.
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
import type { Layout, Size } from "./quality.js";

export type GroupId = "wall" | "home" | "tech";

export const GROUPS: readonly { id: GroupId; title: string }[] = [
  { id: "wall", title: "Wall art" },
  { id: "home", title: "Home" },
  { id: "tech", title: "Phone & desk" },
];

export type CategoryId = "fine-art" | "poster" | "canvas" | "framed" | "metal" | "acrylic" | "mug" | "cushion" | "coasters" | "tea-towel" | "phone-case" | "mouse-mat";

export interface Category {
  id: CategoryId;
  group: GroupId;
  title: string;
  blurb: string;
  /** How the picture goes on it (quality.ts). */
  layout: Layout;
  /** Whether it may be turned to suit a landscape or portrait picture: wall art yes; a mug or a phone case no. */
  turnable: boolean;
  /** The customer's word for the variants: "Size", "Phone". */
  choose: string;
}

export const CATEGORIES: readonly Category[] = [
  { id: "fine-art", group: "wall", title: "Fine art print", blurb: "Museum-grade matte paper, unframed.", layout: "face", turnable: true, choose: "Size" },
  { id: "poster", group: "wall", title: "Poster", blurb: "Lighter paper, an easy way to put it on the wall.", layout: "face", turnable: true, choose: "Size" },
  { id: "canvas", group: "wall", title: "Canvas", blurb: "Stretched on a wooden frame, ready to hang.", layout: "face", turnable: true, choose: "Size" },
  { id: "framed", group: "wall", title: "Framed print", blurb: "Printed and framed, ready to hang.", layout: "face", turnable: true, choose: "Size" },
  { id: "metal", group: "wall", title: "Metal print", blurb: "Printed on aluminium, bright and durable.", layout: "face", turnable: true, choose: "Size" },
  { id: "acrylic", group: "wall", title: "Acrylic block", blurb: "A photo print behind 10 mm of clear acrylic.", layout: "face", turnable: true, choose: "Size" },
  { id: "mug", group: "home", title: "Mug", blurb: "White ceramic. Your picture on both sides, so it faces you whichever hand you hold it in.", layout: "both-sides", turnable: false, choose: "Size" },
  { id: "cushion", group: "home", title: "Cushion", blurb: "Soft cover with filling, ready to use.", layout: "face", turnable: false, choose: "Size" },
  { id: "coasters", group: "home", title: "Coasters", blurb: "Cork-backed coasters, your picture on each.", layout: "face", turnable: false, choose: "Set" },
  { id: "tea-towel", group: "home", title: "Tea towel", blurb: "Cotton twill, printed edge to edge.", layout: "face", turnable: false, choose: "Size" },
  { id: "phone-case", group: "tech", title: "Phone case", blurb: "Slim snap case, gloss finish. The camera cut-out covers a corner of the picture.", layout: "face", turnable: false, choose: "Phone" },
  { id: "mouse-mat", group: "tech", title: "Mouse mat", blurb: "Soft top, anti-slip base.", layout: "face", turnable: false, choose: "Size" },
];

export const categoryById = (id: string): Category | undefined => CATEGORIES.find((c) => c.id === id);

export interface VendorProduct {
  provider: ProviderId;
  sku: string;
  /** Attributes sent with the item; checked against the product's own attribute list. */
  attributes: Record<string, string>;
  /**
   * Only for these destinations (ISO-2). Prodigi makes each SKU in one place, so where a product has a SKU per region
   * (a US-made and a UK-made mouse mat) each is routed to the countries it serves, deterministically: the SKU that is
   * priced is the SKU that is ordered. Absent: every country.
   */
  countries?: readonly string[];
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
  /**
   * A layout other than the category's: a double-sided cushion is "both-sides" where a single-sided one is "face".
   */
  layout?: Layout;
  /**
   * For products that do not turn: the picture's own shape as it sits on the product (one copy, width × height in
   * inches), for the app's preview. The vendor's print area decides the real file.
   */
  shape?: Size;
}

const prodigi = (sku: string, attributes: Record<string, string> = {}, countries?: readonly string[]): VendorProduct => ({ provider: "prodigi", sku, attributes, ...(countries ? { countries } : {}) });

const NORTH_AMERICA = ["US", "CA"];

/** Prodigi's snap cases: one SKU per phone, attributes as the sandbox's product details list them (2026-12-14). */
const phone = (code: string, name: string, model: string, w: number, h: number, retailUsd: number): Variant => ({
  id: `case-${code.toLowerCase()}`,
  category: "phone-case",
  label: name,
  detail: "Gloss",
  shortIn: w,
  longIn: h,
  shape: { width: w, height: h },
  retailUsd,
  productionDays: [2, 4],
  sources: [prodigi(`GLOBAL-TECH-${code}-CS-G`, { brand: "Apple", finish: "gloss", size: model, style: "Snap" })],
});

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
  // Acrylic panels: https://www.prodigi.com/products/wall-art/acrylic-prints/acrylic-panels/
  { id: "acrylic-8x12", category: "acrylic", label: "8 × 12 in", shortIn: 8, longIn: 12, retailUsd: 6900, productionDays: [3, 5], sources: [prodigi("GLOBAL-MOU-ACRY-8X12", { paperType: "Acrylic" })] },
  { id: "acrylic-12x16", category: "acrylic", label: "12 × 16 in", shortIn: 12, longIn: 16, retailUsd: 9900, productionDays: [3, 5], sources: [prodigi("GLOBAL-MOU-ACRY-12X16", { paperType: "Acrylic" })] },
  { id: "acrylic-16x24", category: "acrylic", label: "16 × 24 in", shortIn: 16, longIn: 24, retailUsd: 14900, productionDays: [3, 5], sources: [prodigi("GLOBAL-MOU-ACRY-16X24", { paperType: "Acrylic" })] },

  // 11oz photo mug: https://www.prodigi.com/products/home-and-living/drinkware/photo-mugs/ — a full wrap, 2670 × 1110 px
  // for 22.9 × 9.5 cm (sandbox), so the picture is printed twice, once on each side.
  { id: "mug-11oz", category: "mug", label: "11 oz", shortIn: 3.7, longIn: 9, shape: { width: 4.5, height: 3.73 }, retailUsd: 1900, productionDays: [2, 4], sources: [prodigi("GLOBAL-MUG-W", { color: "white", size: "313ml / 11oz" })] },

  // Cushions: https://www.prodigi.com/products/home-and-living/cushions-and-pillows/cushions/
  // Double-sided faux linen prints front and back from one spread (4650 × 2325 px for 14 × 14 in), so the picture is
  // printed on both. Made in the US. (The single-sided faux suede ones are made in the UK only: $50 to a US customer
  // before our price, sandbox 2026-12-14, so not offered.)
  { id: "cushion-14-linen", category: "cushion", label: "14 × 14 in", detail: "Faux linen, picture on both sides", layout: "both-sides", shortIn: 14, longIn: 14, shape: { width: 14, height: 14 }, retailUsd: 4500, productionDays: [2, 5], sources: [prodigi("GLOBAL-CUSH-14X14-LIN-DUAL", { finish: "fibre", paperType: "Linen", style: "Double-sided" })] },
  { id: "cushion-18-linen", category: "cushion", label: "18 × 18 in", detail: "Faux linen, picture on both sides", layout: "both-sides", shortIn: 18, longIn: 18, shape: { width: 18, height: 18 }, retailUsd: 5500, productionDays: [2, 5], sources: [prodigi("GLOBAL-CUSH-18X18-LIN-DUAL", { finish: "fibre", paperType: "Linen", style: "Double-sided" })] },

  // Cork coasters: https://www.prodigi.com/products/home-and-living/kitchen-and-dining/wooden-coasters/ (one picture, every coaster)
  { id: "coasters-4", category: "coasters", label: "Set of 4", detail: "4 × 4 in each", shortIn: 3.94, longIn: 3.94, shape: { width: 3.94, height: 3.94 }, retailUsd: 2900, productionDays: [2, 4], sources: [prodigi("H-COAST-4PK", { style: "4-pack" })] },

  // Tea towel: https://www.prodigi.com/products/home-and-living/kitchen-and-dining/tea-towels/
  { id: "teatowel-cotton", category: "tea-towel", label: "19.5 × 31.5 in", shortIn: 19.5, longIn: 31.5, shape: { width: 19.5, height: 31.5 }, retailUsd: 2900, productionDays: [2, 5], sources: [prodigi("H-TEATOWEL-COTTON-19_5X31_5", { paperType: "Cotton twill" })] },

  // Snap phone cases: https://www.prodigi.com/products/technology/phone-cases/snap-phone-case/
  phone("IP17PM", "iPhone 17 Pro Max", "iphone 17 pro max", 4.29, 7.32, 2900),
  phone("IP17PR", "iPhone 17 Pro", "iphone 17 pro", 4.1, 6.9, 2900),
  phone("IP17", "iPhone 17", "iphone 17", 4.1, 7.0, 2900),
  phone("IP16PM", "iPhone 16 Pro Max", "iphone 16 pro max", 4.4, 7.3, 2900),
  phone("IP16PR", "iPhone 16 Pro", "iphone 16 pro", 4.0, 6.8, 2900),
  phone("IP16", "iPhone 16", "iphone 16", 4.0, 6.8, 2900),
  phone("IP15PM", "iPhone 15 Pro Max", "iphone 15 pro max", 4.4, 7.3, 2900),
  phone("IP15PR", "iPhone 15 Pro", "iphone 15 pro", 4.0, 6.8, 2900),
  phone("IP15", "iPhone 15", "iphone 15", 4.0, 6.8, 2900),
  phone("IP14", "iPhone 14", "iphone 14", 4.0, 6.8, 2900),

  // Mouse mat: https://www.prodigi.com/products/technology/laptops-and-computers/mouse-mats/
  // H-MOUSEMAT is made in the US, GLOBAL-MOUSEMAT in the UK (sandbox quotes, 2026-12-14): each serves its side.
  { id: "mousemat", category: "mouse-mat", label: "9.5 × 8 in", shortIn: 8, longIn: 9.5, shape: { width: 9.4, height: 8 }, retailUsd: 1900, productionDays: [2, 4], sources: [prodigi("H-MOUSEMAT", {}, NORTH_AMERICA), prodigi("GLOBAL-MOUSEMAT", {}, ["GB", "AU", "IE", "DE", "FR", "NL"])] },

  // Not offered yet, with the evidence (sandbox product details, 2026-12-14):
  // - Jigsaw puzzles (JIGSAW-PUZZLE-30…1000) and notebooks (NB-…) need several print areas (puzzle + tin lid; front,
  //   back, spine, pages). The vendor contract sends one file to one area today.
  // - Tote bags (H-BAG-CTB, H-BAG-LTOTE) and laptop sleeves: the print zone is not the product's shape and its
  //   physical size is not stated, so print resolution can't be judged honestly.
  // - Fleece blankets (H-BLA-…): no variant ships to the US.
  // - Latte and travel mugs: the wrap's geometry doesn't match the product size given; needs a template or sample.
  // Greeting cards are not offered yet. Prodigi's card (GLOBAL-GRE-GLOS-7X5-BLA) prints from one 6118×2161 px area: the
  // card's outside, back and front side by side (sandbox, 2026-12-14). Which half is the front is not in the API; laying
  // the picture out on a guess could print it on the back. Needs Prodigi's card template or a sample (readiness.md).
];

export const variantById = (id: string): Variant | undefined => VARIANTS.find((v) => v.id === id);
export const variantsIn = (category: CategoryId): Variant[] => VARIANTS.filter((v) => v.category === category);
/** The vendor products that may make this variant for this destination. */
export const sourcesFor = (v: Variant, countryCode: string): VendorProduct[] => v.sources.filter((s) => !s.countries || s.countries.includes(countryCode));
export const layoutOf = (v: Variant): Layout => v.layout ?? categoryById(v.category)!.layout;
export const turnableOf = (v: Variant): boolean => categoryById(v.category)!.turnable;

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
