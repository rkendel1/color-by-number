/**
 * Money as integer minor units (cents) with its currency. Vendors send decimal strings ("12.50"); parsing them through
 * floats would lose cents, so they are parsed digit by digit. Every price the app shows or charges goes through here.
 */
export interface Money {
  /** Minor units: 1250 is 12.50. */
  amount: number;
  currency: string;
}

/** Currencies with two decimal places, the only ones the print flow uses (Prodigi bills in GBP, USD or EUR). */
const TWO_DECIMALS = new Set(["USD", "GBP", "EUR", "CAD", "AUD"]);

export function money(amount: number, currency: string): Money {
  if (!Number.isInteger(amount)) throw new Error(`money must be whole minor units, got ${amount}`);
  return { amount, currency: currency.toUpperCase() };
}

/** "12.5" or "12.50" or 12.5 in `currency` → minor units. Refuses more than two decimals rather than rounding silently. */
export function parseMoney(value: string | number, currency: string): Money {
  const code = currency.toUpperCase();
  if (!TWO_DECIMALS.has(code)) throw new Error(`unsupported currency ${currency}`);
  const text = typeof value === "number" ? value.toFixed(2) : value.trim();
  const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!m) throw new Error(`not an amount: ${JSON.stringify(value)}`);
  const cents = Number(m[2]) * 100 + Number((m[3] ?? "0").padEnd(2, "0"));
  return money(m[1] ? -cents : cents, code);
}

export function add(...values: Money[]): Money {
  if (values.length === 0) throw new Error("add needs at least one amount");
  const currency = values[0]!.currency;
  for (const v of values) if (v.currency !== currency) throw new Error(`cannot add ${v.currency} to ${currency}`);
  return money(values.reduce((s, v) => s + v.amount, 0), currency);
}

export const subtract = (a: Money, b: Money): Money => add(a, money(-b.amount, b.currency));

/** Rounds up to the next multiple of `step` minor units (50 → the next half dollar). */
export const roundUp = (m: Money, step: number): Money => money(Math.ceil(m.amount / step) * step, m.currency);

/** For Stripe and Prodigi request bodies: 1250 → "12.50". */
export function toDecimalString(m: Money): string {
  const sign = m.amount < 0 ? "-" : "";
  const abs = Math.abs(m.amount);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

const SYMBOL: Record<string, string> = { USD: "$", GBP: "£", EUR: "€", CAD: "CA$", AUD: "A$" };

/** For people: "$12.50". */
export const formatMoney = (m: Money): string => `${m.amount < 0 ? "−" : ""}${SYMBOL[m.currency] ?? `${m.currency} `}${toDecimalString(money(Math.abs(m.amount), m.currency))}`;
