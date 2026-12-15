// The print flow end to end, as screenshots: the REAL native screens (native/App.tsx, native/Order.tsx, rendered with
// react-native-web) against the REAL order service (feltkit/prints.ts, in a FeltKit development instance), the REAL web
// return page, and local STAND-INS for Prodigi, Stripe and S3 storage (tests/print/standins.ts; no keys, no money).
// The payment page is a clearly labelled stand-in for Stripe Checkout: no Stripe key was provided.
//
// Run: node --import tsx scripts/print-flow/run.mts        Writes docs/print-fulfillment/screenshots/*.png and flow.json
// Needs the generated native project (`npx feltkit build ios`, for the app's own dependencies); installs react-native-web
// into .feltkit/print-flow on first run. Browser-only concessions, all harness-side: web security is off in the test browser
// (an iOS app makes cross-origin requests freely; a browser page may not), and "Back to the app" is a tab switch.
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import type { Page } from "playwright";
import jpeg from "jpeg-js";
import { startDev } from "@feltdb/feltkit/server";
import { bundle } from "./bundle.mts";
import { ProdigiStandIn, StorageStandIn, StripeStandIn } from "../../tests/print/standins.ts";
import { converted } from "../../tests/conversion/helpers.ts";
import { fixture } from "../../src/conversion/fixtures/synthetic.ts";
import { buildUserRecord } from "../../src/pictures/userPictures.ts";

// The container's preinstalled Playwright (require()-able from anywhere); not a dependency of this project.
const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const ROOT = new URL("../../", import.meta.url).pathname;
const WORK = join(ROOT, ".feltkit/print-flow");
const OUT = join(ROOT, "docs/print-fulfillment/screenshots");
const DEV_PORT = Number(process.env.PORT ?? 4188);
const HARNESS_PORT = DEV_PORT + 2;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- dependencies and bundle
if (!existsSync(join(ROOT, ".feltkit/native/node_modules"))) throw new Error("No generated native project: run `npx feltkit build ios` first.");
if (!existsSync(join(WORK, "node_modules/react-native-web"))) {
  mkdirSync(WORK, { recursive: true });
  writeFileSync(join(WORK, "package.json"), '{"name":"print-flow-harness","private":true}\n');
  execSync("npm install --no-audit --no-fund --legacy-peer-deps react-native-web@0.21 react-dom@19.3.0", { cwd: WORK, stdio: "inherit" });
}
await bundle(join(WORK, "app.js"));

// ---------------------------------------------------------------- a finished picture on the "phone"
// The test picture (synthetic "flowers"), converted by the real converter and fully colored. Its "original photo" is the
// same synthetic image at a phone camera's size (4032 × 3024), so the photo path has something real-sized to check.
const result = await converted("flowers", "simple");
const ID = "u_garden";
const record = buildUserRecord({ id: ID, title: "Garden flowers", result, original: null, crop: { preset: "whole", zoom: 1, cx: 0.5, cy: 0.5, x: 0, y: 0, width: 1, height: 1 }, createdAt: "2026-12-14T09:00:00Z" });
const photo = (() => {
  const src = fixture("flowers").image;
  const [W, H] = [4032, 3024];
  const data = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = ((Math.floor((y * src.height) / H) * src.width + Math.floor((x * src.width) / W)) * 4) as number;
      data.set([src.data[i]!, src.data[i + 1]!, src.data[i + 2]!, 255], (y * W + x) * 4);
    }
  return jpeg.encode({ width: W, height: H, data }, 88).data as Buffer;
})();
const files = [
  { path: `/doc/pictures/${ID}.json`, text: JSON.stringify({ ...record, source: { type: "image/jpeg", data: "" } }) },
  { path: `/doc/pictures/${ID}.original`, url: "/fixture/photo.jpg" },
  {
    path: `/doc/progress-${ID}.json`,
    text: JSON.stringify({ v: 1, pageId: ID, filled: result.document.regions.map((r) => r.id), selectedColorId: null, undo: [], redo: [], completedAt: "2026-12-14T10:00:00Z", updatedAt: "2026-12-14T10:00:00Z" }),
  },
  { path: "/doc/preferences.json", text: JSON.stringify({ welcomed: true }) },
];

