/**
 * Print orders: a person turns their own photo, or their finished picture, into a physical product, pays once, and the
 * vendor makes and ships it. Color Anything holds no stock and ships nothing.
 *
 * The order lifecycle (records, evidence trail, tokens, storage, quality and margin checks, Stripe checkout, vendor
 * submission with idempotency and settlement, tracking, cancellation, refunds, reconciliation) is the shared physical-
 * commerce service, `defineOrderService` from @feltdb/commerce/feltkit, the same one every Boundry application uses.
 * Prodigi is reached only through @appport/prodigi (feltkit/print/config.ts).
 *
 * What stays here is Color Anything's own: its catalog and retail prices (shared/print/catalog.ts), how a photo or a
 * finished picture becomes a print file (feltkit/print/photo.ts, render.ts), and the words its customers see.
 * Orders stay in this app's FeltDB, in the collections they always lived in (`printOrders`, `printEvents`).
 */
import { fail, s, type FunctionDefinition } from "@feltdb/feltkit";
import { defineOrderService, type OrderFunctions, type SellableVariant, type SourceKindSpec } from "@feltdb/commerce/feltkit";
import { app } from "./app.js";
import { CATEGORIES, GROUPS, SELL_TO, STORE_CURRENCY, VARIANTS, layoutOf, sourcesFor, turnableOf, variantById, type Variant } from "../shared/print/catalog.js";
import { formatMoney, money } from "../shared/print/money.js";
import { readConfig } from "./print/config.js";
import { inspectPhoto, preparePhoto, PHOTO_MAX_BYTES } from "./print/photo.js";
import { BUNDLE_MAX_BYTES, openBundle, pageCrop, pageSize, renderPng } from "./print/render.js";

const categoryOf = (v: Variant) => CATEGORIES.find((c) => c.id === v.category);

function sellable(v: Variant): SellableVariant {
  return {
    id: v.id,
    retail: v.retailUsd,
    shortIn: v.shortIn,
    longIn: v.longIn,
    layout: layoutOf(v),
    turnable: turnableOf(v),
    productionDays: v.productionDays,
    title: `${categoryOf(v)?.title ?? "Print"}, ${v.label}${v.detail ? `, ${v.detail}` : ""}`,
  };
}

const kinds: Record<"photo" | "artwork", SourceKindSpec> = {
  photo: {
    contentTypes: ["image/jpeg", "image/png"],
    maxBytes: PHOTO_MAX_BYTES,
    quality: "photo",
    label: "Your photo",
    async open(bytes) {
      const info = inspectPhoto(bytes);
      return {
        size: info.upright,
        render: async (assessment, copies) => {
          const p = preparePhoto(bytes, assessment.output, copies);
          return { bytes: p.bytes, type: p.type, ext: p.ext, width: p.size.width, height: p.size.height };
        },
      };
    },
  },
  artwork: {
    contentTypes: ["application/json"],
    maxBytes: BUNDLE_MAX_BYTES,
    quality: "artwork",
    label: "Your Color Anything picture",
    async open(bytes) {
      const { page, bundle } = openBundle(bytes);
      return {
        size: pageSize(page),
        render: async (assessment, copies) => {
          const png = await renderPng(page, bundle.mono, assessment.output, pageCrop(page, assessment.output), assessment.ppi, undefined, copies);
          return { bytes: png, type: "image/png", ext: "png", width: assessment.output.width * copies, height: assessment.output.height };
        },
      };
    },
  },
};

const orders = defineOrderService(app, {
  s,
  fail,
  module: "prints",
  applicationId: "color-anything",
  collections: { orders: "printOrders", events: "printEvents" },
  operatorAccess: "prints.operate",
  currency: STORE_CURRENCY,
  countries: SELL_TO,
  variant: (id) => {
    const v = variantById(id);
    return v ? sellable(v) : undefined;
  },
  sources: (variant, countryCode) => sourcesFor(variantById(variant.id)!, countryCode),
  kinds,
  config: readConfig,
  returnPath: (id, outcome) => `/print/${id}/${outcome}`,
  checkoutItem: (variant, kind) => {
    const v = variantById(variant.id)!;
    return {
      name: `${categoryOf(v)!.title}, ${v.label}`,
      description: `${v.detail ? `${v.detail}. ` : ""}${kinds[kind as "photo" | "artwork"].label}, printed and shipped to you.`,
    };
  },
  paymentDescription: (id) => `Color Anything print ${id}`,
  logPrefix: "[prints]",
  messages: {
    notConfigured: "Print ordering isn't available right now.",
    unavailable: "Printing isn't available right now. Please try again later. You haven't been charged.",
    wrongContentType: "A finished picture is uploaded as its shapes; a photo as JPEG or PNG.",
  },
});

export const printOrders = orders.collections.orders;
export const printEvents = orders.collections.events;
type Typed = { [K in keyof OrderFunctions]: FunctionDefinition<OrderFunctions[K]["kind"], OrderFunctions[K]["args"], OrderFunctions[K]["result"]> };
export const { move, create, record, open, events, offer, start, checkout, refresh, cancel, reconcile } = orders.functions as Typed;

/** What can be ordered. Static: no vendor call, no network needed beyond reaching this server. */
export const catalog = app.query({
  access: "public",
  args: {},
  handler: async () => {
    const { open, test } = orders.isOpen();
    return {
      open,
      test,
      groups: GROUPS.map((g) => ({ id: g.id as string, title: g.title })),
      categories: CATEGORIES.map((c) => ({ id: c.id as string, group: c.group as string, title: c.title, blurb: c.blurb, choose: c.choose })),
      variants: VARIANTS.map((v) => ({
        id: v.id,
        category: v.category as string,
        label: v.label,
        detail: v.detail ?? null,
        from: formatMoney(money(v.retailUsd, STORE_CURRENCY)),
        shortIn: v.shortIn,
        longIn: v.longIn,
        // The picture's fixed shape on products that don't turn (width, height in inches); null for wall art.
        shape: turnableOf(v) ? null : (v.shape ?? { width: v.shortIn, height: v.longIn }),
        bothSides: layoutOf(v) === "both-sides",
      })),
      countries: SELL_TO.map((c) => ({ code: c.code, name: c.name })),
    };
  },
});
