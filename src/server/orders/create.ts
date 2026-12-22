/**
 * Turns a priced cart into a persisted `Order` + Stripe PaymentIntent. Guest
 * checkout only (accounts are Phase 8).
 *
 * For delivery the fee is re-quoted here, server-side. The browser only says
 * what total it showed, and we refuse to charge a different one. No courier
 * is booked yet: that happens when staff accept (see accept.ts).
 *
 * The DB write commits first and the Stripe call happens after: an external
 * HTTP call can't be rolled back, and mustn't hold a DB connection open.
 */

import { randomUUID } from "node:crypto";
import { validateDeliveryAddress, type DeliveryAddress } from "@/lib/delivery-address";
import { vatFromGross } from "@/lib/money";
import { normalizePhone } from "@/lib/phone";
import { isDeliveryOffered } from "@/server/delivery/availability";
import { quoteDeliveryForOrder } from "@/server/delivery/quote-order";
import type { Coordinates } from "@/server/delivery/types";
import { DELIVERY_FEE_VAT_BPS } from "@/server/pricing/delivery-fee";
import { prisma } from "@/server/db";
import { getAvailability } from "@/server/menu/availability";
import { buildAvailabilityConfig } from "@/server/settings/get-opening-hours";
import { getSettings } from "@/server/settings/get-settings";
import { loadPricingContext } from "@/server/pricing/load-context";
import { priceOrder, type CartLineInput } from "@/server/pricing/order-total";
import { checkoutGate } from "@/server/orders/checkout-gate";
import { createUniqueOrderNumber } from "@/server/orders/order-number";
import { assertTransition } from "@/server/orders/state-machine";
import { recordAuditLog } from "@/server/audit/log";
import { stripe } from "@/server/payments/stripe/client";

export type CreateOrderInput = {
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  notes?: string;
  cartLines: CartLineInput[];
} & (
  | { fulfilmentType: "PICKUP" }
  | {
      fulfilmentType: "DELIVERY";
      address: DeliveryAddress;
      location?: Coordinates;
      expectedTotalCents: number;
    }
);

export type CreateOrderResult =
  | { ok: true; clientSecret: string; publicToken: string }
  | { ok: false; reason: string };

