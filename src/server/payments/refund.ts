/**
 * Giving money back, fully or in part.
 *
 * Stripe is the source of truth for how much has been refunded: after any
 * refund, ours or one made in Stripe's dashboard, we copy its figures rather
 * than adding up our own.
 *
 * Refunding does not cancel the order or its courier.
 */

import type Stripe from "stripe";
import { prisma } from "@/server/db";
import { recordAuditLog } from "@/server/audit/log";
import { logger, err } from "@/server/logging/logger";
import { stripe } from "@/server/payments/stripe/client";
import { refundProblem, refundStateFromCharge } from "@/server/payments/refund-rules";

export async function syncRefundsFromStripe(paymentIntentId: string): Promise<void> {
  const payment = await prisma.payment.findUnique({ where: { providerPaymentIntentId: paymentIntentId } });
  if (!payment) return;

  const intent = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ["latest_charge"] });
  const charge = intent.latest_charge as Stripe.Charge | null;
  const state = charge ? refundStateFromCharge(charge) : null;
  if (!state) return;
  if (state.status === payment.status && state.amountRefundedCents === payment.amountRefundedCents) return;

  await prisma.$transaction([
    prisma.payment.update({ where: { id: payment.id }, data: state }),
    prisma.paymentEvent.create({
      data: {
        paymentId: payment.id,
        type: "refund_sync",
        fromStatus: payment.status,
        toStatus: state.status,
        raw: { amountRefundedCents: state.amountRefundedCents },
      },
    }),
  ]);
}

export type RefundResult = { ok: true } | { ok: false; error: string };

export async function refundOrder(input: {
  orderId: string;
  amountCents: number;
  expectedRefundedCents: number;
  reason: string;
  actorId: string;
}): Promise<RefundResult> {
  const order = await prisma.order.findUnique({ where: { id: input.orderId }, include: { payment: true } });
  const payment = order?.payment;
  if (!order || !payment?.providerPaymentIntentId) return { ok: false, error: "Order not found." };

  const reason = input.reason.trim().slice(0, 300);
  if (!reason) return { ok: false, error: "Say why you're refunding, for your records." };

  const problem = refundProblem(payment, input.amountCents, input.expectedRefundedCents);
  if (problem) return { ok: false, error: problem };

  // Two presses, or two people, produce the same key, so Stripe pays out once.
  // A refund Stripe definitely refused moves the key on so it can be retried.
  const refusals = await prisma.paymentEvent.count({ where: { paymentId: payment.id, type: "refund_failed" } });
  const idempotencyKey = `refund-${payment.id}-${payment.amountRefundedCents}-${refusals}`;

  let refund: Stripe.Refund;
  try {
    refund = await stripe.refunds.create(
      {
        payment_intent: payment.providerPaymentIntentId,
        amount: input.amountCents,
        metadata: { orderId: order.id, orderNumber: order.orderNumber },
      },
      { idempotencyKey },
    );
    if (refund.status === "failed" || refund.status === "canceled") {
      throw Object.assign(new Error(refund.failure_reason ?? "The bank refused the refund."), {
        type: "StripeInvalidRequestError",
      });
    }
  } catch (caught) {
    logger.error("Refund failed", { orderId: order.id, error: err(caught) });
    const message = caught instanceof Error ? caught.message : String(caught);
    const refused = (caught as { type?: string }).type === "StripeInvalidRequestError";
    if (refused) {
      await prisma.paymentEvent.create({
        data: { paymentId: payment.id, type: "refund_failed", raw: { error: message } },
      });
    }
    await recordAuditLog({
      actorType: "STAFF",
      actorId: input.actorId,
      action: "REFUND_FAILED",
      entityType: "Order",
      entityId: order.id,
      after: { amountCents: input.amountCents, refused, error: message },
    });
    // The page may be behind Stripe, e.g. after a refund made in the dashboard.
    await syncRefundsFromStripe(payment.providerPaymentIntentId).catch(() => {});
    return {
      ok: false,
      error: refused
        ? `Stripe refused the refund: ${message}`
        : "We couldn't confirm the refund with Stripe. Reload in a minute and check before trying again.",
    };
  }

  // Keyed on Stripe's refund id: a double press gets the same refund back and
  // must not appear twice in the history.
  await prisma.paymentEvent.createMany({
    data: {
      id: refund.id,
      paymentId: payment.id,
      type: "refund",
      raw: { refundId: refund.id, amountCents: input.amountCents, reason, actorId: input.actorId },
    },
    skipDuplicates: true,
  });
  await recordAuditLog({
    actorType: "STAFF",
    actorId: input.actorId,
    action: "ORDER_REFUNDED",
    entityType: "Order",
    entityId: order.id,
    after: { amountCents: input.amountCents, reason, refundId: refund.id },
  });

  // The money has moved whether or not this works; the webhook will catch up.
  await syncRefundsFromStripe(payment.providerPaymentIntentId).catch((caught) =>
    logger.error("Refund made but not yet recorded", { orderId: order.id, error: err(caught) }),
  );
  return { ok: true };
}
