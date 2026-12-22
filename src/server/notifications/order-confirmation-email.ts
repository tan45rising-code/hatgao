/**
 * Order confirmation email, sent once — from `src/server/orders/accept.ts`,
 * right after staff Accept an order.
 *
 * Deliberately NOT sent at `PLACED` (payment authorized, order just
 * landed on the kitchen board) — that used to be the trigger, and it was
 * wrong: a customer who got a "confirmed" email and then had their order
 * Rejected had no way to know anything had changed. `ACCEPTED` is the
 * point staff have actually committed to making the food (architecture
 * doc calls it "the atomic pivot") — the first moment "confirmed" is
 * actually true. See `order-rejection-email.ts` for the other half of
 * this: a rejected order now gets its own email instead of silence.
 *
 * Best-effort and non-blocking by design: a failed send must never turn
 * a successful Accept into an error shown to staff. `sendOrderConfirmationEmail`
 * catches everything, logs and audits it — never throws — and hands the
 * failure to the job queue for a few retries with backoff (see
 * `src/server/jobs`) instead of just giving up after one attempt.
 * `sendOrderConfirmationEmailOrThrow` is the throwing version the job
 * worker actually retries; it does the real work and is the only thing
 * that changed when the retry path was added — the accept.ts call site
 * and its never-throws contract are untouched. `customerEmail` is
 * optional at checkout, so both are a no-op when there isn't one.
 */

import { prisma } from "@/server/db";
import { resend } from "@/server/notifications/resend-client";
import { getSettings } from "@/server/settings/get-settings";
import { recordAuditLog } from "@/server/audit/log";
import { formatCents } from "@/lib/money";
import { escapeHtml } from "@/lib/html-escape";
import { enqueueJob } from "@/server/jobs/enqueue";
import { logger, err } from "@/server/logging/logger";

function buildEmailHtml(input: {
  restaurantName: string;
  addressLine: string;
  city: string;
  phone: string;
  orderNumber: string;
  statusUrl: string;
  items: Array<{ nameSnapshot: string; quantity: number; lineTotalCents: number; modifierNames: string[] }>;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  delivery: { address: string; feeCents: number; trackingUrl: string | null } | null;
}): string {
  const rows = input.items
    .map((item) => {
      const modifiers = item.modifierNames.length
        ? `<div style="color:#6b6157;font-size:13px;">${escapeHtml(item.modifierNames.join(", "))}</div>`
        : "";
      return `
        <tr>
          <td style="padding:6px 0;">
            <div>${item.quantity}× ${escapeHtml(item.nameSnapshot)}</div>
            ${modifiers}
          </td>
          <td style="padding:6px 0;text-align:right;white-space:nowrap;">${formatCents(item.lineTotalCents)}</td>
        </tr>`;
    })
    .join("");

  const discountRow =
    input.discountCents > 0
      ? `<tr><td style="padding:4px 0;color:#6b6157;">Discount</td><td style="padding:4px 0;text-align:right;color:#6b6157;">-${formatCents(input.discountCents)}</td></tr>`
      : "";

  const feeRow = input.delivery
    ? `<tr><td style="padding:4px 0;color:#6b6157;">Delivery by Wolt</td><td style="padding:4px 0;text-align:right;color:#6b6157;">${formatCents(input.delivery.feeCents)}</td></tr>`
    : "";

  const fulfilment = input.delivery
    ? `<p style="margin-top:20px;"><strong>Delivery by Wolt</strong><br>
      ${escapeHtml(input.delivery.address)}<br>
      Keep your phone on: the courier waits 5 minutes and will try to call you twice.
      ${input.delivery.trackingUrl ? `<br><a href="${escapeHtml(input.delivery.trackingUrl)}" style="color:#c52d24;">Track your courier</a>` : ""}
    </p>
    <p>Questions? ${escapeHtml(input.restaurantName)}, ${escapeHtml(input.phone)}</p>`
    : `<p style="margin-top:20px;"><strong>Collection</strong><br>
      ${escapeHtml(input.restaurantName)}, ${escapeHtml(input.addressLine)}, ${escapeHtml(input.city)}<br>
      ${escapeHtml(input.phone)}
    </p>`;

  return `
  <div style="font-family:sans-serif;max-width:480px;margin:0 auto;color:#141313;">
    <h1 style="font-size:20px;">Order ${escapeHtml(input.orderNumber)} confirmed</h1>
    <p>Thanks for ordering from ${escapeHtml(input.restaurantName)} — we've got your order and the kitchen's on it.</p>
    <table style="width:100%;border-collapse:collapse;">${rows}</table>
    <table style="width:100%;border-collapse:collapse;border-top:1px solid #e5ddd0;margin-top:8px;padding-top:8px;">
      <tr><td style="padding:4px 0;color:#6b6157;">Subtotal</td><td style="padding:4px 0;text-align:right;color:#6b6157;">${formatCents(input.subtotalCents)}</td></tr>
      ${discountRow}
      ${feeRow}
      <tr><td style="padding:4px 0;font-weight:600;">Total</td><td style="padding:4px 0;text-align:right;font-weight:600;">${formatCents(input.totalCents)}</td></tr>
    </table>
    ${fulfilment}
    <p><a href="${input.statusUrl}" style="color:#c52d24;">Track your order status</a></p>
  </div>`;
}

