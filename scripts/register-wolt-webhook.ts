/**
 * Tell Wolt where to send delivery events. Run once per environment:
 *
 *   npx tsx scripts/register-wolt-webhook.ts https://your-site.example
 *
 * Reads WOLT_* from .env. The deployment at that URL must have the SAME
 * WOLT_WEBHOOK_CLIENT_SECRET, or it will reject every event.
 * With no argument, it just lists what is registered.
 */

import { readFileSync } from "node:fs";

for (const line of readFileSync(".env", "utf8").split("\n")) {
  const match = /^(WOLT_[A-Z_]+)=(.*)$/.exec(line.trim());
  if (match) process.env[match[1]!] ??= match[2]!.replace(/^"|"$/g, "");
}

async function main() {
  const { WOLT_API_BASE_URL, WOLT_MERCHANT_ID, WOLT_API_TOKEN, WOLT_WEBHOOK_CLIENT_SECRET } = process.env;
  if (!WOLT_API_BASE_URL || !WOLT_MERCHANT_ID || !WOLT_API_TOKEN || !WOLT_WEBHOOK_CLIENT_SECRET) {
    throw new Error("Set WOLT_API_BASE_URL, _MERCHANT_ID, _API_TOKEN and _WEBHOOK_CLIENT_SECRET in .env.");
  }
  const url = `${WOLT_API_BASE_URL}/v1/merchants/${WOLT_MERCHANT_ID}/webhooks`;
  const headers = { Authorization: `Bearer ${WOLT_API_TOKEN}`, "Content-Type": "application/json" };

  const existing = await fetch(url, { headers });
  console.log("Registered now:", existing.status, await existing.text());

  const site = process.argv[2];
  if (!site) return;
  if (!site.startsWith("https://")) throw new Error("The address must start with https://");

  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      callback_url: `${site.replace(/\/+$/, "")}/api/webhooks/wolt`,
      client_secret: WOLT_WEBHOOK_CLIENT_SECRET,
      // Retries after 2, 4, 8 … 1024 seconds: about half an hour in all.
      callback_config: { exponential_retry_backoff: { exponent_base: 2, max_retry_count: 10 } },
    }),
  });
  console.log("Register:", response.status, await response.text());
  if (!response.ok) process.exit(1);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
