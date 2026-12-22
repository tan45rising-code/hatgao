/**
 * The arithmetic of refunds, with no database or Stripe in it so it can be
 * tested directly.
 */

import { formatCents } from "@/lib/money";

type RefundState = "CAPTURED" | "PARTIALLY_REFUNDED" | "REFUNDED";

/** What can still be given back. Nothing unless the money was actually taken. */
export function refundableCents(payment: {
  status: string;
  amountCapturedCents: number;
  amountRefundedCents: number;
}): number {
  if (payment.status !== "CAPTURED" && payment.status !== "PARTIALLY_REFUNDED") return 0;
  return Math.max(payment.amountCapturedCents - payment.amountRefundedCents, 0);
}

/** Why this refund must not go ahead, or null if it may. */
export function refundProblem(
  payment: { status: string; amountCapturedCents: number; amountRefundedCents: number },
  amountCents: number,
  /** The refunded total the person was looking at when they pressed the button. */
  expectedRefundedCents: number,
): string | null {
  if (payment.amountRefundedCents !== expectedRefundedCents) {
    return "A refund has been made since you opened this page. Check the figures and try again.";
  }
  if (payment.amountCapturedCents === 0) return "Nothing has been charged for this order.";
  const available = refundableCents(payment);
  if (available === 0) return "There's nothing left to refund on this order.";
  if (!Number.isInteger(amountCents) || amountCents <= 0) return "Enter an amount above zero.";
  if (amountCents > available) return `The most you can refund is ${formatCents(available)}.`;
  return null;
}

/**
 * What Stripe's charge says our payment should read. Null when no money was
 * ever taken: Stripe also reports a released card hold as "refunded".
 */
export function refundStateFromCharge(charge: {
  captured: boolean;
  amount_captured: number;
  amount_refunded: number;
}): { amountCapturedCents: number; amountRefundedCents: number; status: RefundState } | null {
  if (!charge.captured) return null;
  const status: RefundState =
    charge.amount_refunded <= 0
      ? "CAPTURED"
      : charge.amount_refunded >= charge.amount_captured
        ? "REFUNDED"
        : "PARTIALLY_REFUNDED";
  return {
    amountCapturedCents: charge.amount_captured,
    amountRefundedCents: charge.amount_refunded,
    status,
  };
}
