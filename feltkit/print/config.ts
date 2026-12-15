/**
 * Print ordering configuration, from the server's environment only (Fly secrets in production). Nothing here is ever
 * sent to the app: the app learns only whether ordering is open.
 *
 *   PRINT_ORDER_SECRET     32+ random characters: signs each order's access token (rotating it locks out existing order links)
 *   PRODIGI_API_KEY        Prodigi key (sandbox or live, matching PRODIGI_ENV)
 *   PRODIGI_ENV            "sandbox" (default) or "live"
 *   PRODIGI_BASE_URL       override (tests); defaults from PRODIGI_ENV
 *   PRINT_PRODIGI_PATH     "appport" (default): Prodigi through the shared @appport/prodigi provider package, hosted
 *                          privately in this server (localInvoker); "direct": the app's original adapter
 *                          (shared/print/prodigi.ts), kept until the shared path is verified in production
 *   STRIPE_SECRET_KEY      sk_test_… or sk_live_…
 *   STRIPE_BASE_URL        override (tests)
 *   STRIPE_AUTOMATIC_TAX   "1" to have Stripe Tax compute customer sales tax (needs Stripe Tax set up)
 *   PRINT_STORAGE_ENDPOINT, PRINT_STORAGE_BUCKET, PRINT_STORAGE_REGION, PRINT_STORAGE_ACCESS_KEY_ID, PRINT_STORAGE_SECRET_ACCESS_KEY
 *   PRINT_RETURN_URL       where Checkout sends the customer afterwards (default https://color-by-number.fly.dev/)
 *   PRINT_MIN_MARGIN, PRINT_FEE_PERCENT, PRINT_FEE_FIXED, PRINT_SHIPPING_ROUND_TO   pricing policy (shared/print/pricing.ts)
 *
 * Live mode is refused unless both vendor and payment keys are live, and test mode unless both are test: a live
 * payment must never be paired with a sandbox print order, or a test payment with a real one.
 */
import { appportFulfillment, type CapabilityInvoker } from "@feltdb/commerce";
import { localInvoker, type HttpFetch } from "@appport/prodigi";
import { faaProvider } from "../../shared/print/faa.js";
import { PRODIGI_CAPABILITIES, PRODIGI_LIVE, PRODIGI_SANDBOX, prodigiProvider } from "../../shared/print/prodigi.js";
import { policyFrom, type PricingPolicy } from "../../shared/print/pricing.js";
import type { Fetch, PrintProvider, ProviderId } from "../../shared/print/provider.js";
import { stripeClient, type StripeClient } from "../../shared/print/stripe.js";
import type { StorageConfig } from "./storage.js";

export interface PrintConfig {
  mode: "test" | "live";
  providers: Partial<Record<ProviderId, PrintProvider>>;
  stripe: StripeClient;
  storage: StorageConfig;
  returnUrl: string;
  automaticTax: boolean;
  policy: PricingPolicy;
  fetch: Fetch;
}

export type ConfigResult = { ok: true; config: PrintConfig } | { ok: false; missing: string[]; problem: string };

/** `ctx.fetch` (FeltKit's egress-checked fetch) adapted to the adapters' Fetch. */
export function adaptFetch(ctxFetch: (url: string, init?: Record<string, unknown>) => Promise<Response>): Fetch {
  return async (url, init) => {
    const res = await ctxFetch(url, init as Record<string, unknown>);
    return { status: res.status, text: () => res.text(), arrayBuffer: () => res.arrayBuffer() };
  };
}

/** The adapters' Fetch as the provider package's HTTP client. */
function httpFetch(fetch: Fetch): HttpFetch {
  return async (r) => {
    const res = await fetch(r.url, { method: r.method ?? "GET", headers: { ...(r.headers ?? {}) }, ...(r.body !== undefined ? { body: r.body as string } : {}), ...(r.signal ? { signal: r.signal } : {}) });
    const text = await res.text();
    return { status: res.status, ok: res.status >= 200 && res.status < 300, headers: { get: () => null }, text: async () => text, json: async () => JSON.parse(text) };
  };
}

