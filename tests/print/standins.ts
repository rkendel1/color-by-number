/**
 * Local HTTP stand-ins for Prodigi, Stripe and S3-compatible storage, for the order-service tests. They follow the
 * documented behaviour the adapters rely on (Prodigi idempotencyKey → AlreadyExists; Stripe Idempotency-Key replay and
 * parameter check; S3 presigned URLs, whose signatures are re-computed and checked here). They are NOT the vendors:
 * results against the real APIs are in docs/print-fulfillment/api-test-log.md.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import { presign, type StorageConfig } from "../../feltkit/print/storage.js";

async function body(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

const json = (res: ServerResponse, status: number, value: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
};

async function listen(server: Server): Promise<string> {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

// ------------------------------------------------------------------ storage

export class StorageStandIn {
  objects = new Map<string, { bytes: Buffer; type: string }>();
  refused: string[] = [];
  deleted: string[] = [];
  server = createServer((req, res) => void this.handle(req, res));
  config!: StorageConfig;

  async start(): Promise<StorageConfig> {
    const endpoint = await listen(this.server);
    this.config = { endpoint, bucket: "prints", region: "auto", accessKeyId: "AKID", secretAccessKey: "SECRET" };
    return this.config;
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url!, this.config.endpoint);
    const q = url.searchParams;
    const key = decodeURIComponent(url.pathname.replace(/^\/prints\//, ""));
    const stamp = q.get("X-Amz-Date") ?? "";
    const at = new Date(`${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`);
    const expires = Number(q.get("X-Amz-Expires"));
    const signed = (q.get("X-Amz-SignedHeaders") ?? "").split(";").filter((h) => h !== "host");
    const headers = Object.fromEntries(signed.map((h) => [h, String(req.headers[h] ?? "")]));
    const expected = new URL(presign(this.config, req.method as "GET", key, expires, at, headers)).searchParams.get("X-Amz-Signature");
    if (!expected || expected !== q.get("X-Amz-Signature") || Date.now() > at.getTime() + expires * 1000) {
      this.refused.push(`${req.method} ${key}`);
      res.writeHead(403).end("SignatureDoesNotMatch");
      return;
    }
    if (req.method === "PUT") {
      this.objects.set(key, { bytes: await body(req), type: String(req.headers["content-type"] ?? "") });
      res.writeHead(200).end();
    } else if (req.method === "GET") {
      const o = this.objects.get(key);
      if (!o) return void res.writeHead(404).end();
      res.writeHead(200, { "content-type": o.type }).end(o.bytes);
    } else if (req.method === "DELETE") {
      this.objects.delete(key);
      this.deleted.push(key);
      res.writeHead(204).end();
    } else res.writeHead(405).end();
  }
}

// ------------------------------------------------------------------ Prodigi

export interface StandInOrder {
  id: string;
  merchantReference: string;
  idempotencyKey: string;
  request: Record<string, unknown>;
  stage: "InProgress" | "Complete" | "Cancelled";
  details: Record<string, string>;
  shipments: unknown[];
  downloadedMd5: string | null;
  downloaded: Buffer | null;
}

export class ProdigiStandIn {
  orders = new Map<string, StandInOrder>();
  byKey = new Map<string, string>();
  createCalls = 0;
  /** What the next create does: answer normally, create then drop the connection, refuse, or be unreachable (500). */
  nextCreate: "ok" | "drop-after-create" | "reject" | "500" = "ok";
  /** Items cost per square inch of print, in cents; shipping flat. */
  centsPerSqIn = 8;
  shippingCents = 600;
  server = createServer((req, res) => void this.handle(req, res));
  url = "";
  apiKey = "prodigi-test-key";

  async start(): Promise<string> {
    this.url = await listen(this.server);
    return this.url;
  }

  private inches(sku: string): [number, number] {
    const m = /(\d+)X(\d+)/i.exec(sku);
    return m ? [Number(m[1]), Number(m[2])] : [8, 10];
  }

  private view(o: StandInOrder) {
    return { id: o.id, merchantReference: o.merchantReference, status: { stage: o.stage, details: o.details, issues: [] }, shipments: o.shipments, charges: [], items: o.request.items };
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    if (req.headers["x-api-key"] !== this.apiKey) return json(res, 401, { statusText: "Unauthorized", statusCode: 401 });
    const url = new URL(req.url!, this.url);
    const path = url.pathname;
    let m: RegExpExecArray | null;
    if (req.method === "GET" && (m = /^\/v4\.0\/products\/(.+)$/.exec(path))) {
      const sku = decodeURIComponent(m[1]!);
      // Products whose print area is not simply their size at 300 ppi, with the geometry Prodigi's sandbox gives.
      const real = REAL_GEOMETRY[sku];
      if (real) {
        const variants = [{ attributes: Object.fromEntries(Object.entries(real.attributes).map(([k, v]) => [k, v[0]!])), shipsTo: ["US", "CA", "GB", "AU", "IE", "DE", "FR", "NL"], printAreaSizes: { default: { horizontalResolution: real.area[0], verticalResolution: real.area[1] } } }];
        return json(res, 200, { outcome: "Ok", product: { sku, description: sku, productDimensions: real.dimensions, attributes: real.attributes, printAreas: { default: { required: false } }, variants } });
      }
      const [w, h] = this.inches(sku);
      const attributes: Record<string, string[]> = sku.includes("CAN") ? { wrap: ["Black", "ImageWrap", "MirrorWrap", "White"] } : sku.includes("CFP") ? { color: ["black", "white"] } : sku.includes("MET") ? { finish: ["high gloss", "satin"] } : {};
      const variants = (Object.keys(attributes).length ? attributes[Object.keys(attributes)[0]!]!.map((v) => ({ [Object.keys(attributes)[0]!]: v })) : [{}]).map((a) => ({
        attributes: a,
        shipsTo: ["US", "CA", "GB", "AU", "IE", "DE", "FR", "NL"],
        printAreaSizes: { default: { horizontalResolution: w * 300, verticalResolution: h * 300 } },
      }));
      return json(res, 200, { outcome: "Ok", product: { sku, description: sku, productDimensions: { width: w, height: h, units: "in" }, attributes, printAreas: { default: { required: true } }, variants } });
    }
    if (req.method === "POST" && path === "/v4.0/quotes") {
      const q = JSON.parse((await body(req)).toString());
      const [w, h] = this.inches(q.items[0].sku);
      const items = (w * h * this.centsPerSqIn) / 100;
      const ship = this.shippingCents / 100;
      const cost = (n: number) => ({ amount: n.toFixed(2), currency: q.currencyCode });
      return json(res, 200, {
        outcome: "Created",
        quotes: ["Budget", "Standard", "Express"].map((method, i) => ({
          shipmentMethod: method,
          costSummary: { items: cost(items), shipping: cost(ship + i * 4), totalTax: cost(0), totalCost: cost(items + ship + i * 4) },
          shipments: [{ carrier: { name: "USPS", service: method }, fulfillmentLocation: { countryCode: "US", labCode: "us1" }, cost: cost(ship + i * 4), items: ["qit_1"] }],
        })),
      });
    }
    if (req.method === "POST" && path === "/v4.0/orders") {
      this.createCalls++;
      const order = JSON.parse((await body(req)).toString());
      const mode = this.nextCreate;
      this.nextCreate = "ok";
      if (mode === "500") return json(res, 500, { outcome: "InternalServerError" });
      if (mode === "reject") return json(res, 400, { outcome: "ValidationFailed", failures: { "items[0].assets[0].url": [{ code: "NotAvailable" }] } });
      const existing = this.byKey.get(order.idempotencyKey);
      if (existing) return json(res, 200, { outcome: "AlreadyExists", order: this.view(this.orders.get(existing)!) });
      // Like Prodigi: fetch the asset with a plain GET from its public URL.
      const asset = order.items[0].assets[0];
      const got = await fetch(asset.url);
      const downloaded = got.status === 200 ? Buffer.from(await got.arrayBuffer()) : null;
      const id = `ord_${100000 + this.orders.size}`;
      const o: StandInOrder = {
        id,
        merchantReference: order.merchantReference,
        idempotencyKey: order.idempotencyKey,
        request: order,
        stage: "InProgress",
        details: { downloadAssets: downloaded ? "Complete" : "Error", printReadyAssetsPrepared: "NotStarted", allocateProductionLocation: "NotStarted", inProduction: "NotStarted", shipping: "NotStarted" },
        shipments: [],
        downloadedMd5: downloaded ? createHash("md5").update(downloaded).digest("hex") : null,
        downloaded,
      };
      this.orders.set(id, o);
      this.byKey.set(order.idempotencyKey, id);
      if (mode === "drop-after-create") {
        req.socket.destroy(); // created, but the answer never arrives
        return;
      }
      return json(res, 200, { outcome: "Created", order: this.view(o) });
    }
    if (req.method === "GET" && path === "/v4.0/orders") {
      const refs = (url.searchParams.get("merchantReferences") ?? "").split(",");
      return json(res, 200, { outcome: "Ok", orders: [...this.orders.values()].filter((o) => refs.includes(o.merchantReference)).map((o) => this.view(o)), hasMore: false });
    }
    if (req.method === "GET" && (m = /^\/v4\.0\/orders\/([^/]+)$/.exec(path))) {
      const o = this.orders.get(m[1]!);
      return o ? json(res, 200, { outcome: "Ok", order: this.view(o) }) : json(res, 404, { outcome: "EntityNotFound" });
    }
    if (req.method === "POST" && (m = /^\/v4\.0\/orders\/([^/]+)\/actions\/cancel$/.exec(path))) {
      const o = this.orders.get(m[1]!);
      if (!o) return json(res, 404, { outcome: "EntityNotFound" });
      if (o.details.inProduction !== "NotStarted") return json(res, 200, { outcome: "ActionNotAvailable" });
      o.stage = "Cancelled";
      return json(res, 200, { outcome: "Cancelled", order: this.view(o) });
    }
    json(res, 404, { outcome: "EndpointDoesNotExist" });
  }

  /** Moves an order along as the lab would. */
  progress(id: string, step: "production" | "shipped" | "complete") {
    const o = this.orders.get(id)!;
    if (step === "production") o.details = { ...o.details, printReadyAssetsPrepared: "Complete", allocateProductionLocation: "Complete", inProduction: "InProgress" };
    if (step === "shipped" || step === "complete") {
      o.details = { ...o.details, inProduction: "Complete", shipping: "Complete" };
      o.shipments = [{ id: "shp_1", status: "Shipped", carrier: { name: "USPS", service: "Ground Advantage" }, dispatchDate: "2026-12-16T10:00:00Z", tracking: { number: "9400111111111111111111", url: "https://tools.usps.com/go/TrackConfirmAction?tLabels=9400111111111111111111" }, items: [] }];
    }
    if (step === "complete") o.stage = "Complete";
  }
}

