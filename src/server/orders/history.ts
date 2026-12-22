/** Orders for the owner to look back on, including finished ones. */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";

export async function listPastOrders(search: string) {
  const term = search.trim();
  const where: Prisma.OrderWhereInput = {
    // Checkouts that never became an order would only be noise.
    status: { notIn: ["DRAFT", "PENDING_PAYMENT", "ABANDONED", "FAILED"] },
    ...(term
      ? {
          OR: [
            { orderNumber: { contains: term, mode: "insensitive" } },
            { customerName: { contains: term, mode: "insensitive" } },
            { customerPhone: { contains: term } },
          ],
        }
      : {}),
  };
  return prisma.order.findMany({ where, orderBy: { createdAt: "desc" }, take: 50, include: { payment: true } });
}

export async function getOrderForOwner(id: string) {
  return prisma.order.findUnique({
    where: { id },
    include: {
      items: { include: { modifiers: true } },
      payment: { include: { events: { where: { type: "refund" }, orderBy: { createdAt: "asc" } } } },
    },
  });
}
