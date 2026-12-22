/**
 * HTTP to Wolt: auth header, timeout, retries, error shape.
 *
 * Retries are short because a person is waiting (a customer at checkout or
 * staff pressing Accept). Retrying a create is safe: tested against staging,
 * a repeat with the same `merchant_order_reference_id` returns the same
 * delivery, even with a different shipment promise.
 */

import { DeliveryError } from "@/server/delivery/types";
import { shouldRetryHttpStatus } from "@/server/delivery/wolt/events";

const TIMEOUT_MS = 10_000;
const MAX_INTERACTIVE_RETRIES = 2;
const MAX_DELAY_MS = 5_000;

export type WoltRequest = (method: "POST" | "PATCH", path: string, body: unknown) => Promise<unknown>;

type ClientOptions = {
  baseUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

/** Wolt uses three error shapes: {error_code}, {detail: "..."} and {detail: [...]}. */
function toError(status: number, body: unknown): DeliveryError {
  const data = (body ?? {}) as { error_code?: unknown; reason?: unknown; details?: unknown; detail?: unknown };
  const code = typeof data.error_code === "string" ? data.error_code : null;
  const message =
    [data.reason, data.details].filter((v) => typeof v === "string" && v).join(" — ") ||
    (data.detail ? JSON.stringify(data.detail) : `Wolt returned HTTP ${status}`);
  return new DeliveryError(message, code, status, status >= 500);
}

export function createWoltRequest(options: ClientOptions): WoltRequest {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  return async (method, path, body) => {
    // Once any attempt might have reached Wolt, a later failure stays ambiguous.
    let mayHaveLanded = false;

    for (let retries = 0; ; retries++) {
      let status: number;
      let parsed: unknown = null;
      try {
        const response = await fetchImpl(`${options.baseUrl}${path}`, {
          method,
          headers: { Authorization: `Bearer ${options.token}`, "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        status = response.status;
        const text = await response.text();
        try {
          parsed = text ? JSON.parse(text) : null;
        } catch {
          parsed = null;
        }
        if (response.ok) return parsed;
      } catch (caught) {
        mayHaveLanded = true;
        if (retries >= MAX_INTERACTIVE_RETRIES) {
          const message = caught instanceof Error ? caught.message : String(caught);
          throw new DeliveryError(`Couldn't reach Wolt: ${message}`, null, null, true);
        }
        await sleep(1000 * (retries + 1));
        continue;
      }

      const decision = shouldRetryHttpStatus(status, retries);
      if (status >= 500) mayHaveLanded = true;
      if (!decision.retry || retries >= MAX_INTERACTIVE_RETRIES) {
        const error = toError(status, parsed);
        throw new DeliveryError(error.message, error.code, status, error.ambiguous || mayHaveLanded);
      }
      await sleep(Math.min(decision.delayMs, MAX_DELAY_MS));
    }
  };
}
