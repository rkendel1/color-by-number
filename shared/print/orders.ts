/**
 * The order state machine now lives in @feltdb/commerce (feltkit/packages/commerce), shared by every FeltKit app that sells physical
 * products. This module re-exports it so existing imports keep working.
 */
export { canTransition, chooseOffer, chooseShipping, customerStatus, isTerminal, moneyHeld, transition, whatsNext, type Offer, type OrderState } from "@feltdb/commerce";