// ---------------------------------------------------------------- stand-ins and the real server
const storage = new StorageStandIn();
const prodigi = new ProdigiStandIn();
const stripe = new StripeStandIn();
const s3 = await storage.start();
Object.assign(process.env, {
  PRINT_ORDER_SECRET: randomBytes(32).toString("base64url"),
  PRODIGI_API_KEY: prodigi.apiKey,
  PRODIGI_BASE_URL: await prodigi.start(),
  STRIPE_SECRET_KEY: stripe.secret,
  STRIPE_BASE_URL: await stripe.start(),
  PRINT_STORAGE_ENDPOINT: s3.endpoint,
  PRINT_STORAGE_BUCKET: s3.bucket,
  PRINT_STORAGE_REGION: s3.region,
  PRINT_STORAGE_ACCESS_KEY_ID: s3.accessKeyId,
  PRINT_STORAGE_SECRET_ACCESS_KEY: s3.secretAccessKey,
  PRINT_RETURN_URL: `http://localhost:${DEV_PORT}/`,
});
rmSync(join(ROOT, ".feltkit/development"), { recursive: true, force: true });
const dev = await startDev({ projectDir: ROOT, port: DEV_PORT, logger: { info() {}, warn() {}, error: (...a: unknown[]) => console.error(...a), debug() {} } as never });
const BASE = `http://localhost:${DEV_PORT}`;
for (let i = 0; i < 100; i++) {
  try {
    if ((await fetch(`${BASE}/`)).ok) break;
  } catch {}
  await sleep(300);
}

