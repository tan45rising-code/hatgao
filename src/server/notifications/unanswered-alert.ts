/**
 * Emails the owner when a paid order is neither accepted nor rejected in time.
 *
 * The site's scheduled job only runs once a day, so nothing here waits or
 * polls. When an order arrives, the emails are handed to the mail service to
 * send later; answering the order cancels them. That works with the kitchen
 * tablet off.
 *
 * The database and the mail service are passed in, so this can be tested
 * without either. unanswered-alerts.ts plugs in the real ones.
 */

import { formatCents } from "@/lib/money";

export type AlertEmail = { subject: string; text: string; sendAt: Date; key: string };

export type AlertMail = {
  /** False if queued emails could not be cancelled, say with a send-only key. */
  canCancel(): Promise<boolean>;
  /** Queues an email and returns its id. */
  schedule(email: AlertEmail): Promise<string>;
  cancel(id: string): Promise<void>;
};

export type AlertOrder = {
  orderNumber: string;
  totalCents: number;
  fulfilmentType: "PICKUP" | "DELIVERY";
  itemCount: number;
  /** True while nobody has accepted or rejected it. */
  waiting: boolean;
};

export type AlertStore = {
  order(orderId: string): Promise<AlertOrder | null>;
  /** Minutes until the first and second email. */
  timeouts(): Promise<{ first: number; second: number; timezone: string }>;
  saveEmailIds(orderId: string, ids: string[]): Promise<void>;
  emailIds(orderId: string): Promise<string[]>;
};

export type AlertDeps = {
  mail: AlertMail;
  store: AlertStore;
  ordersUrl: string;
  now: () => Date;
  onError: (message: string, error: unknown) => void;
};

/**
 * Queued emails reached the inbox about 2 minutes late, so each is queued this
 * much before the minute it names.
 */
const SEND_EARLY_MINUTES = 1;

/**
 * The mail service's answer when an email has already gone out. Normal for an
 * order answered after an alert was sent, so not worth reporting.
 */
export function alreadySent(message: string): boolean {
  return /not scheduled/i.test(message);
}

export function alertEmails(
  orderId: string,
  order: AlertOrder,
  settings: { first: number; second: number; timezone: string },
  placedAt: Date,
  ordersUrl: string,
): AlertEmail[] {
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: settings.timezone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(placedAt);
  const kind = order.fulfilmentType === "DELIVERY" ? "delivery" : "collection";
  const items = `${order.itemCount} ${order.itemCount === 1 ? "item" : "items"}`;
  const stages = settings.second > settings.first ? [settings.first, settings.second] : [settings.first];

  return stages.map((minutes, stage) => ({
    subject:
      stage === 0
        ? `Order ${order.orderNumber} is waiting: not answered after ${minutes} minutes`
        : `URGENT: order ${order.orderNumber} still not answered after ${minutes} minutes`,
    text: [
      `Order ${order.orderNumber} (${kind}, ${items}, ${formatCents(order.totalCents)}) came in at ${time}.`,
      "Nobody has accepted or rejected it yet.",
      "",
      `Open the orders page: ${ordersUrl}`,
      "",
      "Check the tablet is on, online and showing Orders.",
      "The customer's card is only on hold. Nothing is charged until you accept.",
    ].join("\n"),
    sendAt: new Date(placedAt.getTime() + Math.max(0, minutes - SEND_EARLY_MINUTES) * 60_000),
    key: `unanswered-${orderId}-${stage}`,
  }));
}

export function createUnansweredAlerts({ mail, store, ordersUrl, now, onError }: AlertDeps) {
  async function cancel(orderId: string): Promise<void> {
    try {
      const ids = await store.emailIds(orderId);
      await Promise.all(
        // One that has already been sent can't be cancelled; that's fine.
        ids.map((id) => mail.cancel(id).catch((error) => onError("Could not cancel an order alert", error))),
      );
    } catch (error) {
      onError("Could not cancel order alerts", error);
    }
  }

  /** Never throws: a mail problem must not disturb taking the order. */
  async function schedule(orderId: string): Promise<void> {
    try {
      const order = await store.order(orderId);
      if (!order?.waiting) return;
      if (!(await mail.canCancel())) {
        onError("Order alerts are off: the email key cannot cancel a queued email", new Error("send-only key"));
        return;
      }

      const emails = alertEmails(orderId, order, await store.timeouts(), now(), ordersUrl);
      const ids: string[] = [];
      for (const email of emails) {
        try {
          ids.push(await mail.schedule(email));
        } catch (error) {
          onError("Could not queue an order alert", error);
        }
      }
      if (ids.length === 0) return;
      await store.saveEmailIds(orderId, ids);

      // Staff may have answered while the emails were being queued.
      if (!(await store.order(orderId))?.waiting) await cancel(orderId);
    } catch (error) {
      onError("Could not queue order alerts", error);
    }
  }

  return { schedule, cancel };
}
