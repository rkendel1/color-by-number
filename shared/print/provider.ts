/**
 * The print fulfillment contract. The app and the order service speak only this; each vendor is an adapter behind it
 * (prodigi.ts, faa.ts). A vendor that cannot do something says so through `capabilities` and `PrintError`, rather than
 * the contract shrinking to what every vendor can do.
 *
 * Adapters are plain objects over an injected `fetch`: no FeltKit, no React, no platform. They hold no state; the order
 * service owns state, authority and retries.
 */
import type { Money } from "./money.js";

export type ProviderId = "prodigi" | "faa";

/** Evidence levels, as the capability matrix uses them (docs/print-fulfillment/capability-matrix.md). */
export type Evidence = "VERIFIED" | "IMPLEMENTED" | "BLOCKED" | "UNAVAILABLE" | "UNVERIFIED";

export type CapabilityName =
  | "catalog"
  | "productDetails"
  | "artworkUpload"
  | "privateArtwork"
  | "singleOrders"
  | "preview"
  | "quote"
  | "shippingEstimate"
  | "tax"
  | "submitOrder"
  | "idempotentSubmit"
  | "orderStatus"
  | "tracking"
  | "cancel"
  | "statusCallbacks"
  | "whiteLabel";

export interface CapabilityRecord {
  /** May the order service rely on this right now? Only true when the vendor documents it AND our adapter implements it. */
  usable: boolean;
  evidence: Evidence;
  note: string;
  source?: string;
}

export type Capabilities = Record<CapabilityName, CapabilityRecord>;

export type ShippingMethod = "Budget" | "Standard" | "StandardPlus" | "Express" | "Overnight";

/** What the vendor needs to know to print one item. */
export interface ItemSpec {
  sku: string;
  copies: number;
  attributes: Record<string, string>;
}

/** One printable surface of a product and the pixels the vendor recommends for it. */
export interface PrintArea {
  name: string;
  required: boolean;
  /** Recommended pixel size (Prodigi: printAreaSizes.<area>.horizontalResolution / verticalResolution). */
  width: number;
  height: number;
}

export interface ProductDetails {
  sku: string;
  description: string;
  /** Physical size in inches, as the vendor states it. */
  widthIn: number;
  heightIn: number;
  /** Attribute name → allowed values. */
  attributes: Record<string, string[]>;
  /** Print areas of the variant matching the requested attributes (null: no variant matches). */
  printAreas: PrintArea[] | null;
  /** ISO-2 countries this variant ships to. */
  shipsTo: string[];
}

export interface VendorQuote {
  shippingMethod: ShippingMethod;
  items: Money;
  shipping: Money;
  /** Tax the vendor charges US (the merchant), included in total. */
  tax: Money;
  total: Money;
  /** Vendor warnings, e.g. destinationCountryCode.UsSalesTaxWarning. */
  issues: string[];
  /** Where it would be made, when the vendor says (e.g. "US"). */
  fulfillmentCountry: string | null;
}

export interface Recipient {
  name: string;
  email?: string;
  phoneNumber?: string;
  address: { line1: string; line2?: string; postalOrZipCode: string; countryCode: string; townOrCity: string; stateOrCounty?: string };
}

export interface SubmitOrder {
  /** Ours, unique per order: used as the vendor's idempotency key and merchant reference. */
  orderId: string;
  shippingMethod: ShippingMethod;
  recipient: Recipient;
  item: ItemSpec;
  /** Public, time-limited URL the vendor downloads the print file from. */
  assetUrl: string;
  assetMd5?: string;
  /** What we charged the customer for the item (vendors print it on packing slips for customs). */
  recipientCost?: Money;
}

/** Our vocabulary for where a vendor order is. */
export type VendorStage = "received" | "in_production" | "shipped" | "complete" | "cancelled" | "problem";

export interface Shipment {
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  dispatchedAt: string | null;
  status: "processing" | "shipped" | "cancelled";
}

export interface VendorOrder {
  vendorOrderId: string;
  stage: VendorStage;
  /** True once the vendor has fetched the print file, so our copy can be deleted. */
  assetsDownloaded: boolean;
  shipments: Shipment[];
  /** Plain descriptions of vendor issues (asset not downloadable, payment authorisation needed, ...). */
  issues: string[];
  /** What the vendor charged us, when it says. */
  charged: Money | null;
}

