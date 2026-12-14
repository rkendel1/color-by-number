/**
 * Fine Art America (FAA / Pixels) adapter.
 *
 * Research on 2026-12-14 (docs/print-fulfillment/vendor-research.md) found no documented API for a third-party app to
 * upload a customer's photo and order a single print: no developer documentation is published; https://fineartamerica.com/api/
 * answers 403; FAA's own integrations for outside sellers are a Shopify app, a BigCommerce app and wholesale trade
 * pricing (designerprints.com); and the Terms of Use forbid automated access "except under Fine Art America's express
 * written consent". Uploads are also licensed for display across FAA's sites under those terms.
 *
 * So this adapter implements the contract honestly: every operation refuses with NOT_SUPPORTED and the reason, and no
 * endpoint is invented. If FAA grants partner API access, replace the bodies here; nothing else in the app changes.
 */
import { PrintError, type Capabilities, type CapabilityRecord, type PrintProvider } from "./provider.js";

const RESEARCH = "docs/print-fulfillment/vendor-research.md#fine-art-america";
const blocked = (note: string): CapabilityRecord => ({ usable: false, evidence: "BLOCKED", note, source: RESEARCH });
const NO_API = "No documented API. Needs a partnership with FAA, and written consent under its Terms of Use.";

export const FAA_CAPABILITIES: Capabilities = {
  catalog: blocked(`${NO_API} The website lists 15 print sizes and 7 papers; there is no machine-readable catalog.`),
  productDetails: blocked(NO_API),
  artworkUpload: blocked(`${NO_API} The website uploads through a browser form only.`),
  privateArtwork: {
    usable: false,
    evidence: "UNVERIFIED",
    note: "Terms of Use: uploaded content may be made available on all FAA-owned sites and used for any purpose including marketing. No private-upload clause found.",
    source: "https://fineartamerica.com/termsofuse.html",
  },
  singleOrders: { usable: false, evidence: "UNVERIFIED", note: "Consumers can order one custom print on the website; not available to an app.", source: "https://fineartamerica.com/custom/create-custom-prints" },
  preview: blocked(NO_API),
  quote: blocked(`${NO_API} Website prices start at $10; no pricing endpoint.`),
  shippingEstimate: blocked(`${NO_API} Website: ships in 3–4 business days.`),
  tax: blocked(NO_API),
  submitOrder: blocked(`${NO_API} Shopify app orders are sent by Shopify, not by a public API.`),
  idempotentSubmit: blocked(NO_API),
  orderStatus: blocked(NO_API),
  tracking: blocked(`${NO_API} Shipments are reported back only to Shopify by its app.`),
  cancel: blocked(`${NO_API} Website: 30-day money-back guarantee.`),
  statusCallbacks: blocked(NO_API),
  whiteLabel: { usable: false, evidence: "UNVERIFIED", note: "The Shopify app drop-ships to buyers; packaging branding not documented.", source: "https://fineartamerica.com/landing/print-on-demand-shopify-app.html" },
};

const refuse = (): never => {
  throw new PrintError("NOT_SUPPORTED", "faa", "Fine Art America has no API this app can use. Ordering through FAA is blocked pending a partnership.");
};

export function faaProvider(): PrintProvider {
  return {
    id: "faa",
    capabilities: FAA_CAPABILITIES,
    productDetails: async () => refuse(),
    quote: async () => refuse(),
    submitOrder: async () => refuse(),
    getOrder: async () => refuse(),
    findOrder: async () => refuse(),
    cancelOrder: async () => refuse(),
  };
}