export async function createOrder(input: CreateOrderInput): Promise<CreateOrderResult> {
  const { fulfilmentType } = input;
  const [availability, settings, pricingContext] = await Promise.all([
    getAvailability(new Date(), await buildAvailabilityConfig()),
    getSettings(),
    loadPricingContext(fulfilmentType),
  ]);

  const priced = priceOrder(input.cartLines, pricingContext);

  const enabled = fulfilmentType === "DELIVERY" ? isDeliveryOffered(settings) : settings.pickupEnabled;
  const gate = checkoutGate(availability, enabled, priced, fulfilmentType);
  if (!gate.ok) return { ok: false, reason: gate.reason };
  if (!priced.ok) return { ok: false, reason: priced.errors[0]?.message ?? "Your order couldn't be priced." };

  let customerPhone = input.customerPhone;
  let deliveryData = {};
  let deliveryFeeCents = 0;

  if (input.fulfilmentType === "DELIVERY") {
    const phone = normalizePhone(input.customerPhone);
    if (!phone) return { ok: false, reason: "Please enter a valid phone number, so the courier can reach you." };
    customerPhone = phone;

    const address = validateDeliveryAddress(input.address);
    if (!address.ok) return { ok: false, reason: address.reason };

    const delivery = await quoteDeliveryForOrder({
      address: address.address,
      location: input.location,
      foodTotalCents: priced.foodTotalCents,
    });
    if (!delivery.ok) return { ok: false, reason: delivery.reason };
    deliveryFeeCents = delivery.customerFeeCents;

    if (priced.foodTotalCents + deliveryFeeCents !== input.expectedTotalCents) {
      return { ok: false, reason: "The price changed since we showed it to you. Please check the new total." };
    }

    const { quote } = delivery;
    const distance = quote.distanceMetres;
    deliveryData = {
      deliveryLine1: address.address.street,
      deliveryLine2: address.address.unit ?? null,
      deliveryCity: address.address.city,
      deliveryPostcode: address.address.postcode,
      deliveryLatitude: quote.dropoff.lat,
      deliveryLongitude: quote.dropoff.lon,
      deliveryInstructions: address.address.instructions ?? null,
      customerDeliveryFeeCents: deliveryFeeCents,
      woltCostCents: quote.priceCents,
      subsidyCents: delivery.subsidyCents,
      delivery: {
        create: {
          status: "QUOTED" as const,
          statusRank: 10,
          shipmentPromiseId: quote.quoteId,
          promiseValidUntil: quote.validUntil,
          quotedPriceCents: quote.priceCents,
          isBinding: quote.binding,
          // Road distance can exceed the 10 km straight-line limit that the
          // database constraint encodes; don't let that fail the order.
          distanceMetres: distance <= 10000 ? distance : null,
        },
      },
    };
  }

  const totalCents = priced.foodTotalCents + deliveryFeeCents;
  const vatTotalCents = priced.vatTotalCents + vatFromGross(deliveryFeeCents, DELIVERY_FEE_VAT_BPS);

  const idempotencyKey = randomUUID();

  const order = await prisma.$transaction(async (tx) => {
    const orderNumber = await createUniqueOrderNumber(tx);

    return tx.order.create({
      data: {
        orderNumber,
        publicToken: randomUUID(),
        status: "PENDING_PAYMENT",
        fulfilmentType,
        customerId: null,
        customerName: input.customerName,
        customerPhone,
        customerEmail: input.customerEmail ?? null,
        notes: input.notes ?? null,
        subtotalCents: priced.subtotalCents,
        discountCents: priced.discountCents,
        vatTotalCents,
        totalCents,
        ...deliveryData,
        items: {
          create: priced.lines.map((line) => ({
            productId: line.productId,
            menuNumber: line.menuNumber,
            nameSnapshot: line.nameSnapshot,
            unitPriceCents: line.unitPriceCents,
            quantity: line.quantity,
            lineTotalCents: line.lineTotalCents,
            vatRateBps: line.vatRateBps,
            notes: line.notes ?? null,
            modifiers: {
              create: line.modifiers.map((m) => ({
                modifierId: m.modifierId,
                nameSnapshot: m.nameSnapshot,
                priceDeltaCents: m.priceDeltaCents,
              })),
            },
          })),
        },
        payment: {
          create: {
            status: "REQUIRES_PAYMENT",
            idempotencyKey,
          },
        },
        events: {
          create: {
            fromStatus: null,
            toStatus: "PENDING_PAYMENT",
            actorType: "SYSTEM",
          },
        },
      },
      include: { payment: true },
    });
  });

  try {
    const paymentIntent = await stripe.paymentIntents.create(
      {
        amount: order.totalCents,
        currency: "eur",
        capture_method: "manual",
        automatic_payment_methods: { enabled: true },
        metadata: { orderId: order.id, orderNumber: order.orderNumber },
      },
      { idempotencyKey },
    );

    if (!paymentIntent.client_secret) {
      throw new Error("Stripe did not return a client secret.");
    }

    await prisma.payment.update({
      where: { orderId: order.id },
      data: {
        providerPaymentIntentId: paymentIntent.id,
        status: "PROCESSING",
        raw: paymentIntent as unknown as object,
      },
    });

    return { ok: true, clientSecret: paymentIntent.client_secret, publicToken: order.publicToken };
  } catch (err) {
    // The order exists but has no PaymentIntent behind it — mark both
    // terminal rather than leaving a PENDING_PAYMENT order nothing can
    // ever complete. The order number/public token are simply never
    // reused; the customer retries checkout fresh from Step 1.
    assertTransition("PENDING_PAYMENT", "FAILED", { fulfilmentType, actorType: "SYSTEM" });

    await prisma.$transaction([
      prisma.order.update({
        where: { id: order.id },
        data: { status: "FAILED" },
      }),
      prisma.orderEvent.create({
        data: {
          orderId: order.id,
          fromStatus: "PENDING_PAYMENT",
          toStatus: "FAILED",
          actorType: "SYSTEM",
          reason: "Stripe PaymentIntent creation failed.",
        },
      }),
      prisma.payment.update({
        where: { orderId: order.id },
        data: {
          status: "FAILED",
          failureMessage: err instanceof Error ? err.message : "Unknown Stripe error.",
        },
      }),
    ]);

    await recordAuditLog({
      actorType: "SYSTEM",
      action: "ORDER_PAYMENT_SETUP_FAILED",
      entityType: "Order",
      entityId: order.id,
      after: { error: err instanceof Error ? err.message : String(err) },
    });

    return { ok: false, reason: "We couldn't set up payment for your order. Please try again." };
  }
}