export type SubmitOutcome = { kind: "created"; order: VendorOrder; withIssues: boolean } | { kind: "already-exists"; order: VendorOrder } | { kind: "on-hold"; vendorOrderId: string };

export type CancelOutcome = "cancelled" | "not-cancellable" | "failed";

export interface PrintProvider {
  readonly id: ProviderId;
  readonly capabilities: Capabilities;
  productDetails(sku: string, attributes: Record<string, string>): Promise<ProductDetails>;
  quote(item: ItemSpec, destinationCountryCode: string, currency: string): Promise<VendorQuote[]>;
  submitOrder(order: SubmitOrder): Promise<SubmitOutcome>;
  getOrder(vendorOrderId: string): Promise<VendorOrder>;
  /** Find an order by our order id. Used to settle a submission whose answer was lost before trying again. */
  findOrder(orderId: string): Promise<VendorOrder | null>;
  cancelOrder(vendorOrderId: string): Promise<CancelOutcome>;
}

/**
 * Why a vendor call failed, in terms the order service can act on.
 *
 * - `OUTCOME_UNKNOWN`: a consequential request may or may not have taken effect (timeout, dropped connection, 5xx).
 *   Never repeat it blindly: settle it from the vendor's records first (`findOrder`).
 * - `UNAVAILABLE`: the request certainly did not take effect (could not connect, or a read failed); safe to retry.
 * - `REJECTED`: the vendor refused it (validation); retrying the same thing will fail the same way.
 * - `AUTH`: credentials missing or refused.
 * - `NOT_FOUND`, `NOT_SUPPORTED` (the vendor has no such capability for us), `CONFIGURATION` (we are not set up).
 */
export type PrintErrorCode = "OUTCOME_UNKNOWN" | "UNAVAILABLE" | "REJECTED" | "AUTH" | "NOT_FOUND" | "NOT_SUPPORTED" | "CONFIGURATION";

export class PrintError extends Error {
  readonly code: PrintErrorCode;
  readonly provider: ProviderId | "stripe" | "storage";
  readonly details?: unknown;
  constructor(code: PrintErrorCode, provider: PrintError["provider"], message: string, details?: unknown) {
    super(message);
    this.name = "PrintError";
    this.code = code;
    this.provider = provider;
    this.details = details;
  }
}

export const isPrintError = (e: unknown, code?: PrintErrorCode): e is PrintError => e instanceof PrintError && (code === undefined || e.code === code);

export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array; signal?: AbortSignal; maxResponseBytes?: number }) => Promise<{ status: number; text(): Promise<string>; arrayBuffer?: () => Promise<ArrayBuffer> }>;

/**
 * Sends one request and classifies transport failures. `consequential` requests (they create or change something) that
 * get no clear answer are OUTCOME_UNKNOWN; reads that fail are UNAVAILABLE.
 */
export async function send(
  fetch: Fetch,
  provider: PrintError["provider"],
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
  opts: { consequential: boolean; timeoutMs: number },
): Promise<{ status: number; body: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  let status: number;
  let text: string;
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    status = res.status;
    text = await res.text();
  } catch (cause) {
    const timedOut = controller.signal.aborted;
    // A connection refused before anything was sent cannot have had an effect; a timeout or a reset mid-request might.
    const code = opts.consequential && (timedOut || !isConnectRefused(cause)) ? "OUTCOME_UNKNOWN" : "UNAVAILABLE";
    throw new PrintError(code, provider, timedOut ? `${provider} did not answer within ${opts.timeoutMs} ms` : `could not reach ${provider}`, { cause: String(cause) });
  } finally {
    clearTimeout(timer);
  }
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  if (status === 401 || status === 403) throw new PrintError("AUTH", provider, `${provider} refused the credentials (HTTP ${status})`, body);
  if (status >= 500 || status === 408 || status === 429) {
    throw new PrintError(opts.consequential ? "OUTCOME_UNKNOWN" : "UNAVAILABLE", provider, `${provider} answered HTTP ${status}`, body);
  }
  return { status, body };
}

function isConnectRefused(cause: unknown): boolean {
  const text = `${String(cause)} ${String((cause as { cause?: unknown })?.cause ?? "")}`;
  return /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EGRESS_/.test(text);
}
