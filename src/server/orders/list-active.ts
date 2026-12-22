/**
 * Feeds the kitchen board — both its first paint (Server Component) and
 * its polling loop (Server Action) — so the two never drift into
 * different shapes.
 */

import { prisma } from "@/server/db";
import { getSettings } from "@/server/settings/get-settings";
import type { OrderStatus } from "@/server/orders/state-machine";

const ACTIVE_STATUSES: OrderStatus[] = ["PLACED", "ACCEPTED", "PREPARING", "READY", "AWAITING_PICKUP", "OUT_FOR_DELIVERY"];

export type KitchenOrderModifier = {
  name: string;
  priceDeltaCents: number;
};

export type KitchenOrderItem = {
  id: string;
  nameSnapshot: string;
  menuNumber: number | null;
  quantity: number;
  notes: string | null;
  modifiers: KitchenOrderModifier[];
};

export type KitchenOrderSummary = {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  version: number;
  customerName: string;
  customerPhone: string;
  notes: string | null;
  totalCents: number;
  createdAt: Date;
  promisedReadyAt: Date | null;
  items: KitchenOrderItem[];
  fulfilmentType: "PICKUP" | "DELIVERY";
  delivery: {
    address: string;
    booked: boolean;
    status: string;
    pickupEta: Date | null;
    trackingUrl: string | null;
    errorCode: string | null;
    /** Too big for one car risks a €3.00 Extra Courier Fee. */
    isLarge: boolean;
  } | null;
};

export async function getActiveOrders(): Promise<KitchenOrderSummary[]> {
  const { largeOrderItemThreshold } = await getSettings();
  const orders = await prisma.order.findMany({
    where: { status: { in: ACTIVE_STATUSES } },
    orderBy: { createdAt: "asc" },
    include: { items: { include: { modifiers: true } }, delivery: true },
  });

  return orders.map((order) => ({
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status as OrderStatus,
    version: order.version,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    notes: order.notes,
    totalCents: order.totalCents,
    createdAt: order.createdAt,
    promisedReadyAt: order.promisedReadyAt,
    fulfilmentType: order.fulfilmentType,
    delivery: order.delivery
      ? {
          address: [order.deliveryLine1, order.deliveryLine2, order.deliveryPostcode, order.deliveryCity]
            .filter(Boolean)
            .join(", "),
          booked: order.delivery.woltOrderReferenceId !== null,
          status: order.delivery.status,
          pickupEta: order.delivery.pickupEta,
          trackingUrl: order.delivery.trackingUrl,
          errorCode: order.delivery.lastErrorCode,
          isLarge: order.items.reduce((n, item) => n + item.quantity, 0) > largeOrderItemThreshold,
        }
      : null,
    items: order.items.map((item) => ({
      id: item.id,
      nameSnapshot: item.nameSnapshot,
      menuNumber: item.menuNumber,
      quantity: item.quantity,
      notes: item.notes,
      modifiers: item.modifiers.map((m) => ({ name: m.nameSnapshot, priceDeltaCents: m.priceDeltaCents })),
    })),
  }));
}