// The harness page: the bundle, the fixture, and the stand-in payment's "Pay" endpoint. Everything else goes to the
// FeltKit instance, so the app talks to it same-origin, as the iOS app talks to its instance.
const harness = createServer(async (req, res) => {
  const url = new URL(req.url!, `http://localhost:${HARNESS_PORT}`);
  if (url.pathname === "/") return res.writeHead(200, { "content-type": "text/html" }).end(HTML);
  if (url.pathname === "/app.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(await readFile(join(WORK, "app.js")));
  if (url.pathname === "/fixture/files.json") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(files));
  if (url.pathname === "/fixture/photo.jpg") return res.writeHead(200, { "content-type": "image/jpeg" }).end(photo);
  const pay = /^\/test-pay\/([^/]+)$/.exec(url.pathname);
  if (pay && req.method === "POST") {
    stripe.pay(pay[1]!);
    const params = new URLSearchParams(stripe.sessions.get(pay[1]!)!.params);
    return res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" }).end(JSON.stringify({ next: params.get("success_url") }));
  }
  // Proxy to the FeltKit instance (streams included).
  const upstream = await fetch(`${BASE}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body: req.method === "GET" || req.method === "HEAD" ? undefined : (req as unknown as BodyInit), duplex: "half" } as RequestInit);
  res.writeHead(upstream.status, Object.fromEntries([...upstream.headers].filter(([k]) => !["content-encoding", "content-length", "transfer-encoding"].includes(k))));
  if (!upstream.body) return res.end();
  for await (const chunk of upstream.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
  res.end();
});
await new Promise<void>((r) => harness.listen(HARNESS_PORT, "127.0.0.1", r));
const HTML = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Color Anything (iOS screens, browser harness)</title>
<style>html,body,#root{height:100%;margin:0}body{background:#f6efe3;font-family:-apple-system,system-ui,sans-serif}#root{display:flex}</style></head>
<body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`;

// The stand-in payment page, served for the stand-in's checkout URL. It says what it is.
function checkoutPage(sessionId: string): string {
  const p = new URLSearchParams(stripe.sessions.get(sessionId)!.params);
  const line = (i: number) => ({ name: p.get(`line_items[${i}][price_data][product_data][name]`), amount: Number(p.get(`line_items[${i}][price_data][unit_amount]`)) });
  const items = [line(0), line(1)].filter((l) => l.name);
  const total = items.reduce((s, l) => s + l.amount, 0);
  const $ = (c: number) => `$${(c / 100).toFixed(2)}`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Test checkout</title>
<style>body{font-family:-apple-system,system-ui,sans-serif;margin:0;background:#f6f8fa;color:#1a1f36}.bar{background:#fff3c4;padding:12px 16px;font-weight:600;font-size:14px}
main{padding:20px 18px}h1{font-size:20px;margin:0 0 4px}.m{color:#697386;font-size:14px}.row{display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #e3e8ee}
.t{font-weight:700}label{display:block;font-size:13px;color:#697386;margin-top:12px}input{width:100%;box-sizing:border-box;padding:10px;border:1px solid #d5dbe1;border-radius:6px;font-size:15px;background:#fff}
button{margin-top:20px;width:100%;padding:14px;border:0;border-radius:8px;background:#635bff;color:#fff;font-size:16px;font-weight:600}</style></head>
<body><div class="bar">Test checkout: a stand-in for Stripe Checkout. No card, no money.</div><main>
<h1>Color Anything</h1><p class="m">Pay ${$(total)}</p>
${items.map((l) => `<div class="row"><span>${l.name}</span><span>${$(l.amount)}</span></div>`).join("")}
<div class="row t"><span>Total</span><span>${$(total)}</span></div>
<label>Email</label><input value="sam@example.com"><label>Shipping address</label><input value="Sam Rivera"><input value="1 Main St, Springfield, IL 62701, US">
<label>Card</label><input value="4242 4242 4242 4242 (test)">
<button id="pay" onclick="fetch('http://localhost:${HARNESS_PORT}/test-pay/${sessionId}',{method:'POST'}).then(r=>r.json()).then(j=>location.href=j.next)">Pay ${$(total)}</button>
</main></body></html>`;
}

// ---------------------------------------------------------------- the flow
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ args: ["--disable-web-security"] });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await context.route("https://checkout.stripe.test/**", (route) => route.fulfill({ contentType: "text/html", body: checkoutPage(route.request().url().split("/").pop()!) }));
const errors: string[] = [];
const steps: Array<{ file: string; caption: string }> = [];
const app = await context.newPage();
app.on("pageerror", (e) => errors.push(e.message));
app.on("dialog", (d) => (errors.push(`dialog: ${d.message()}`), void d.dismiss()));

async function shot(page: Page, name: string, caption: string) {
  await sleep(400);
  const file = `${String(steps.length + 1).padStart(2, "0")}-${name}.png`;
  await page.screenshot({ path: join(OUT, file) });
  steps.push({ file, caption });
  console.log(`${file}  ${caption}`);
}
const tap = async (page: Page, name: string | RegExp) => {
  await page.getByText(name, { exact: typeof name === "string" }).locator("visible=true").first().click();
  await sleep(300);
};
const waitText = (page: Page, text: string | RegExp, timeout = 20_000) => page.getByText(text).first().waitFor({ timeout });
const vendorOrder = () => [...prodigi.orders.values()].at(-1)!;

let failure: string | null = null;
try {
  await app.goto(`http://localhost:${HARNESS_PORT}/`);
  await app.waitForFunction(() => (window as unknown as { __ready?: boolean }).__ready === true, undefined, { timeout: 30_000 });
  await sleep(800);
  if (process.env.DUMP) console.log(await app.locator("body").ariaSnapshot());
  await shot(app, "pictures", "The person's own picture, finished, on their phone (nothing has left the phone)");

  await tap(app, "Garden flowers");
  await waitText(app, "Prints & gifts");
  await shot(app, "finished", "Finished picture: “Prints & gifts” appears for pictures made from the person's own photos");

  await tap(app, "Prints & gifts");
  await waitText(app, "Continue to payment");
  await waitText(app, /^Total$/);
  await shot(app, "choose", "Choose what to print, product and size; the preview is cut to the print's shape");
  await app.mouse.wheel(0, 700);
  await shot(app, "price", "Ship-to country, quality check from the real pixels, item + shipping = total, production time");

  await app.mouse.wheel(0, -2000);
  await tap(app, "Your photo");
  await waitText(app, /^Total$/);
  await app.mouse.wheel(0, 700);
  await shot(app, "photo", "Or the original photo: judged from the photo file's own pixels (read from its header), never enlarged");
  await app.mouse.wheel(0, -2000);
  await tap(app, "24 × 36 in");
  await waitText(app, /understand/);
  await app.mouse.wheel(0, 700);
  await shot(app, "photo-soft", "Too few pixels for the size: an honest warning, and payment stays off until the person accepts it");
  await app.mouse.wheel(0, -2000);
  await tap(app, "11 × 14 in");
  await tap(app, "Your picture");
  await tap(app, "Canvas");
  await waitText(app, /^Total$/);
  await shot(app, "canvas", "Another product: canvas, with its own sizes and price");
  await tap(app, "Fine art print");
  await waitText(app, /^Total$/);

  const [checkout] = await Promise.all([context.waitForEvent("page", { timeout: 60_000 }), tap(app, "Continue to payment")]);
  await checkout.waitForLoadState();
  await shot(checkout, "pay", "Payment (here a labelled stand-in for Stripe's hosted page; the app never sees the card)");

  await Promise.all([checkout.waitForURL(/#\/print\/.+\/paid/), checkout.click("#pay")]);
  await waitText(checkout, "Thank you");
  await shot(checkout, "paid", "Stripe returns to Color Anything's web page, which hands back to the app");
  await checkout.close();

  await app.bringToFront();
  await tap(app, "Check again");
  await waitText(app, "Order placed");
  await shot(app, "ordered", "Back in the app: paid and sent to the printer (once, with an idempotency key); tracking comes later");

  prodigi.progress(vendorOrder().id, "production");
  await tap(app, "Check again");
  await waitText(app, "Being made");
  await shot(app, "production", "Being made: no tracking exists yet, and the screen says when it will");

  // The Orders tab: every order and where it is, checked when the tab opens.
  const onScreen = async (name: string) => {
    for (const el of await app.getByRole(["Orders", "Color", "With a friend"].includes(name) ? "tab" : "button", { name, exact: true }).all()) {
      const box = await el.boundingBox();
      if (box && box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y < 844) return box;
    }
    return null;
  };
  const press = async (name: string) => {
    const box = await onScreen(name);
    if (!box) throw new Error(`${name} not on screen`);
    await app.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await sleep(500);
  };
  for (let i = 0; i < 6 && (await onScreen("Back")); i++) await press("Back");
  await press("Orders");
  await waitText(app, "Being made");
  await shot(app, "orders-tab", "The Orders tab: each order's status, and when tracking will appear");

  prodigi.progress(vendorOrder().id, "shipped");
  await press("Color");
  await press("Orders");
  await waitText(app, /USPS 9400/);
  await shot(app, "orders-tab-shipped", "Once the printer ships, the tracking number shows in the list");
  await tap(app, /Fine art print/);
  await waitText(app, "Track it");
  await shot(app, "shipped", "The order: shipped, carrier and tracking link");

  await press("Back");
  await press("Color");
  await press("About, privacy and account");
  await waitText(app, "Your print orders");
  await shot(app, "about", "About: what printing sends (the orders are also reachable from here)");
  // One image of the whole flow: every step, numbered and captioned.
  const sheet = await context.newPage();
  await sheet.setViewportSize({ width: 1960, height: 900 });
  const cells = await Promise.all(steps.map(async (s, i) => `<figure><img src="data:image/png;base64,${(await readFile(join(OUT, s.file))).toString("base64")}"><figcaption><b>${i + 1}.</b> ${s.caption}</figcaption></figure>`));
  await sheet.setContent(`<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:28px;background:#efe6d6;font:15px/1.35 -apple-system,system-ui,sans-serif;color:#3f342c}
h1{margin:0 0 4px;font-size:26px}p{margin:0 0 22px;color:#6f6255}main{display:grid;grid-template-columns:repeat(8,1fr);gap:22px}
figure{margin:0}img{width:100%;border-radius:18px;box-shadow:0 6px 18px rgba(60,40,20,.18);display:block}figcaption{margin-top:8px}</style>
<h1>Color Anything: ordering a print, end to end</h1>
<p>Real iOS screens (native/App.tsx, react-native-web) and the real order service (FeltKit); Prodigi, Stripe and storage are local stand-ins, and step 8 is a labelled stand-in for Stripe Checkout. ${new Date().toISOString().slice(0, 10)}.</p>
<main>${cells.join("")}</main>`);
  await sheet.waitForLoadState("load");
  await sheet.screenshot({ path: join(OUT, "flow-overview.png"), fullPage: true });
} catch (e) {
  failure = e instanceof Error ? e.message : String(e);
  await app.screenshot({ path: join(OUT, "failure.png") }).catch(() => {});
} finally {
  const vendor = [...prodigi.orders.values()];
  writeFileSync(
    join(OUT, "flow.json"),
    JSON.stringify({ at: new Date().toISOString(), ok: !failure, failure, steps, errors, vendorOrders: vendor.length, vendorAssetMd5Matches: vendor.map((o) => (o.request as { items: Array<{ assets: Array<{ md5Hash?: string }> }> }).items[0]!.assets[0]!.md5Hash === o.downloadedMd5), storageObjectsLeft: [...storage.objects.keys()] }, null, 2) + "\n",
  );
  console.log(errors.length ? `errors: ${errors.join(" | ")}` : "no page errors");
  if (failure) console.log(`FLOW FAILED: ${failure}`);
  await browser.close();
  harness.close();
  await dev.stop?.();
  process.exit(failure ? 1 : 0);
}
