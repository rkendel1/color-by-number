/**
 * Print orders end to end, on a real FeltDB (`createTestApp`), through the real HTTP path (FeltKit's ctx.fetch) to
 * local stand-ins for Prodigi, Stripe and storage (tests/print/standins.ts). Stand-ins, not the vendors: what was run
 * against the real APIs is recorded in docs/print-fulfillment/api-test-log.md.
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { createTestApp, type TestApp } from "@feltdb/feltkit/testing";
import { api } from "../../feltkit/_generated/api.js";
import { printOrders } from "../../feltkit/prints.js";
import { buildUserRecord } from "../../src/pictures/userPictures.js";
import type { ArtworkBundle } from "../../feltkit/print/render.js";
import { converted } from "../conversion/helpers.js";
import { ProdigiStandIn, StorageStandIn, StripeStandIn, stopAll } from "./standins.js";

let prodigi: ProdigiStandIn;
let stripe: StripeStandIn;
let storage: StorageStandIn;
let t: TestApp;
const saved = { ...process.env };

function configure(extra: Record<string, string> = {}) {
  Object.assign(process.env, {
    PRINT_ORDER_SECRET: "order-secret-for-tests-0123456789abcdef",
    PRODIGI_API_KEY: prodigi.apiKey,
    PRODIGI_ENV: "sandbox",
    PRODIGI_BASE_URL: prodigi.url,
    STRIPE_SECRET_KEY: stripe.secret,
    STRIPE_BASE_URL: stripe.url,
    PRINT_STORAGE_ENDPOINT: storage.config.endpoint,
    PRINT_STORAGE_BUCKET: storage.config.bucket,
    PRINT_STORAGE_REGION: storage.config.region,
    PRINT_STORAGE_ACCESS_KEY_ID: storage.config.accessKeyId,
    PRINT_STORAGE_SECRET_ACCESS_KEY: storage.config.secretAccessKey,
    PRINT_RETURN_URL: "https://color-by-number.fly.dev/",
    ...extra,
  });
}

before(async () => {
  prodigi = new ProdigiStandIn();
  stripe = new StripeStandIn();
  storage = new StorageStandIn();
  await prodigi.start();
  await stripe.start();
  await storage.start();
  t = await createTestApp();
});

beforeEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  configure();
  prodigi.nextCreate = "ok";
  prodigi.centsPerSqIn = 8;
});

after(async () => {
  process.env = saved;
  await t.runtime.close?.();
  await stopAll(prodigi, stripe, storage);
});

const newKeys = () => ({ clientKey: `ck_${randomBytes(12).toString("hex")}` });

async function artworkBundle(): Promise<Buffer> {
  const result = await converted("flowers", "simple");
  const record = buildUserRecord({ id: "u_t", title: "Flowers", result, original: null, crop: { preset: "whole", zoom: 1, cx: 0.5, cy: 0.5, x: 0, y: 0, width: 1, height: 1 }, createdAt: "2026-12-14T00:00:00Z" });
  const bundle: ArtworkBundle = { v: 1, kind: "artwork", title: "Flowers", document: record.document, geometry: record.geometry, filled: result.document.regions.map((r) => r.id), mono: false };
  return Buffer.from(JSON.stringify(bundle));
}

function photoJpeg(width: number, height: number): Buffer {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([(i * 7) & 255, 120, 200, 255], i * 4);
  return jpeg.encode({ width, height, data }, 90).data as Buffer;
}

async function upload(url: string, headers: Record<string, string>, bytes: Buffer) {
  const r = await fetch(url, { method: "PUT", headers, body: new Uint8Array(bytes) });
  assert.equal(r.status, 200, "the app's upload is accepted by its presigned URL");
}

/** start → upload → checkout, as the app does it. */
async function ordered(variantId: string, source: "photo" | "artwork", bytes: Buffer, opts: { acknowledge?: boolean } = {}) {
  const keys = newKeys();
  const started = await t.action(api.prints.start, {
    ...keys,
    variantId,
    countryCode: "US",
    source,
    contentType: source === "artwork" ? "application/json" : "image/jpeg",
    acknowledgeLowQuality: opts.acknowledge ?? false,
  });
  await upload(started.uploadUrl, started.uploadHeaders, bytes);
  return { ...keys, orderId: started.orderId, token: started.token, started };
}

