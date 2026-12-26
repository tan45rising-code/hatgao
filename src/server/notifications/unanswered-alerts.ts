/**
 * The real database and mail service behind unanswered-alert.ts.
 *
 * RESEND_ALERT_API_KEY (else RESEND_API_KEY) must be a "Full access" Resend
 * key: a send-only one can't cancel. ORDER_ALERT_EMAIL sets who is written to,
 * otherwise the restaurant's address from settings.
 */

import { Resend } from "resend";
import { recordAuditLog } from "@/server/audit/log";
import { prisma } from "@/server/db";
import { err, logger } from "@/server/logging/logger";
import {
  alreadySent,
  createUnansweredAlerts,
  type AlertMail,
  type AlertStore,
} from "@/server/notifications/unanswered-alert";
import { getSettings } from "@/server/settings/get-settings";

const SCHEDULED = "UNANSWERED_ALERT_SCHEDULED";

let client: Resend | null = null;
let cancelAllowed = false;

/** Made on first use, never at import: see gotcha 10 in CLAUDE.md. */
function resend(): Resend {
  const key = process.env.RESEND_ALERT_API_KEY || process.env.RESEND_API_KEY;
  if (!key) throw new Error("No Resend key is set.");
  client ??= new Resend(key);
  return client;
}

const mail: AlertMail = {
  async canCancel() {
    // Listing domains is read-only and, like cancelling, needs full access.
    cancelAllowed ||= !(await resend().domains.list()).error;
    return cancelAllowed;
  },
  async schedule({ subject, text, sendAt, key }) {
    const settings = await getSettings();
    const result = await resend().emails.send(
      {
        from: `${settings.restaurantName} <${process.env.EMAIL_FROM ?? "orders@hatgaocy.com"}>`,
        to: process.env.ORDER_ALERT_EMAIL || settings.email,
        subject,
        text,
        scheduledAt: sendAt.toISOString(),
      },
      { idempotencyKey: key },
    );
    if (result.error || !result.data) throw new Error(result.error?.message ?? "No email id returned.");
    return result.data.id;
  },
  async cancel(id) {
    const result = await resend().emails.cancel(id);
    if (result.error && !alreadySent(result.error.message)) throw new Error(result.error.message);
  },
};

const store: AlertStore = {
  async order(orderId) {
    const order = await prisma.order.findUnique({ where: { id: orderId }, include: { items: true } });
    if (!order) return null;
    return {
      orderNumber: order.orderNumber,
      totalCents: order.totalCents,
      fulfilmentType: order.fulfilmentType,
      itemCount: order.items.reduce((count, item) => count + item.quantity, 0),
      waiting: order.status === "PLACED",
    };
  },
  async timeouts() {
    const settings = await getSettings();
    return {
      first: settings.orderAckTimeoutMinutes,
      second: settings.orderAckEscalationMinutes,
      timezone: settings.timezone,
    };
  },
  // Kept in the audit log, so this needs no new table.
  async saveEmailIds(orderId, ids) {
    await recordAuditLog({
      actorType: "SYSTEM",
      action: SCHEDULED,
      entityType: "Order",
      entityId: orderId,
      after: { emailIds: ids },
    });
  },
  async emailIds(orderId) {
    const entries = await prisma.auditLog.findMany({
      where: { entityType: "Order", entityId: orderId, action: SCHEDULED },
    });
    return entries.flatMap((entry) => (entry.after as { emailIds?: string[] } | null)?.emailIds ?? []);
  },
};

const alerts = createUnansweredAlerts({
  mail,
  store,
  ordersUrl: `${process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"}/admin/orders`,
  now: () => new Date(),
  onError: (message, error) => logger.error(message, { error: err(error) }),
});

export const scheduleUnansweredAlerts = alerts.schedule;
export const cancelUnansweredAlerts = alerts.cancel;
