/**
 * Apply one verified delivery event. Safe to run twice: the delivery only
 * moves forward (see wolt/events.ts) and the order follows the delivery.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { recordAuditLog } from "@/server/audit/log";
import { logger } from "@/server/logging/logger";
import { applyWoltEvent, statusForEvent, type DeliveryStatus } from "@/server/delivery/wolt/events";
import type { DeliveryWebhookEvent } from "@/server/delivery/wolt/webhook";
import { assertTransition, type OrderStatus } from "@/server/orders/state-machine";

export async function applyDeliveryEvent(event: DeliveryWebhookEvent): Promise<"APPLIED" | "UNKNOWN_DELIVERY"> {
  // Our own order id is the fallback: an event can beat the create response.
  const delivery =
    (event.orderReferenceId
      ? await prisma.delivery.findUnique({ where: { woltOrderReferenceId: event.orderReferenceId } })
      : null) ??
    (event.merchantReference
      ? await prisma.delivery.findUnique({ where: { orderId: event.merchantReference } })
      : null);
  if (!delivery) return "UNKNOWN_DELIVERY";

  // Another order's event must never be applied through the fallback.
  if (delivery.woltOrderReferenceId && event.orderReferenceId && delivery.woltOrderReferenceId !== event.orderReferenceId) {
    return "UNKNOWN_DELIVERY";
  }

  const dispatchedAt = event.dispatchedAt ? new Date(event.dispatchedAt) : null;

  await prisma.deliveryEvent.create({
    data: { deliveryId: delivery.id, type: event.type, dispatchedAt, raw: event.payload as Prisma.InputJsonValue },
  });
  await prisma.delivery.update({
    where: { id: delivery.id },
    data: {
      ...(event.orderReferenceId ? { woltOrderReferenceId: event.orderReferenceId } : {}),
      ...(event.pickupEta ? { pickupEta: event.pickupEta } : {}),
      ...(event.dropoffEta ? { dropoffEta: event.dropoffEta } : {}),
    },
  });

  // Compare-and-set on the rank, so concurrent events can't move it backwards.
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await prisma.delivery.findUniqueOrThrow({ where: { id: delivery.id } });
    const decision = applyWoltEvent({
      currentStatus: current.status as DeliveryStatus,
      eventType: event.type,
    });
    if (!decision.advance) break;

    const moved = await prisma.delivery.updateMany({
      where: { id: current.id, status: current.status },
      data: {
        status: decision.nextStatus,
        statusRank: decision.nextRank,
        ...(event.failureReason ? { lastErrorCode: event.failureReason.slice(0, 200), lastErrorAt: new Date() } : {}),
      },
    });
    if (moved.count === 1) break;
  }

  // Sync from the delivery's state, not the event, so a redelivery repairs a
  // half-applied earlier attempt.
  const latest = await prisma.delivery.findUniqueOrThrow({ where: { id: delivery.id } });
  await syncOrder(delivery.orderId, latest.status as DeliveryStatus);

  const reported = statusForEvent(event.type);
  if (reported === "REJECTED" || reported === "CANCELLED" || reported === "CUSTOMER_NO_SHOW") {
    logger.error("Wolt ended a delivery without delivering", { orderId: delivery.orderId, type: event.type });
    await recordAuditLog({
      actorType: "WOLT",
      action: "DELIVERY_FAILED",
      entityType: "Order",
      entityId: delivery.orderId,
      after: { type: event.type, reason: event.failureReason },
    });
  }
  return "APPLIED";
}

/** The order can't skip steps, so walk it forward one legal transition at a time. */
const PATH: OrderStatus[] = ["ACCEPTED", "READY", "OUT_FOR_DELIVERY", "COMPLETED"];

async function syncOrder(orderId: string, status: DeliveryStatus): Promise<void> {
  const target: OrderStatus | null =
    status === "DELIVERED"
      ? "COMPLETED"
      : status === "PICKED_UP" || status === "DROPOFF_STARTED"
        ? "OUT_FOR_DELIVERY"
        : null;
  if (!target) return;

  for (let step = 0; step < PATH.length; step++) {
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    // PREPARING sits between ACCEPTED and READY.
    const position = PATH.indexOf(order.status === "PREPARING" ? "ACCEPTED" : (order.status as OrderStatus));
    // Not yet accepted (position -1), or already there.
    if (position < 0 || position >= PATH.indexOf(target)) return;

    const next = PATH[position + 1]!;
    assertTransition(order.status as OrderStatus, next, { fulfilmentType: order.fulfilmentType, actorType: "WOLT" });

    const moved = await prisma.order.updateMany({
      where: { id: order.id, version: order.version },
      data: {
        status: next,
        version: { increment: 1 },
        ...(next === "COMPLETED" ? { completedAt: new Date() } : {}),
      },
    });
    if (moved.count === 0) continue;
    await prisma.orderEvent.create({
      data: { orderId: order.id, fromStatus: order.status, toStatus: next, actorType: "WOLT" },
    });
  }
}
