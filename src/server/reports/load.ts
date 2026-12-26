/** Reads the payments a report needs. It never writes. */

import { prisma } from "@/server/db";
import type { PaymentRecord, Window } from "@/server/reports/calculate";

/**
 * Every charged payment that was sold or refunded inside the window. Test-mode
 * ones are included and marked; calculate.ts leaves them out.
 */
export async function loadPaymentRecords({ start, end }: Window): Promise<PaymentRecord[]> {
  const range = { gte: start, lt: end };
  const payments = await prisma.payment.findMany({
    where: {
      amountCapturedCents: { gt: 0 },
      OR: [
        { capturedAt: range },
        { capturedAt: null, createdAt: range },
        { events: { some: { type: "refund_sync", createdAt: range } } },
        // A refund with no event of its own is dated by the payment's last update.
        { amountRefundedCents: { gt: 0 }, updatedAt: range },
      ],
    },
    include: {
      order: { include: { items: true } },
      events: { where: { type: "refund_sync" }, orderBy: { createdAt: "asc" } },
    },
    orderBy: { capturedAt: "asc" },
  });

  return payments.map((payment) => {
    const { order } = payment;
    const livemode = (payment.raw as { livemode?: unknown } | null)?.livemode;
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      livemode: typeof livemode === "boolean" ? livemode : null,
      placedAt: order.createdAt,
      chargedAt: payment.capturedAt ?? order.acceptedAt ?? payment.createdAt,
      capturedCents: payment.amountCapturedCents,
      refundedCents: payment.amountRefundedCents,
      deliveryFeeCents: order.customerDeliveryFeeCents,
      discountCents: order.discountCents,
      vatTotalCents: order.vatTotalCents,
      updatedAt: payment.updatedAt,
      items: order.items.map((item) => ({
        name: item.nameSnapshot,
        menuNumber: item.menuNumber,
        quantity: item.quantity,
        lineTotalCents: item.lineTotalCents,
        vatRateBps: item.vatRateBps,
      })),
      refundTotals: payment.events.map((event) => ({
        at: event.createdAt,
        totalCents: Number((event.raw as { amountRefundedCents?: number } | null)?.amountRefundedCents ?? 0),
      })),
    };
  });
}