const sessionOf = (orderId: string) => [...stripe.sessions.values()].find((s) => s.params.includes(`client_reference_id=${orderId}`))!;
/** The order's print file in storage (its key names its content: orders/<id>/print-<md5>.<ext>). */
const printKeyOf = (orderId: string, ext: "png" | "jpg") => [...storage.objects.keys()].find((k) => k.startsWith(`orders/${orderId}/print-`) && k.endsWith(`.${ext}`)) ?? `orders/${orderId}/print-none.${ext}`;
const vendorOf = (orderId: string) => [...prodigi.orders.values()].filter((o) => o.merchantReference === orderId);

test("not configured: the catalog says ordering is closed and nothing can be priced", async () => {
  delete process.env.STRIPE_SECRET_KEY;
  const c = await t.query(api.prints.catalog, {});
  assert.equal(c.open, false);
  assert.ok(c.variants.length > 0);
  await assert.rejects(t.action(api.prints.offer, { variantId: "fineart-11x14", countryCode: "US", source: "photo", width: 3000, height: 4000 }), /isn't available right now/);
  // a live Stripe key with a sandbox vendor is refused: test and real money never mix
  configure({ STRIPE_SECRET_KEY: "sk_live_x" });
  assert.equal((await t.query(api.prints.catalog, {})).open, false);
});

test("a finished picture, ordered, paid, made and shipped: one vendor order, the real file, tracking, files cleaned up", async () => {
  const catalog = await t.query(api.prints.catalog, {});
  assert.equal(catalog.open, true);
  assert.equal(catalog.test, true);

  const offer = await t.action(api.prints.offer, { variantId: "fineart-11x14", countryCode: "US", source: "artwork", width: 1000, height: 1000 });
  assert.equal(offer.available, true);
  assert.equal(offer.quality, "great");
  assert.equal(offer.item, "$39.00");
  assert.equal(offer.shipping, "$10.00", "vendor Standard shipping $10.00 passed on");
  assert.equal(offer.total, "$49.00");

  const bytes = await artworkBundle();
  const { orderId, token, started } = await ordered("fineart-11x14", "artwork", bytes);
  assert.equal(storage.objects.has(`orders/${orderId}/source`), true);
  assert.equal(started.uploadHeaders["content-type"], "application/json");

  const first = await t.action(api.prints.checkout, { orderId, token });
  const again = await t.action(api.prints.checkout, { orderId, token });
  assert.equal(again.checkoutUrl, first.checkoutUrl, "checking out twice opens the same checkout");
  assert.equal(first.total, "$49.00");
  assert.equal([...stripe.sessions.values()].filter((s) => s.params.includes(orderId)).length, 1);
  assert.equal(storage.objects.has(`orders/${orderId}/source`), false, "the source is deleted once the print file exists");
  const print = storage.objects.get(printKeyOf(orderId, "png"))!;
  const png = PNG.sync.read(print.bytes);
  assert.deepEqual([png.width, png.height].sort(), [3300, 4200], "rendered at the print area's full pixel size");
  assert.ok(png.width > png.height, "the landscape picture prints landscape");

  assert.equal((await t.action(api.prints.refresh, { orderId, token })).state, "awaiting_payment");
  assert.equal(vendorOf(orderId).length, 0, "nothing is sent to the vendor before payment");

  stripe.pay(sessionOf(orderId).id);
  // three app screens refresh at once: still exactly one vendor order
  const views = await Promise.all([1, 2, 3].map(() => t.action(api.prints.refresh, { orderId, token })));
  assert.ok(views.some((v) => v.state === "submitted"), JSON.stringify(views.map((v) => v.state)));
  assert.equal(vendorOf(orderId).length, 1, "one order at the vendor");
  const vendor = vendorOf(orderId)[0]!;
  assert.equal(vendor.downloadedMd5, createHash("md5").update(print.bytes).digest("hex"), "the vendor downloaded exactly our print file");
  assert.equal((vendor.request as { idempotencyKey: string }).idempotencyKey, orderId);
  const recipient = (vendor.request as { recipient: { address: { postalOrZipCode: string } } }).recipient;
  assert.equal(recipient.address.postalOrZipCode, "62701", "the address comes from Stripe");

  prodigi.progress(vendor.id, "production");
  assert.equal((await t.action(api.prints.refresh, { orderId, token })).state, "in_production");
  assert.equal(storage.objects.has(printKeyOf(orderId, "png")), false, "the print file is deleted once the vendor has it");
  prodigi.progress(vendor.id, "shipped");
  const shipped = await t.action(api.prints.refresh, { orderId, token });
  assert.equal(shipped.state, "shipped");
  assert.equal(shipped.title, "On its way");
  assert.deepEqual(shipped.shipments[0], { carrier: "USPS", trackingNumber: "9400111111111111111111", trackingUrl: "https://tools.usps.com/go/TrackConfirmAction?tLabels=9400111111111111111111", status: "shipped" });
  prodigi.progress(vendor.id, "complete");
  assert.equal((await t.action(api.prints.refresh, { orderId, token })).state, "complete");
  assert.equal(prodigi.createCalls, 1);
  assert.doesNotMatch(JSON.stringify(shipped), /prodigi|ord_|cs_test/i, "the customer sees no vendor or processor details");

  const trail = await t.as("ada").query(api.prints.events, { orderId });
  assert.deepEqual(
    trail.map((e) => e.to).filter((s, i, all) => s !== all[i - 1]),
    ["draft", "awaiting_payment", "paid", "submitting", "submitted", "in_production", "shipped", "complete"],
  );
  assert.ok(trail.some((e) => /gross margin \$/.test(e.note)), "the price decision is in the evidence trail");
  const fields = Object.keys(printOrders.shape).join(" ");
  assert.doesNotMatch(fields, /address|email|phone|name|recipient|postal|card/i, "no customer address, contact or card fields in our database");
  assert.doesNotMatch(JSON.stringify(trail), /Main St|62701|sam@example|Sam Rivera/, "nor in the evidence trail");
});

test("a mug and a double-sided cushion: the picture twice across the wrap; a phone case: portrait, never turned", async () => {
  const offer = await t.action(api.prints.offer, { variantId: "mug-11oz", countryCode: "US", source: "artwork", width: 1000, height: 1000 });
  assert.equal(offer.available, true, offer.message);
  assert.equal(offer.item, "$19.00");

  const mug = await ordered("mug-11oz", "artwork", await artworkBundle());
  await t.action(api.prints.checkout, { orderId: mug.orderId, token: mug.token });
  const png = PNG.sync.read(storage.objects.get(printKeyOf(mug.orderId, "png"))!.bytes);
  assert.deepEqual([png.width, png.height], [2670, 1110], "the vendor's whole wrap");
  const half = 1335;
  let differ = 0;
  for (let y = 0; y < png.height; y += 37) for (let x = 0; x < half; x += 23) if (png.data.readUInt32BE((y * png.width + x) * 4) !== png.data.readUInt32BE((y * png.width + x + half) * 4)) differ++;
  assert.equal(differ, 0, "both sides carry the same picture");

  const cushion = await ordered("cushion-14-linen", "photo", photoJpeg(4000, 3000));
  await t.action(api.prints.checkout, { orderId: cushion.orderId, token: cushion.token });
  const jpg = jpeg.decode(storage.objects.get(printKeyOf(cushion.orderId, "jpg"))!.bytes, { useTArray: true });
  assert.deepEqual([jpg.width, jpg.height], [6000, 3000], "two 3000×3000 squares from the photo's own pixels, not enlarged to the vendor's 4650×2325");

  const landscapeOnCase = await t.action(api.prints.offer, { variantId: "case-ip16", countryCode: "US", source: "photo", width: 4000, height: 3000 });
  assert.equal(landscapeOnCase.landscape, false, "a phone case is portrait whatever the photo");
  assert.ok((landscapeOnCase.cropLoss ?? 0) > 0.4, "so a landscape photo loses its sides, and the preview shows that");
});

test("the same order key twice is one order; a wrong token reads nothing; no secret, no access", async () => {
  const keys = newKeys();
  const args = { ...keys, variantId: "fineart-11x14", countryCode: "US", source: "photo" as const, contentType: "image/jpeg" as const, acknowledgeLowQuality: false };
  const a = await t.action(api.prints.start, args);
  const b = await t.action(api.prints.start, args);
  assert.equal(a.orderId, b.orderId, "a retried start (lost answer) is the same order");
  assert.equal(a.token, b.token);
  await assert.rejects(t.action(api.prints.start, { ...args, variantId: "poster-11x14" }), /already in use/, "the key can't be reused for another order");
  await assert.rejects(t.action(api.prints.refresh, { orderId: a.orderId, token: randomBytes(32).toString("base64url") }), /no such order/);
  assert.equal((await t.action(api.prints.refresh, { orderId: a.orderId, token: a.token })).state, "draft");
  delete process.env.PRINT_ORDER_SECRET;
  await assert.rejects(t.action(api.prints.refresh, { orderId: a.orderId, token: a.token }), /no such order/, "fails closed without the server secret");
});

test("each order records the application, tenant and customer it belongs to", async () => {
  const args = { variantId: "fineart-11x14", countryCode: "US", source: "photo" as const, contentType: "image/jpeg" as const, acknowledgeLowQuality: false };
  const guest = await t.action(api.prints.start, { ...newKeys(), ...args });
  const signedIn = await t.as("sam").action(api.prints.start, { ...newKeys(), ...args });
  // The record is internal (no surface reads it); the runtime's own internal call does.
  const read = async (orderId: string) => {
    const r = await t.runtime.call("prints:record", { orderId }, { principal: null, via: "test" as never, internal: true });
    assert.ok(r.ok, JSON.stringify(r));
    return r.value as { applicationId?: string; tenantId?: string; customerId?: string } | null;
  };
  const g = await read(guest.orderId);
  const s = await read(signedIn.orderId);
  assert.equal(g?.applicationId, "color-anything");
  assert.equal(g?.tenantId, "color-anything");
  assert.equal(g?.customerId, "guest");
  assert.equal(s?.customerId, "sam");

  // The token alone is not enough for a signed-in customer's order: another account, or no account, sees nothing.
  const mine = await t.as("sam").action(api.prints.refresh, { orderId: signedIn.orderId, token: signedIn.token });
  assert.equal(mine.orderId, signedIn.orderId);
  await assert.rejects(t.as("ada").action(api.prints.refresh, { orderId: signedIn.orderId, token: signedIn.token }), /no such order/i);
  await assert.rejects(t.action(api.prints.refresh, { orderId: signedIn.orderId, token: signedIn.token }), /no such order/i);
  // A guest order stays readable by whoever holds its token (the device that placed it).
  assert.equal((await t.action(api.prints.refresh, { orderId: guest.orderId, token: guest.token })).orderId, guest.orderId);
});

test("a photo: real pixels decide; a soft print needs acknowledgement; a too-small photo is refused", async () => {
  const ok = await t.action(api.prints.offer, { variantId: "fineart-11x14", countryCode: "US", source: "photo", width: 3300, height: 4200 });
  assert.equal(ok.quality, "great");
  const soft = await t.action(api.prints.offer, { variantId: "fineart-11x14", countryCode: "US", source: "photo", width: 1200, height: 1527 });
  assert.equal(soft.quality, "low");
  assert.equal(soft.needsAcknowledgement, true);
  const tiny = await t.action(api.prints.offer, { variantId: "fineart-11x14", countryCode: "US", source: "photo", width: 600, height: 764 });
  assert.equal(tiny.available, false);
  assert.match(tiny.message, /doesn't have enough detail/);

  // The app claimed a big photo but uploaded a small one: the server judges the file, not the claim.
  const small = await ordered("fineart-11x14", "photo", photoJpeg(1200, 1600));
  await assert.rejects(t.action(api.prints.checkout, { orderId: small.orderId, token: small.token }), /may look soft/);
  assert.equal(stripe.sessions.size > 0 ? sessionOf(small.orderId) : undefined, undefined, "no checkout without acknowledgement");
  const acknowledged = await ordered("fineart-11x14", "photo", photoJpeg(1200, 1600), { acknowledge: true });
  assert.ok((await t.action(api.prints.checkout, { orderId: acknowledged.orderId, token: acknowledged.token })).checkoutUrl);
  const kept = storage.objects.get(printKeyOf(acknowledged.orderId, "jpg"))!;
  const decoded = jpeg.decode(kept.bytes);
  assert.ok(decoded.width <= 1200 && decoded.height <= 1600, "never enlarged");
  assert.ok(Math.abs(decoded.width / decoded.height - 11 / 14) < 0.01, "cut to the print's shape");

  const tooSmall = await ordered("fineart-11x14", "photo", photoJpeg(600, 764), { acknowledge: true });
  await assert.rejects(t.action(api.prints.checkout, { orderId: tooSmall.orderId, token: tooSmall.token }), /doesn't have enough detail/);
});

test("the vendor creates the order but the answer is lost: settled by lookup, never a second order", async () => {
  const { orderId, token } = await ordered("fineart-11x14", "photo", photoJpeg(1650, 2100));
  await t.action(api.prints.checkout, { orderId, token });
  stripe.pay(sessionOf(orderId).id);
  const callsBefore = prodigi.createCalls;
  prodigi.nextCreate = "drop-after-create";
  const lost = await t.action(api.prints.refresh, { orderId, token });
  // The first pass leaves it unknown; it may settle in the same refresh's next step.
  assert.ok(["submit_unknown", "submitted"].includes(lost.state), lost.state);
  const settled = await t.action(api.prints.refresh, { orderId, token });
  assert.equal(settled.state, "submitted");
  assert.equal(vendorOf(orderId).length, 1);
  assert.equal(prodigi.createCalls - callsBefore, 1, "found by lookup, so never sent a second time");
  const trail = await t.as("ada").query(api.prints.events, { orderId });
  assert.ok(trail.some((e) => e.to === "submit_unknown"));
  assert.ok(trail.some((e) => /found at the vendor/.test(e.note)));
});

test("the vendor is down when payment lands: retried later with the same key, made once", async () => {
  const { orderId, token } = await ordered("fineart-11x14", "photo", photoJpeg(1650, 2100));
  await t.action(api.prints.checkout, { orderId, token });
  stripe.pay(sessionOf(orderId).id);
  const before = prodigi.createCalls;
  prodigi.nextCreate = "500";
  const r1 = await t.action(api.prints.refresh, { orderId, token });
  assert.equal(r1.state, "submit_unknown");
  // Straight away: the vendor's search may not show the order yet, so nothing is sent again.
  const r2 = await t.action(api.prints.refresh, { orderId, token });
  assert.equal(r2.state, "submit_unknown");
  assert.equal(prodigi.createCalls - before, 1, "never resent before the vendor's records have settled");
  // Six minutes later the vendor still has no such order: sent again, with the same key, once.
  const realNow = Date.now;
  Date.now = () => realNow() + 6 * 60_000;
  try {
    const r3 = await t.action(api.prints.refresh, { orderId, token });
    assert.equal(r3.state, "submitted");
    assert.equal(r3.title, "Order placed");
  } finally {
    Date.now = realNow;
  }
  assert.equal(vendorOf(orderId).length, 1);
  assert.equal(prodigi.createCalls - before, 2);
});

test("the vendor refuses the order after payment: refunded automatically, once", async () => {
  const { orderId, token } = await ordered("fineart-11x14", "photo", photoJpeg(1650, 2100));
  await t.action(api.prints.checkout, { orderId, token });
  stripe.pay(sessionOf(orderId).id);
  prodigi.nextCreate = "reject";
  const v = await t.action(api.prints.refresh, { orderId, token });
  assert.equal(v.state, "refunded");
  await t.action(api.prints.refresh, { orderId, token });
  assert.equal(stripe.refunds.filter((r) => r.payment_intent === `pi_${sessionOf(orderId).id}`).length, 1);
  const trail = await t.as("ada").query(api.prints.events, { orderId });
  assert.deepEqual(trail.map((e) => e.to).slice(-3), ["submitting", "fulfillment_failed", "refunded"]);
});

test("cancelling: before payment nothing is charged; after payment it is refunded; once in production it can't be", async () => {
  const unpaid = await ordered("fineart-11x14", "photo", photoJpeg(1650, 2100));
  await t.action(api.prints.checkout, { orderId: unpaid.orderId, token: unpaid.token });
  const c1 = await t.action(api.prints.cancel, { orderId: unpaid.orderId, token: unpaid.token });
  assert.equal(c1.ok, true);
  assert.equal(c1.order.state, "expired");
  assert.equal(sessionOf(unpaid.orderId).status, "expired");
  assert.equal(storage.objects.has(printKeyOf(unpaid.orderId, "jpg")), false);

  const paid = await ordered("fineart-11x14", "photo", photoJpeg(1650, 2100));
  await t.action(api.prints.checkout, { orderId: paid.orderId, token: paid.token });
  stripe.pay(sessionOf(paid.orderId).id);
  await t.action(api.prints.refresh, { orderId: paid.orderId, token: paid.token });
  const c2 = await t.action(api.prints.cancel, { orderId: paid.orderId, token: paid.token });
  assert.equal(c2.ok, true);
  assert.equal(c2.order.state, "refunded");
  assert.equal(vendorOf(paid.orderId)[0]!.stage, "Cancelled");

  const made = await ordered("fineart-11x14", "photo", photoJpeg(1650, 2100));
  await t.action(api.prints.checkout, { orderId: made.orderId, token: made.token });
  stripe.pay(sessionOf(made.orderId).id);
  await t.action(api.prints.refresh, { orderId: made.orderId, token: made.token });
  prodigi.progress(vendorOf(made.orderId)[0]!.id, "production");
  const c3 = await t.action(api.prints.cancel, { orderId: made.orderId, token: made.token });
  assert.equal(c3.ok, false);
  assert.match(c3.message, /already being made/);
  assert.equal(c3.order.state, "in_production");
});

test("an abandoned checkout expires unpaid: nothing sent, files deleted", async () => {
  const { orderId, token } = await ordered("fineart-11x14", "photo", photoJpeg(1650, 2100));
  await t.action(api.prints.checkout, { orderId, token });
  sessionOf(orderId).status = "expired";
  const v = await t.action(api.prints.refresh, { orderId, token });
  assert.equal(v.state, "expired");
  assert.equal(v.title, "Not ordered");
  assert.equal(vendorOf(orderId).length, 0);
  assert.equal(storage.objects.has(printKeyOf(orderId, "jpg")), false);
});

test("a payment that doesn't match the order is held for a person, never sent", async () => {
  const { orderId, token } = await ordered("fineart-11x14", "photo", photoJpeg(1650, 2100));
  await t.action(api.prints.checkout, { orderId, token });
  stripe.pay(sessionOf(orderId).id, { amount_total: 100 });
  const v = await t.action(api.prints.refresh, { orderId, token });
  assert.equal(v.state, "needs_attention");
  assert.equal(vendorOf(orderId).length, 0);
});

test("a vendor price rise that would lose money: offered as unavailable, and checkout refuses", async () => {
  prodigi.centsPerSqIn = 40; // 11×14 would cost $61.60 to make: more than the $39 retail
  const offer = await t.action(api.prints.offer, { variantId: "fineart-11x14", countryCode: "US", source: "artwork", width: 1000, height: 1000 });
  assert.equal(offer.available, false);
  const { orderId, token } = await ordered("fineart-11x14", "artwork", await artworkBundle());
  await assert.rejects(t.action(api.prints.checkout, { orderId, token }), /isn't available to your country/);
});

test("operators reconcile every open order; customers and guests cannot", async () => {
  const { orderId, token } = await ordered("fineart-11x14", "photo", photoJpeg(1650, 2100));
  await t.action(api.prints.checkout, { orderId, token });
  stripe.pay(sessionOf(orderId).id);
  const result = await t.as("ada").action(api.prints.reconcile, {});
  assert.equal(result[orderId], "submitted");
  await assert.rejects(t.action(api.prints.reconcile, {}), /./);
  await assert.rejects(t.as("sam").action(api.prints.reconcile, {}), /./);
});

test("a payment or vendor failure never shows the customer a vendor's name, an HTTP code or credentials", async () => {
  // Found by the screenshot run: a rejected Stripe key reached the customer as "stripe refused the credentials (HTTP 401)".
  configure({ STRIPE_SECRET_KEY: "sk_test_wrong" });
  const { orderId, token } = await ordered("fineart-11x14", "photo", photoJpeg(1650, 2100));
  await assert.rejects(t.action(api.prints.checkout, { orderId, token }), (e: Error) => /isn't available right now/.test(e.message) && !/stripe|prodigi|http|401|credential/i.test(e.message));
  configure({ PRODIGI_API_KEY: "wrong" });
  const offer = await t.action(api.prints.offer, { variantId: "fineart-11x14", countryCode: "US", source: "photo", width: 3300, height: 4200 });
  assert.equal(offer.available, false);
  assert.doesNotMatch(offer.message, /stripe|prodigi|http|401|credential/i);
});
