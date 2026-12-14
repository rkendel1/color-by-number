# Turning print ordering on

Ordering stays closed until every required setting is present: `catalog` returns `open: false` and the app says
"Prints aren't available yet". **Sandbox first, then live.** The server refuses to mix a live vendor with a test payment
key, and the reverse.

## 1. Prodigi

1. Sign up at https://dashboard.prodigi.com (free). The sandbox key is under Settings → API (sandbox).
2. Live: add a payment card to the Prodigi account (Prodigi charges it per order), then take the live API key.
3. Optional: add packing-slip branding in the dashboard.

## 2. Stripe

1. Get the API keys: `sk_test_…` for the sandbox stage, `sk_live_…` for live.
2. Payment methods: keep cards and Apple Pay enabled. Hosted Checkout shows Apple Pay on iPhone Safari.
3. Tax: either enable Stripe Tax and set `STRIPE_AUTOMATIC_TAX=1`, or decide otherwise ([readiness.md](readiness.md#decisions-for-you)).

## 3. Storage (private, S3-compatible)

Fly's Tigris (`fly storage create`) or Cloudflare R2 both work.
1. Create a **private** bucket. No public access: every URL is presigned.
2. Add a lifecycle rule that expires objects under `orders/` after **30 days**. This backs up the app's own deletion.
3. Create an access key limited to that bucket.

## 4. Server settings (Fly secrets for color-by-number)

| Variable | Value |
| --- | --- |
| `PRINT_ORDER_SECRET` | 32+ random characters (`openssl rand -base64 48`). Changing it makes existing orders unreadable in the app |
| `PRODIGI_API_KEY` | Sandbox key, then live key |
| `PRODIGI_ENV` | `sandbox` (default) or `live` |
| `STRIPE_SECRET_KEY` | `sk_test_…` with sandbox, `sk_live_…` with live |
| `PRINT_STORAGE_ENDPOINT` | e.g. `https://fly.storage.tigris.dev` |
| `PRINT_STORAGE_BUCKET`, `PRINT_STORAGE_REGION` | Bucket name; region (`auto` for Tigris/R2) |
| `PRINT_STORAGE_ACCESS_KEY_ID`, `PRINT_STORAGE_SECRET_ACCESS_KEY` | The bucket key |
| Optional | `STRIPE_AUTOMATIC_TAX=1`, `PRINT_RETURN_URL` (default https://color-by-number.fly.dev/), `PRINT_MIN_MARGIN` (cents, default 300), `PRINT_SHIPPING_ROUND_TO` (50), `PRINT_FEE_PERCENT` (2.9), `PRINT_FEE_FIXED` (30) |

```bash
fly secrets set PRINT_ORDER_SECRET="$(openssl rand -base64 48)" PRODIGI_API_KEY=... STRIPE_SECRET_KEY=sk_test_... PRINT_STORAGE_ENDPOINT=... PRINT_STORAGE_BUCKET=... PRINT_STORAGE_REGION=auto PRINT_STORAGE_ACCESS_KEY_ID=... PRINT_STORAGE_SECRET_ACCESS_KEY=...
```

The server reaches only `api.prodigi.com` / `api.sandbox.prodigi.com`, `api.stripe.com` and the storage endpoint. If
FeltKit's egress policy restricts hosts, allow those.

## 5. Keep orders moving

Until the scheduled reconcile exists ([readiness.md](readiness.md#blockers), blocker 1), an operator with the admin role
must call `prints.reconcile` regularly. It advances every open order (payment → printer → shipping → refunds) and is
safe to call any number of times. Operators can read an order's trail with `prints.events`.

## Run the sandbox check

Against Prodigi's real sandbox, through this repository's adapter. Nothing is printed or charged.

```bash
PRODIGI_API_KEY=<sandbox key> node --import tsx scripts/prodigi-sandbox.mts --order
```

This writes `docs/print-fulfillment/api-test-log.json`. In a Claude Code cloud session the key is injected by the proxy:
use `PRODIGI_API_KEY=proxy-injected NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt`.

## Re-take the end-to-end screenshots

```bash
npx feltkit build ios
```

```bash
node --import tsx scripts/print-flow/run.mts
```