/**
 * Prodigi through @appport/prodigi, hosted privately in this server, behind the provider-independent contract
 * (@feltdb/commerce). The invoker is made on first use, per configuration, and calls go through this request's fetch.
 */
function sharedProdigi(apiKey: string, environment: "sandbox" | "live", apiBase: string | undefined, fetch: Fetch): PrintProvider {
  let invoker: Promise<CapabilityInvoker> | null = null;
  const invoke: CapabilityInvoker = async (capability, input, options) => {
    invoker ??= localInvoker({ apiKey, fetch: httpFetch(fetch), applicationId: "color-anything", config: { environment, ...(apiBase ? { apiBase } : {}) } }) as Promise<CapabilityInvoker>;
    return (await invoker)(capability, input, options);
  };
  return appportFulfillment({ name: "prodigi", invoke, capabilities: PRODIGI_CAPABILITIES, metadata: { source: "color-anything" } });
}

export function readConfig(env: Record<string, string | undefined>, fetch: Fetch): ConfigResult {
  const need = ["PRINT_ORDER_SECRET", "PRODIGI_API_KEY", "STRIPE_SECRET_KEY", "PRINT_STORAGE_ENDPOINT", "PRINT_STORAGE_BUCKET", "PRINT_STORAGE_ACCESS_KEY_ID", "PRINT_STORAGE_SECRET_ACCESS_KEY"];
  const missing = need.filter((k) => !env[k]);
  if (missing.length) return { ok: false, missing, problem: `print ordering is not configured: ${missing.join(", ")} not set` };
  if (env.PRINT_ORDER_SECRET!.length < 32) return { ok: false, missing: [], problem: "PRINT_ORDER_SECRET must be at least 32 characters" };
  const prodigiEnv = env.PRODIGI_ENV === "live" ? "live" : "sandbox";
  const stripeLive = env.STRIPE_SECRET_KEY!.startsWith("sk_live_") || env.STRIPE_SECRET_KEY!.startsWith("rk_live_");
  if ((prodigiEnv === "live") !== stripeLive) {
    return { ok: false, missing: [], problem: `refusing to mix modes: Prodigi is ${prodigiEnv} but the Stripe key is ${stripeLive ? "live" : "test"}` };
  }
  let policy: PricingPolicy;
  try {
    policy = policyFrom(env);
  } catch (e) {
    return { ok: false, missing: [], problem: String((e as Error).message) };
  }
  return {
    ok: true,
    config: {
      mode: stripeLive ? "live" : "test",
      providers: {
        prodigi:
          env.PRINT_PRODIGI_PATH === "direct"
            ? prodigiProvider({ apiKey: env.PRODIGI_API_KEY!, baseUrl: env.PRODIGI_BASE_URL || (prodigiEnv === "live" ? PRODIGI_LIVE : PRODIGI_SANDBOX), fetch })
            : sharedProdigi(env.PRODIGI_API_KEY!, prodigiEnv, env.PRODIGI_BASE_URL || undefined, fetch),
        faa: faaProvider(),
      },
      stripe: stripeClient({ secretKey: env.STRIPE_SECRET_KEY!, fetch, baseUrl: env.STRIPE_BASE_URL || undefined }),
      storage: {
        endpoint: env.PRINT_STORAGE_ENDPOINT!,
        bucket: env.PRINT_STORAGE_BUCKET!,
        region: env.PRINT_STORAGE_REGION || "auto",
        accessKeyId: env.PRINT_STORAGE_ACCESS_KEY_ID!,
        secretAccessKey: env.PRINT_STORAGE_SECRET_ACCESS_KEY!,
      },
      returnUrl: env.PRINT_RETURN_URL || "https://color-by-number.fly.dev/",
      automaticTax: env.STRIPE_AUTOMATIC_TAX === "1",
      policy,
      fetch,
    },
  };
}
