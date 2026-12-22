/**
 * Wolt webhooks arrive as {"token": "<HS256 JWT>"}, signed with the secret we
 * chose when registering. Verify first; never act on an unverified event.
 */

import { createHash } from "node:crypto";
import { jwtVerify } from "jose";
import { z } from "zod";

const eventSchema = z.object({
  type: z.string(),
  dispatched_at: z.string().nullish(),
  details: z.object({
    id: z.string().nullish(),
    wolt_order_reference_id: z.string().nullish(),
    merchant_order_reference_id: z.string().nullish(),
    pickup: z.object({ eta: z.string().nullish() }).nullish(),
    dropoff: z
      .object({ eta: z.union([z.string(), z.object({ min: z.string().nullish(), max: z.string().nullish() })]).nullish() })
      .nullish(),
    purchase_rejected_reason: z.string().nullish(),
    not_delivered_details: z.object({ outcome: z.string().nullish(), reason: z.string().nullish() }).nullish(),
  }),
});

export type DeliveryWebhookEvent = {
  /** Stable across redeliveries of the same event. */
  eventId: string;
  type: string;
  dispatchedAt: string | null;
  orderReferenceId: string | null;
  merchantReference: string | null;
  pickupEta: Date | null;
  dropoffEta: Date | null;
  failureReason: string | null;
  payload: unknown;
};

function toDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function verifyWoltWebhook(token: string, secret: string): Promise<DeliveryWebhookEvent> {
  const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ["HS256"] });
  const event = eventSchema.parse(payload);
  const details = event.details;
  const dropoff = details.dropoff?.eta;

  const eventId = createHash("sha256")
    .update(JSON.stringify([event.type, event.dispatched_at ?? null, payload.details]))
    .digest("hex");

  return {
    eventId,
    type: event.type,
    dispatchedAt: event.dispatched_at ?? null,
    orderReferenceId: details.wolt_order_reference_id ?? null,
    merchantReference: details.merchant_order_reference_id ?? null,
    pickupEta: toDate(details.pickup?.eta),
    dropoffEta: toDate(typeof dropoff === "string" ? dropoff : (dropoff?.max ?? dropoff?.min)),
    failureReason:
      details.not_delivered_details?.reason ?? details.not_delivered_details?.outcome ?? details.purchase_rejected_reason ?? null,
    payload,
  };
}
