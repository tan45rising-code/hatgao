/**
 * Whether this deployment may offer delivery at all.
 *
 * Two refusals beyond "a value is missing":
 *  - no webhook secret: we could book couriers but never hear what happened;
 *  - a LIVE Stripe key with Wolt's test server: real money for a courier who
 *    will never arrive.
 */
export type WoltConfig = {
  baseUrl: string;
  merchantId: string;
  venueId: string;
  token: string;
  webhookSecret: string;
};

/**
 * Enough to check that an update really came from Wolt. Kept separate so that
 * updates for test deliveries are still recorded while delivery is hidden from
 * customers (live Stripe key, Wolt's test server).
 */
export function readWoltWebhookSecret(env: Record<string, string | undefined> = process.env): string | null {
  return env.WOLT_WEBHOOK_CLIENT_SECRET || null;
}

export function readWoltConfig(env: Record<string, string | undefined> = process.env): WoltConfig | null {
  const baseUrl = env.WOLT_API_BASE_URL?.replace(/\/+$/, "");
  const merchantId = env.WOLT_MERCHANT_ID;
  const venueId = env.WOLT_VENUE_ID;
  const token = env.WOLT_API_TOKEN;
  const webhookSecret = env.WOLT_WEBHOOK_CLIENT_SECRET;
  if (!baseUrl || !merchantId || !venueId || !token || !webhookSecret) return null;

  if (env.STRIPE_SECRET_KEY?.startsWith("sk_live_") && baseUrl.includes("development")) return null;

  return { baseUrl, merchantId, venueId, token, webhookSecret };
}