/**
 * Does the real work; throws on any failure instead of swallowing it.
 * Exported only for `src/server/jobs/handlers.ts`, which needs a real
 * exception to know a retry attempt failed — every other call site
 * should use `sendOrderConfirmationEmail` below instead.
 */
export async function sendOrderConfirmationEmailOrThrow(orderId: string): Promise<void> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: { include: { modifiers: true } }, delivery: true },
  });

  if (!order || !order.customerEmail) return;

  const settings = await getSettings();
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  const statusUrl = `${appUrl}/order/${order.publicToken}`;

  const html = buildEmailHtml({
    restaurantName: settings.restaurantName,
    addressLine: settings.addressLine,
    city: settings.city,
    phone: settings.phone,
    orderNumber: order.orderNumber,
    statusUrl,
    items: order.items.map((item) => ({
      nameSnapshot: item.nameSnapshot,
      quantity: item.quantity,
      lineTotalCents: item.lineTotalCents,
      modifierNames: item.modifiers.map((m) => m.nameSnapshot),
    })),
    subtotalCents: order.subtotalCents,
    discountCents: order.discountCents,
    totalCents: order.totalCents,
    delivery:
      order.fulfilmentType === "DELIVERY"
        ? {
            address: [order.deliveryLine1, order.deliveryLine2, order.deliveryPostcode, order.deliveryCity]
              .filter(Boolean)
              .join(", "),
            feeCents: order.customerDeliveryFeeCents,
            trackingUrl: order.delivery?.trackingUrl ?? null,
          }
        : null,
  });

  const fromAddress = process.env.EMAIL_FROM ?? "orders@hatgaocy.com";
  const result = await resend.emails.send({
    from: `${settings.restaurantName} <${fromAddress}>`,
    to: order.customerEmail,
    subject: `Order ${order.orderNumber} confirmed — ${settings.restaurantName}`,
    html,
  });

  if (result.error) {
    throw new Error(result.error.message);
  }

  await recordAuditLog({
    actorType: "SYSTEM",
    action: "ORDER_CONFIRMATION_EMAIL_SENT",
    entityType: "Order",
    entityId: order.id,
    after: { to: order.customerEmail, resendId: result.data?.id },
  });
}

export async function sendOrderConfirmationEmail(orderId: string): Promise<void> {
  // Everything below is inside this one try, not just the send call —
  // the whole point of this function is that it NEVER throws (see the
  // doc comment above). accept.ts calls this after the order is already
  // durably ACCEPTED and captured; a thrown error here would surface to
  // staff as a failed Accept even though the money's already taken and
  // the kitchen already has the order — strictly worse than a logged,
  // silent-to-staff email failure.
  try {
    await sendOrderConfirmationEmailOrThrow(orderId);
  } catch (caught) {
    // Never throw out of here — see the file-level doc comment. This is
    // the one place a failure is allowed to be silent to the customer
    // (they still have the on-screen confirmation page); it's not silent
    // to us, it's audited, and it's handed to the job queue for a few
    // retries with backoff instead of just being given up on.
    logger.error("Order confirmation email failed", { orderId, error: err(caught) });
    await recordAuditLog({
      actorType: "SYSTEM",
      action: "ORDER_CONFIRMATION_EMAIL_FAILED",
      entityType: "Order",
      entityId: orderId,
      after: { error: caught instanceof Error ? caught.message : String(caught) },
    });
    await enqueueJob("SEND_ORDER_CONFIRMATION_EMAIL", { orderId });
  }
}
