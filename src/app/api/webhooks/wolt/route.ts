/**
 * Wolt Drive webhook receiver. Same inbox pattern as the Stripe route: store
 * first, then process; a PROCESSED row is a duplicate, anything else is
 * retried. Processed inline, not through the job queue: the cron only runs
 * daily, and this is a handful of DB writes.
 */

import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { readWoltConfig } from "@/server/delivery/config";
import { applyDeliveryEvent } from "@/server/delivery/apply-webhook";
import { verifyWoltWebhook, type DeliveryWebhookEvent } from "@/server/delivery/wolt/webhook";
import { logger, err } from "@/server/logging/logger";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const config = readWoltConfig();
  if (!config) return NextResponse.json({ error: "Delivery is not configured." }, { status: 503 });

  let event: DeliveryWebhookEvent;
  try {
    const body = (await req.json()) as { token?: unknown };
    if (typeof body.token !== "string") throw new Error("Missing token.");
    event = await verifyWoltWebhook(body.token, config.webhookSecret);
  } catch (caught) {
    logger.warn("Rejected a Wolt webhook", { error: err(caught) });
    return NextResponse.json({ error: "Invalid webhook." }, { status: 401 });
  }

  const key = { provider: "wolt", providerEventId: event.eventId };
  try {
    await prisma.webhookEvent.create({
      data: {
        ...key,
        eventType: event.type,
        payload: event.payload as Prisma.InputJsonValue,
        dispatchedAt: event.dispatchedAt ? new Date(event.dispatchedAt) : null,
      },
    });
  } catch (caught) {
    if (!(caught instanceof Prisma.PrismaClientKnownRequestError) || caught.code !== "P2002") throw caught;
    const existing = await prisma.webhookEvent.findUnique({ where: { provider_providerEventId: key } });
    if (existing?.status === "PROCESSED") return NextResponse.json({ received: true, duplicate: true });
  }

  const where = { provider_providerEventId: key };
  try {
    const outcome = await applyDeliveryEvent(event);
    await prisma.webhookEvent.update({
      where,
      data: {
        status: "PROCESSED",
        processedAt: new Date(),
        attempts: { increment: 1 },
        error: outcome === "UNKNOWN_DELIVERY" ? "No matching delivery." : null,
      },
    });
  } catch (caught) {
    logger.error("Wolt webhook processing failed", { eventType: event.type, error: err(caught) });
    await prisma.webhookEvent.update({
      where,
      data: { status: "FAILED", error: err(caught).message, attempts: { increment: 1 } },
    });
    return NextResponse.json({ error: "Processing failed." }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