// ------------------------------------------------------------------ Stripe

export interface StandInSession {
  id: string;
  params: string;
  status: "open" | "complete" | "expired";
  payment_status: "paid" | "unpaid";
  amount_total: number;
  currency: string;
  payment_intent: string | null;
  url: string;
  collected_information: unknown;
  customer_details: unknown;
}

export class StripeStandIn {
  sessions = new Map<string, StandInSession>();
  idempotency = new Map<string, { params: string; status: number; body: unknown }>();
  refunds: Array<{ id: string; payment_intent: string }> = [];
  createCalls = 0;
  server = createServer((req, res) => void this.handle(req, res));
  url = "";
  secret = "sk_test_standin";

  async start(): Promise<string> {
    this.url = await listen(this.server);
    return this.url;
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    if (req.headers.authorization !== `Bearer ${this.secret}`) return json(res, 401, { error: { type: "invalid_request_error", message: "Invalid API Key provided" } });
    const url = new URL(req.url!, this.url);
    const raw = (await body(req)).toString();
    const key = req.headers["idempotency-key"] as string | undefined;
    if (req.method === "POST" && key) {
      const seen = this.idempotency.get(key);
      if (seen) {
        if (seen.params !== raw) return json(res, 400, { error: { type: "idempotency_error", message: "Keys for idempotent requests can only be used with the same parameters they were first used with." } });
        return json(res, seen.status, seen.body);
      }
    }
    const answer = (status: number, value: unknown) => {
      if (req.method === "POST" && key) this.idempotency.set(key, { params: raw, status, body: value });
      json(res, status, value);
    };
    const form = new URLSearchParams(raw);
    let m: RegExpExecArray | null;
    if (req.method === "POST" && url.pathname === "/v1/checkout/sessions") {
      this.createCalls++;
      const amount = Number(form.get("line_items[0][price_data][unit_amount]")) + Number(form.get("line_items[1][price_data][unit_amount]"));
      const id = `cs_test_${this.sessions.size + 1}`;
      const s: StandInSession = { id, params: raw, status: "open", payment_status: "unpaid", amount_total: amount, currency: form.get("line_items[0][price_data][currency]")!, payment_intent: null, url: `https://checkout.stripe.test/c/pay/${id}`, collected_information: null, customer_details: null };
      this.sessions.set(id, s);
      return answer(200, s);
    }
    if (req.method === "GET" && (m = /^\/v1\/checkout\/sessions\/([^/]+)$/.exec(url.pathname))) {
      const s = this.sessions.get(m[1]!);
      return s ? json(res, 200, s) : json(res, 404, { error: { message: "No such checkout.session" } });
    }
    if (req.method === "POST" && (m = /^\/v1\/checkout\/sessions\/([^/]+)\/expire$/.exec(url.pathname))) {
      const s = this.sessions.get(m[1]!);
      if (!s) return answer(404, { error: { message: "No such checkout.session" } });
      if (s.status !== "open") return answer(400, { error: { message: "Only Checkout Sessions with a status in [\"open\"] can be expired." } });
      s.status = "expired";
      return answer(200, { ...s, url: null });
    }
    if (req.method === "POST" && url.pathname === "/v1/refunds") {
      const r = { id: `re_${this.refunds.length + 1}`, payment_intent: form.get("payment_intent")!, status: "succeeded" };
      this.refunds.push(r);
      return answer(200, r);
    }
    json(res, 404, { error: { message: "Unrecognized request URL" } });
  }

