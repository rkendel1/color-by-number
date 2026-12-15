/**
 * Money now lives in @feltdb/commerce (feltkit/packages/commerce), shared by every FeltKit app that sells physical
 * products. This module re-exports it so existing imports keep working.
 */
export { add, formatMoney, money, parseMoney, roundUp, subtract, toDecimalString, type Money } from "@feltdb/commerce";
