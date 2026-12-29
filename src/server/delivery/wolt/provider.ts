/** Wolt Drive, venueful flow: our fixed kitchen is a pre-registered venue. */

import { z } from "zod";
import { courierCode } from "@/lib/courier-code";
import { DeliveryError, type DeliveryProvider } from "@/server/delivery/types";
import type { WoltRequest } from "@/server/delivery/wolt/client";

const coordinates = z.object({ lat: z.number(), lon: z.number() });
const money = z.object({ amount: z.number().int().nonnegative(), currency: z.literal("EUR") });

// Zod drops unknown keys, which is what we want: Wolt may add fields.
const promiseSchema = z.object({
  id: z.string(),
  valid_until: z.string(),
  is_binding: z.boolean(),
  price: money,
  delivery_distance_meters: z.number(),
  pickup: z.object({ location: z.object({ coordinates }) }),
  dropoff: z.object({
    location: z.object({ coordinates, formatted_address: z.string() }),
    eta_minutes: z.number(),
  }),
});

const deliverySchema = z.object({
  id: z.string(),
  wolt_order_reference_id: z.string(),
  tracking: z.object({ url: z.string() }),
  price: money,
  pickup: z.object({ eta: z.string().nullish() }),
  dropoff: z.object({ eta: z.string().nullish() }),
});

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    // A 2xx we can't read may still have created something.
    throw new DeliveryError(`Unexpected response from Wolt: ${result.error.message}`, null, null, true);
  }
  return result.data;
}

export function createWoltProvider(request: WoltRequest, venueId: string): DeliveryProvider {
  const venue = `/v1/venues/${encodeURIComponent(venueId)}`;

  return {
    async quote({ address, location, prepMinutes, foodValueCents }) {
      const data = parse(
        promiseSchema,
        await request("POST", `${venue}/shipment-promises`, {
          street: address.street,
          city: address.city,
          post_code: address.postcode,
          ...(location ? { lat: location.lat, lon: location.lon } : {}),
          language: "en",
          min_preparation_time_minutes: Math.min(Math.max(Math.ceil(prepMinutes), 0), 60),
          parcels: [{ count: 1, price: { amount: foodValueCents, currency: "EUR" } }],
        }),
      );
      return {
        quoteId: data.id,
        validUntil: new Date(data.valid_until),
        binding: data.is_binding,
        priceCents: data.price.amount,
        pickup: data.pickup.location.coordinates,
        dropoff: data.dropoff.location.coordinates,
        formattedAddress: data.dropoff.location.formatted_address,
        distanceMetres: Math.round(data.delivery_distance_meters),
        dropoffEtaMinutes: data.dropoff.eta_minutes,
      };
    },

    async create(input) {
      const raw = await request("POST", `${venue}/deliveries`, {
        shipment_promise_id: input.quoteId,
        dropoff: { location: { coordinates: input.dropoff }, comment: input.comment ?? "" },
        recipient: {
          name: input.recipient.name,
          phone_number: input.recipient.phone,
          ...(input.recipient.email ? { email: input.recipient.email } : {}),
        },
        parcels: input.parcels.map((parcel, index) => ({
          count: parcel.quantity,
          description: parcel.description,
          identifier: `${input.orderNumber}-${index + 1}`,
          price: { amount: parcel.unitPriceCents, currency: "EUR" },
        })),
        customer_support: {
          phone_number: input.support.phone,
          ...(input.support.email ? { email: input.support.email } : {}),
          ...(input.support.url ? { url: input.support.url } : {}),
        },
        merchant_order_reference_id: input.reference,
        order_number: courierCode(input.orderNumber),
      });
      const data = parse(deliverySchema, raw);
      return {
        providerDeliveryId: data.id,
        orderReferenceId: data.wolt_order_reference_id,
        trackingUrl: data.tracking.url,
        pickupEta: data.pickup.eta ? new Date(data.pickup.eta) : null,
        dropoffEta: data.dropoff.eta ? new Date(data.dropoff.eta) : null,
        priceCents: data.price.amount,
        raw,
      };
    },

    async cancel(orderReferenceId, reason) {
      // No /v1 prefix on this one. Cancelling twice returns 200.
      await request("PATCH", `/order/${encodeURIComponent(orderReferenceId)}/status/cancel`, { reason });
    },
  };
}
