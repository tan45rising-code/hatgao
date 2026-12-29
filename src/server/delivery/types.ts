/**
 * Our own delivery types. Nothing outside `src/server/delivery/wolt` should
 * ever see a Wolt field name (docs/ARCHITECTURE.md G.4).
 */

import type { DeliveryAddress } from "@/lib/delivery-address";

export type Coordinates = { lat: number; lon: number };

export type ProviderQuote = {
  quoteId: string;
  validUntil: Date;
  /** Only a binding quote can be turned into a delivery. */
  binding: boolean;
  priceCents: number;
  pickup: Coordinates;
  dropoff: Coordinates;
  formattedAddress: string;
  distanceMetres: number;
  dropoffEtaMinutes: number;
};

export type QuoteRequest = {
  address: DeliveryAddress;
  /** Where the customer put the map pin. Overrides where the provider thinks the address is. */
  location?: Coordinates;
  /** Our pickup promise. The Venue Lateness Fee is measured against it. */
  prepMinutes: number;
  foodValueCents: number;
};

export type CreateDeliveryRequest = {
  quoteId: string;
  dropoff: Coordinates;
  comment?: string;
  recipient: { name: string; phone: string; email?: string };
  /** One per order line. The price is for a single one. */
  parcels: { description: string; quantity: number; unitPriceCents: number }[];
  support: { phone: string; email?: string; url?: string };
  /** Our order id. Wolt returns the same delivery if it has seen this before. */
  reference: string;
  /** Our order number. The courier is given its last 3 digits. */
  orderNumber: string;
};

export type CreatedDelivery = {
  providerDeliveryId: string;
  orderReferenceId: string;
  trackingUrl: string;
  pickupEta: Date | null;
  dropoffEta: Date | null;
  priceCents: number;
  raw: unknown;
};

export interface DeliveryProvider {
  quote(request: QuoteRequest): Promise<ProviderQuote>;
  create(request: CreateDeliveryRequest): Promise<CreatedDelivery>;
  cancel(orderReferenceId: string, reason: string): Promise<void>;
}

export class DeliveryError extends Error {
  constructor(
    message: string,
    readonly code: string | null,
    readonly status: number | null,
    /** True when we can't tell whether the request took effect. */
    readonly ambiguous: boolean = false,
  ) {
    super(message);
    this.name = "DeliveryError";
  }
}