  /** The customer pays on Stripe's page, giving this address. */
  pay(id: string, overrides: Partial<StandInSession> = {}) {
    const s = this.sessions.get(id)!;
    Object.assign(s, {
      status: "complete",
      payment_status: "paid",
      payment_intent: `pi_${id}`,
      customer_details: { email: "sam@example.com", name: "Sam Rivera", phone: "+15555550100" },
      collected_information: { shipping_details: { name: "Sam Rivera", address: { line1: "1 Main St", line2: null, city: "Springfield", state: "IL", postal_code: "62701", country: "US" } } },
      ...overrides,
    });
  }
}

export async function stopAll(...servers: Array<{ server: Server }>) {
  for (const s of servers) await new Promise<void>((r) => s.server.close(() => r()));
}

/** Prodigi sandbox product details, 2026-12-14 (docs/print-fulfillment/api-test-log.json). */
const REAL_GEOMETRY: Record<string, { dimensions: { width: number; height: number; units: string }; area: [number, number]; attributes: Record<string, string[]> }> = {
  "GLOBAL-MUG-W": { dimensions: { width: 22.86, height: 9.483, units: "cm" }, area: [2670, 1110], attributes: { color: ["white"], size: ["313ml / 11oz"] } },
  "GLOBAL-CUSH-14X14-LIN-DUAL": { dimensions: { width: 14, height: 14, units: "in" }, area: [4650, 2325], attributes: { finish: ["fibre"], paperType: ["Linen"], style: ["Double-sided"] } },
  "GLOBAL-TECH-IP16-CS-G": { dimensions: { width: 4, height: 6.8, units: "in" }, area: [1209, 2049], attributes: { brand: ["Apple"], finish: ["gloss"], size: ["iphone 16"], style: ["Snap"] } },
};
