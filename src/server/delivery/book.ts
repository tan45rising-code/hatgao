/**
 * Booking and cancelling the courier for an order.
 *
 * Booked only when staff accept, never at checkout: an order rejected before
 * booking costs nothing, a cancelled booking can cost €3.00.
 *
 * `CREATION_PENDING` is the lock. Only the caller that wins the conditional
 * update talks to Wolt, so two tablets can't both book. If we can't tell
 * whether Wolt got the request, the row stays pending, marked UNCONFIRMED;
 * pressing Accept again is safe because Wolt returns the same delivery for
 * the same order reference.
 */

import { prisma } from "@/server/db";
import { getDeliveryProvider } from "@/server/delivery";
import { staffMessageForDeliveryError } from "@/server/delivery/messages";
import { DeliveryError, type CreatedDelivery, type DeliveryProvider } from "@/server/delivery/types";
import { recordAuditLog } from "@/server/audit/log";
import { logger, err } from "@/server/logging/logger";
import { getSettings } from "@/server/settings/get-settings";

const UNCONFIRMED = "UNCONFIRMED";
/** After this long, a pending booking is assumed to be an abandoned attempt. */
const STALE_LOCK_MS = 60_000;
const DEAD_STATUSES = ["CANCELLED", "REJECTED", "CUSTOMER_NO_SHOW"];

export type BookResult = { ok: true } | { ok: false; error: string };

export async function bookDelivery(input: { orderId: string; prepMinutes: number }): Promise<BookResult> {
  const order = await prisma.order.findUnique({
    where: { id: input.orderId },
    include: { delivery: true, items: { include: { modifiers: true } } },
  });
  if (!order?.delivery) return { ok: false, error: "This order has no delivery details." };

  const { delivery } = order;
  if (DEAD_STATUSES.includes(delivery.status)) {
    return { ok: false, error: "The courier booking was cancelled. Reject this order." };
  }
  if (delivery.woltOrderReferenceId) return { ok: true };

  const provider = getDeliveryProvider();
  if (!provider) return { ok: false, error: "Delivery isn't set up on this server." };

  const claim = await prisma.delivery.updateMany({
    where: {
      id: delivery.id,
      woltOrderReferenceId: null,
      OR: [
        { status: { in: ["QUOTED", "CREATION_FAILED"] } },
        { status: "CREATION_PENDING", lastErrorCode: UNCONFIRMED },
        { status: "CREATION_PENDING", updatedAt: { lt: new Date(Date.now() - STALE_LOCK_MS) } },
      ],
    },
    data: { status: "CREATION_PENDING", statusRank: 20, lastErrorCode: null, attemptCount: { increment: 1 } },
  });
  if (claim.count === 0) return { ok: false, error: "The courier is already being booked. Try again in a moment." };

  let created: CreatedDelivery;
  try {
    created = await createWithFreshQuote(provider, order, input.prepMinutes);
  } catch (caught) {
    const unsure = caught instanceof DeliveryError ? caught.ambiguous : true;
    await prisma.delivery.update({
      where: { id: delivery.id },
      data: {
        ...(unsure ? {} : { status: "CREATION_FAILED", statusRank: 100 }),
        lastErrorCode: unsure ? UNCONFIRMED : ((caught as DeliveryError).code ?? "ERROR"),
        lastErrorAt: new Date(),
      },
    });
    logger.error("Courier booking failed", { orderId: order.id, unsure, error: err(caught) });
    await recordAuditLog({
      actorType: "SYSTEM",
      action: "DELIVERY_BOOKING_FAILED",
      entityType: "Order",
      entityId: order.id,
      after: { unsure, error: caught instanceof Error ? caught.message : String(caught) },
    });
    const suffix = unsure ? " We're not sure it went through: press Accept again to check." : "";
    return { ok: false, error: staffMessageForDeliveryError(caught) + suffix };
  }

  await prisma.$transaction([
    prisma.delivery.update({
      where: { id: delivery.id },
      data: {
        woltOrderReferenceId: created.orderReferenceId,
        woltDeliveryId: created.providerDeliveryId,
        trackingUrl: created.trackingUrl,
        pickupEta: created.pickupEta,
        dropoffEta: created.dropoffEta,
        lastErrorCode: null,
        raw: created.raw as object,
      },
    }),
    // Conditional: a webhook may already have moved it further along.
    prisma.delivery.updateMany({
      where: { id: delivery.id, statusRank: { lt: 30 } },
      data: { status: "CREATED", statusRank: 30 },
    }),
    // What Wolt actually charges now, which may differ from the checkout quote.
    prisma.order.update({
      where: { id: order.id },
      data: { woltCostCents: created.priceCents, subsidyCents: created.priceCents - order.customerDeliveryFeeCents },
    }),
  ]);

  await recordAuditLog({
    actorType: "SYSTEM",
    action: "DELIVERY_BOOKED",
    entityType: "Order",
    entityId: order.id,
    after: { woltOrderReferenceId: created.orderReferenceId, priceCents: created.priceCents },
  });
  return { ok: true };
}

