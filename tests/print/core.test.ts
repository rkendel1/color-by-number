/**
 * The print flow's deterministic core: money, quality, pricing, the order state machine and offer choice. No network.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { add, formatMoney, money, parseMoney, roundUp, toDecimalString } from "../../shared/print/money.js";
import { areaInches, assess, copiesFor, isPlainFace, centredCrop, orient, pictureTarget } from "../../shared/print/quality.js";
import { DEFAULT_POLICY, policyFrom, price } from "../../shared/print/pricing.js";
import { canTransition, chooseOffer, chooseShipping, customerStatus, whatsNext, isTerminal, moneyHeld, transition, type Offer, type OrderState } from "../../shared/print/orders.js";
import { CATEGORIES, GROUPS, SELL_TO, VARIANTS, layoutOf, sourcesFor, turnableOf, variantById } from "../../shared/print/catalog.js";
import type { VendorQuote } from "../../shared/print/provider.js";

test("money parses vendor decimal strings exactly and refuses what it can't represent", () => {
  assert.deepEqual(parseMoney("12.50", "usd"), { amount: 1250, currency: "USD" });
  assert.deepEqual(parseMoney("7.5", "GBP"), { amount: 750, currency: "GBP" });
  assert.deepEqual(parseMoney("0.07", "EUR"), { amount: 7, currency: "EUR" });
  assert.deepEqual(parseMoney(19.99, "USD"), { amount: 1999, currency: "USD" });
  // 0.1 + 0.2 style float error never reaches a price
  assert.equal(add(parseMoney("0.10", "USD"), parseMoney("0.20", "USD")).amount, 30);
  assert.throws(() => parseMoney("1.005", "USD"), /not an amount/);
  assert.throws(() => parseMoney("abc", "USD"), /not an amount/);
  assert.throws(() => parseMoney("1.00", "JPY"), /unsupported currency/);
  assert.throws(() => add(money(1, "USD"), money(1, "GBP")), /cannot add/);
  assert.equal(toDecimalString(money(1205, "USD")), "12.05");
  assert.equal(formatMoney(money(3900, "USD")), "$39.00");
  assert.equal(roundUp(money(651, "USD"), 50).amount, 700);
  assert.equal(roundUp(money(650, "USD"), 50).amount, 650);
});

const FAP_11X14 = { area: { width: 3300, height: 4200 }, inches: { width: 11, height: 14 } };

test("a photo is judged from its own pixels at the printed size, never upscaled", () => {
  // 12 MP iPhone photo, portrait, on 11×14: the crop is 3024×3849 → 3024/11 = 274 ppi
  const great = assess("photo", { width: 3024, height: 4032 }, FAP_11X14);
  assert.equal(great.level, "great");
  assert.equal(great.orderable, true);
  assert.deepEqual(great.output, { width: great.crop.width, height: great.crop.height }, "the photo is sent at its own resolution");
  assert.ok(great.output.width <= 3024 && great.output.height <= 4032);

  const good = assess("photo", { width: 1800, height: 2400 }, FAP_11X14); // 163 ppi
  assert.equal(good.level, "good");
  assert.equal(good.needsAcknowledgement, false);

  const low = assess("photo", { width: 1200, height: 1600 }, FAP_11X14); // 109 ppi
  assert.equal(low.level, "low");
  assert.equal(low.orderable, true);
  assert.equal(low.needsAcknowledgement, true, "a soft print needs the person's say-so");
  assert.match(low.message, /may look soft/);

  const tooLow = assess("photo", { width: 640, height: 853 }, FAP_11X14);
  assert.equal(tooLow.level, "too-low");
  assert.equal(tooLow.orderable, false, "refused rather than sold as print-ready");
});

test("the print turns to the picture's orientation and the crop keeps the centre", () => {
  const landscape = assess("photo", { width: 4032, height: 3024 }, FAP_11X14);
  assert.equal(landscape.landscape, true);
  assert.deepEqual(orient(FAP_11X14, { width: 4032, height: 3024 }).inches, { width: 14, height: 11 });
  assert.ok(Math.abs(landscape.crop.width / landscape.crop.height - 14 / 11) < 0.001);
  const crop = centredCrop({ width: 1000, height: 1000 }, { width: 2, height: 1 });
  assert.deepEqual(crop, { x: 0, y: 250, width: 1000, height: 500 });
  assert.ok(Math.abs(assess("photo", { width: 1000, height: 1000 }, { area: { width: 600, height: 300 }, inches: { width: 2, height: 1 } }).cropLoss - 0.5) < 1e-9);
  // a square print stays square whatever the picture
  assert.equal(orient({ area: { width: 3600, height: 3600 }, inches: { width: 12, height: 12 } }, { width: 10, height: 5 }).area.width, 3600);
});

test("a finished picture is drawn at the print size: always sharp, and the crop is reported", () => {
  const a = assess("artwork", { width: 1000, height: 750 }, FAP_11X14);
  assert.equal(a.level, "great");
  assert.deepEqual(a.output, { width: 4200, height: 3300 }, "rendered at the vendor's recommended pixels, turned to landscape");
  assert.equal(a.ppi, 300);
  assert.ok(a.cropLoss > 0 && a.cropLoss < 0.1);
});

const quote = (items: number, shipping: number, tax = 0): VendorQuote => ({
  shippingMethod: "Standard",
  items: money(items, "USD"),
  shipping: money(shipping, "USD"),
  tax: money(tax, "USD"),
  total: money(items + shipping + tax, "USD"),
  issues: [],
  fulfillmentCountry: "US",
});

test("price: our retail price, shipping passed on (rounded up), gross margin after the vendor and the fee estimate", () => {
  const p = price(money(3900, "USD"), quote(1450, 612, 0));
  assert.equal(p.shipping.amount, 650);
  assert.equal(p.subtotal.amount, 4550);
  assert.equal(p.vendorCost.amount, 2062);
  assert.equal(p.paymentFeeEstimate.amount, Math.ceil(4550 * 0.029) + 30);
  assert.equal(p.grossMargin.amount, 4550 - 2062 - p.paymentFeeEstimate.amount);
  assert.equal(p.sellable, true);
  // vendor tax charged to us is a cost
  assert.equal(price(money(3900, "USD"), quote(1450, 612, 400)).grossMargin.amount, p.grossMargin.amount - 400);
});

test("a sale under the margin floor is refused, so a vendor price rise is never a silent loss", () => {
  const p = price(money(2400, "USD"), quote(2300, 500));
  assert.equal(p.sellable, false);
  assert.ok(p.grossMargin.amount < DEFAULT_POLICY.minMargin);
  assert.match(p.reason!, /under the floor/);
  assert.throws(() => price(money(100, "USD"), { ...quote(1, 1), total: money(2, "GBP") }), /retail price is in USD/);
  assert.deepEqual(policyFrom({ PRINT_MIN_MARGIN: "500" }).minMargin, 500);
  assert.throws(() => policyFrom({ PRINT_FEE_PERCENT: "-1" }), /non-negative/);
});

test("the order state machine allows only its own transitions", () => {
  const happy: OrderState[] = ["draft", "awaiting_payment", "paid", "submitting", "submitted", "in_production", "shipped", "complete"];
  for (let i = 1; i < happy.length; i++) assert.equal(transition(happy[i - 1]!, happy[i]!), happy[i]);
  assert.equal(canTransition("awaiting_payment", "submitted"), false, "no vendor order without payment");
  assert.equal(canTransition("draft", "paid"), false);
  assert.equal(canTransition("submit_unknown", "submitting"), true, "an unknown submission may be retried (after looking it up)");
  assert.equal(canTransition("submitting", "paid"), false);
  assert.equal(canTransition("shipped", "cancelled"), false, "a shipped order is not cancelled");
  assert.equal(canTransition("complete", "needs_attention"), false);
  assert.equal(canTransition("paid", "needs_attention"), true);
  assert.throws(() => transition("refunded", "paid"), /cannot go from refunded to paid/);
  for (const s of ["complete", "abandoned", "expired", "refunded"] as const) assert.equal(isTerminal(s), true);
  // every state where the customer's money is held has a way out to an order or a refund
  for (const s of ["paid", "submitting", "submit_unknown", "fulfillment_failed", "cancelled", "needs_attention"] as const) {
    assert.equal(moneyHeld(s), "held");
    assert.ok(canTransition(s, "refunded") || canTransition(s, "submitted") || canTransition(s, "submitting") || canTransition(s, "cancelled") || canTransition(s, "fulfillment_failed"), s);
  }
  assert.doesNotMatch(JSON.stringify(customerStatus("submitted")), /prodigi|faa|fine art america/i, "no vendor names for customers");
});

const offer = (o: Partial<Offer> & Pick<Offer, "provider">): Offer => ({
  quality: "great",
  orderable: true,
  price: price(money(3900, "USD"), quote(1450, 600)),
  productionDays: [1, 3],
  ...o,
});

test("choosing between vendors: quality first, then timeliness, then price; not simply the cheapest", () => {
  const cheapSoft = offer({ provider: "faa", quality: "good", price: price(money(3900, "USD"), quote(900, 400)) });
  const dearSharp = offer({ provider: "prodigi", quality: "great" });
  assert.equal(chooseOffer([cheapSoft, dearSharp])!.provider, "prodigi", "better quality beats a lower price");
  const cheapSlow = offer({ provider: "faa", productionDays: [8, 10], price: price(money(3900, "USD"), quote(900, 400)) });
  assert.equal(chooseOffer([cheapSlow, dearSharp])!.provider, "prodigi", "much slower production loses even when cheaper");
  const cheapSoon = offer({ provider: "faa", productionDays: [2, 4], price: price(money(3900, "USD"), quote(900, 400)) });
  assert.equal(chooseOffer([cheapSoon, dearSharp])!.provider, "faa", "comparable speed and quality: lower customer price, then margin");
  assert.equal(chooseOffer([offer({ provider: "prodigi", orderable: false })]), null);
  assert.equal(chooseOffer([offer({ provider: "prodigi", price: price(money(1000, "USD"), quote(1000, 500)) })]), null, "unsellable offers are never chosen");
});

test("the catalog: every variant has a category, a vendor product and a positive retail price; ids are ours, not SKUs", () => {
  const ids = new Set<string>();
  for (const v of VARIANTS) {
    assert.ok(!ids.has(v.id), `duplicate ${v.id}`);
    ids.add(v.id);
    assert.ok(CATEGORIES.some((c) => c.id === v.category));
    assert.ok(v.sources.length > 0 && v.retailUsd > 0 && v.shortIn <= v.longIn);
    assert.doesNotMatch(v.id, /GLOBAL/);
  }
  for (const c of CATEGORIES) assert.ok(VARIANTS.some((v) => v.category === c.id), `${c.id} has products`);
  assert.equal(variantById("nope"), undefined);
});

test("shipping choice: made at home, then inside the customs union, then Standard, then cheaper; never express by default", () => {
  // Real Prodigi sandbox quotes, 2026-12-14 (docs/print-fulfillment/api-test-log.md).
  const q = (shippingMethod: "Budget" | "Standard" | "StandardPlus" | "Express" | "Overnight", at: string, total: number) =>
    ({ shippingMethod, fulfillmentCountry: at, items: money(0, "USD"), shipping: money(0, "USD"), tax: money(0, "USD"), total: money(total, "USD"), issues: [] });
  const fineArtUS = [q("Budget", "US", 2160), q("Standard", "NL", 1821), q("StandardPlus", "US", 3225), q("Express", "US", 3825), q("Overnight", "US", 5230)];
  assert.deepEqual([chooseShipping(fineArtUS, "US")!.shippingMethod, chooseShipping(fineArtUS, "US")!.fulfillmentCountry], ["Budget", "US"], "made in the US beats a cheaper parcel from abroad");
  const fineArtDE = [q("Budget", "GB", 1438), q("Standard", "NL", 1694), q("Express", "NL", 2141), q("Overnight", "GB", 4111)];
  assert.equal(chooseShipping(fineArtDE, "DE")!.fulfillmentCountry, "NL", "inside the EU beats a cheaper parcel through customs");
  const fineArtGB = [q("Budget", "GB", 1525), q("Standard", "GB", 1696), q("Express", "GB", 1827)];
  assert.equal(chooseShipping(fineArtGB, "GB")!.shippingMethod, "Standard", "same place: Standard before Budget");
  const cardCA = [q("Budget", "GB", 611), q("Standard", "GB", 1639), q("Express", "US", 2610)];
  assert.equal(chooseShipping(cardCA, "CA")!.shippingMethod, "Standard", "nowhere local: Standard, and express is not chosen for the customer");
  assert.equal(chooseShipping([q("Express", "US", 100)], "US"), null, "express only: not offered");
});

test("print area must be one face of the product: a card's spread is refused, not cropped", () => {
  // Real Prodigi sandbox product details, 2026-12-14.
  assert.equal(isPlainFace({ width: 6118, height: 2161 }, { width: 7.008, height: 5 }), false, "greeting card: outside back + front");
  assert.equal(isPlainFace({ width: 4854, height: 6054 }, { width: 16, height: 20 }), true, "canvas 16×20");
  assert.equal(isPlainFace({ width: 3614, height: 4795 }, { width: 11.811, height: 15.748 }), true, "metric frame 30×40 cm");
  assert.equal(isPlainFace({ width: 3636, height: 3636 }, { width: 12, height: 12 }), true, "metal 12×12");
  assert.equal(isPlainFace({ width: 4200, height: 3300 }, { width: 11, height: 14 }), true, "orientation does not matter");
});

test("before tracking exists the customer is told when it will; once it does, nothing extra", () => {
  assert.match(whatsNext("submitted", [1, 3], false)!, /Tracking appears here when your print ships: it's usually made in 1–3 business days/);
  assert.match(whatsNext("paid", [4, 4], false)!, /made in 4 business days/);
  assert.equal(whatsNext("shipped", [1, 3], true), null, "tracking shown instead");
  assert.match(whatsNext("shipped", [1, 3], false)!, /tracking number will appear/);
  for (const s of ["draft", "awaiting_payment", "expired", "refunded", "cancelled"] as const) assert.equal(whatsNext(s, [1, 3], false), null, s);
});

test("layouts: real Prodigi print areas (sandbox, 2026-12-14) get their physical size, or are refused", () => {
  const cm = (w: number, h: number) => ({ width: w / 2.54, height: h / 2.54 });
  // 11oz mug: the stated size is the whole wrap.
  const mug = areaInches({ width: 2670, height: 1110 }, cm(22.86, 9.483), "both-sides")!;
  assert.ok(Math.abs(mug.width - 9) < 0.01 && Math.abs(mug.height - 3.733) < 0.01, JSON.stringify(mug));
  // Double-sided cushion: the stated size is one face; the area is front and back side by side.
  assert.deepEqual(areaInches({ width: 4650, height: 2325 }, { width: 14, height: 14 }, "both-sides"), { width: 28, height: 14 });
  // A phone case is one face, portrait; a mouse mat one face, landscape, whichever way the vendor lists the size.
  assert.deepEqual(areaInches({ width: 1209, height: 2049 }, { width: 4, height: 6.8 }, "face"), { width: 4, height: 6.8 });
  assert.deepEqual(areaInches({ width: 2515, height: 2917 }, cm(23.7, 20.3), "face"), cm(20.3, 23.7));
  // Refused: the cushion spread is not one face; a square can't be "both sides"; a tote's print zone isn't the bag.
  assert.equal(areaInches({ width: 4650, height: 2325 }, { width: 14, height: 14 }, "face"), null);
  assert.equal(areaInches({ width: 2775, height: 2775 }, { width: 18, height: 18 }, "both-sides"), null);
  assert.equal(areaInches({ width: 2953, height: 5314 }, { width: 18.5, height: 14 }, "face"), null);
  assert.equal(areaInches({ width: 2652, height: 1795 }, cm(6.985, 19.685), "both-sides"), null, "travel mug: geometry not understood");
});

test("layouts: both sides halves the target; products with a way up are never turned", () => {
  assert.equal(copiesFor("both-sides"), 2);
  const t = pictureTarget({ width: 2670, height: 1110 }, { width: 9, height: 3.733 }, "both-sides", false);
  assert.deepEqual(t.area, { width: 1335, height: 1110 });
  assert.equal(t.inches.width, 4.5);
  // A portrait photo on a mug stays on a landscape-ish tile, cropped, not turned sideways.
  const a = assess("photo", { width: 3000, height: 4000 }, t);
  assert.equal(a.landscape, true);
  assert.ok(a.crop.width === 3000 && a.crop.height < 4000);
  // A landscape photo on a phone case: cropped to portrait.
  const c = assess("photo", { width: 4000, height: 3000 }, { area: { width: 1209, height: 2049 }, inches: { width: 4, height: 6.8 }, turnable: false });
  assert.equal(c.landscape, false);
  assert.ok(c.crop.height === 3000 && c.crop.width < 2000);
  // Wall art still turns to suit the picture.
  assert.equal(orient({ area: { width: 3300, height: 4200 }, inches: { width: 11, height: 14 } }, { width: 4000, height: 3000 }).landscape, true);
});

test("catalog: every product is in a group, has a shape the app can preview, and a single-image layout", () => {
  for (const c of CATEGORIES) assert.ok(GROUPS.some((g) => g.id === c.group), c.id);
  const ids = new Set<string>();
  for (const v of VARIANTS) {
    assert.ok(!ids.has(v.id), `duplicate ${v.id}`);
    ids.add(v.id);
    assert.ok(CATEGORIES.some((c) => c.id === v.category), v.id);
    if (!turnableOf(v)) assert.ok(v.shape && v.shape.width > 0 && v.shape.height > 0, `${v.id} needs a fixed shape for the preview`);
    for (const s of v.sources) assert.ok(s.sku && !/\s/.test(s.sku), v.id);
  }
  assert.equal(layoutOf(variantById("mug-11oz")!), "both-sides");
  assert.equal(layoutOf(variantById("cushion-14-linen")!), "both-sides");
  assert.equal(layoutOf(variantById("mousemat")!), "face");
  // Every variant has exactly one vendor product per country we sell to: what is priced is what is ordered.
  for (const v of VARIANTS) for (const c of SELL_TO) assert.equal(sourcesFor(v, c.code).filter((s) => s.provider === "prodigi").length, 1, `${v.id} → ${c.code}`);
  assert.equal(sourcesFor(variantById("mousemat")!, "US")[0]!.sku, "H-MOUSEMAT", "made in the US for the US");
  assert.equal(sourcesFor(variantById("mousemat")!, "GB")[0]!.sku, "GLOBAL-MOUSEMAT", "made in the UK for the UK");
  assert.ok(VARIANTS.filter((v) => v.category === "phone-case").every((v) => v.shape!.height > v.shape!.width), "cases are portrait");
});
