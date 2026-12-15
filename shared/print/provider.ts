/**
 * The fulfillment contract now lives in @feltdb/commerce (feltkit/packages/commerce), shared by every FeltKit app that sells physical
 * products. This module re-exports it so existing imports keep working.
 */
export {
  isPrintError,
  PrintError,
  send,
  type CancelOutcome,
  type Capabilities,
  type CapabilityName,
  type CapabilityRecord,
  type Evidence,
  type Fetch,
  type ItemSpec,
  type PrintArea,
  type PrintErrorCode,
  type PrintProvider,
  type ProductDetails,
  type Recipient,
  type Shipment,
  type ShippingMethod,
  type SubmitOrder,
  type SubmitOutcome,
  type VendorOrder,
  type VendorQuote,
  type VendorStage,
} from "@feltdb/commerce";

/** The providers this application uses. */
export type ProviderId = "prodigi" | "faa";