type OrderForBooking = NonNullable<
  Awaited<
    ReturnType<
      typeof prisma.order.findUnique<{ where: { id: string }; include: { items: { include: { modifiers: true } } } }>
    >
  >
>;

async function createWithFreshQuote(
  provider: DeliveryProvider,
  order: OrderForBooking,
  prepMinutes: number,
): Promise<CreatedDelivery> {
  const settings = await getSettings();
  const foodValueCents = order.totalCents - order.customerDeliveryFeeCents;

  const attempt = async () => {
    // The checkout quote expires within the hour and carries the old prep time.
    const quote = await provider.quote({
      address: {
        street: order.deliveryLine1!,
        city: order.deliveryCity!,
        postcode: order.deliveryPostcode!,
      },
      // The spot the customer confirmed at checkout, not a fresh guess from the address.
      location:
        order.deliveryLatitude != null && order.deliveryLongitude != null
          ? { lat: order.deliveryLatitude, lon: order.deliveryLongitude }
          : undefined,
      prepMinutes,
      foodValueCents,
    });
    if (!quote.binding) throw new DeliveryError("Wolt couldn't confirm the address.", null, 400);

    return provider.create({
      quoteId: quote.quoteId,
      dropoff: quote.dropoff,
      comment: [order.deliveryLine2, order.deliveryInstructions].filter(Boolean).join(" · ") || undefined,
      recipient: { name: order.customerName, phone: order.customerPhone, email: order.customerEmail ?? undefined },
      parcels: order.items.map((item) => ({
        description: [item.nameSnapshot, ...item.modifiers.map((m) => m.nameSnapshot)].join(", "),
        quantity: item.quantity,
        unitPriceCents: item.unitPriceCents,
      })),
      support: { phone: settings.phone, email: settings.email, url: process.env.NEXT_PUBLIC_APP_URL?.startsWith("https://") ? process.env.NEXT_PUBLIC_APP_URL : undefined },
      reference: order.id,
      orderNumber: order.orderNumber,
    });
  };

  try {
    return await attempt();
  } catch (caught) {
    if (caught instanceof DeliveryError && caught.code === "SHIPMENT_PROMISE_NOT_FOUND") return attempt();
    throw caught;
  }
}

export type CancelResult = { ok: true; warning?: string } | { ok: false; error: string };

/** Cancel whatever courier this order has, before the order itself is rejected. */
export async function cancelDelivery(orderId: string, reason: string): Promise<CancelResult> {
  const delivery = await prisma.delivery.findUnique({ where: { orderId } });
  if (!delivery || DEAD_STATUSES.includes(delivery.status)) return { ok: true };

  if (!delivery.woltOrderReferenceId) {
    if (delivery.status !== "CREATION_PENDING") return { ok: true };
    const inFlight =
      delivery.lastErrorCode !== UNCONFIRMED && delivery.updatedAt.getTime() > Date.now() - STALE_LOCK_MS;
    if (inFlight) return { ok: false, error: "The courier is being booked right now. Try again in a moment." };
    return {
      ok: true,
      warning: "Wolt never confirmed this booking. Check the Wolt merchant portal and cancel it there if it's listed.",
    };
  }

  const provider = getDeliveryProvider();
  if (!provider) return { ok: false, error: "Delivery isn't set up on this server." };

  try {
    await provider.cancel(delivery.woltOrderReferenceId, reason.slice(0, 200));
  } catch (caught) {
    logger.error("Courier cancellation failed", { orderId, error: err(caught) });
    return {
      ok: false,
      error: `${staffMessageForDeliveryError(caught)} The courier is still booked; contact Wolt support.`,
    };
  }

  await prisma.delivery.update({ where: { id: delivery.id }, data: { status: "CANCELLED", statusRank: 100 } });
  await recordAuditLog({
    actorType: "SYSTEM",
    action: "DELIVERY_CANCELLED",
    entityType: "Order",
    entityId: orderId,
  });
  return { ok: true };
}
