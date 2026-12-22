"use server";

/**
 * Pickup and delivery kill switches, order minimums, prep times and the
 * large-order warning. No UI yet for delivery pricing rules (Phase 5).
 */

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/auth";
import { prisma } from "@/server/db";
import { recordAuditLog } from "@/server/audit/log";
import { parsePriceToCents } from "@/lib/money";
import { getSettings } from "@/server/settings/get-settings";

async function requireOwner() {
  const session = await auth();
  if (!session) redirect("/admin/login");
  // A Server Action can be invoked from any page URL, so middleware's route
  // check isn't enough on its own.
  if (session.user.role !== "OWNER") redirect("/admin");
  return session;
}

const settingsSchema = z.object({
  pickupEnabled: z.coerce.boolean(),
  minOrderPickup: z.string().trim().min(1),
  deliveryEnabled: z.coerce.boolean(),
  minOrderDelivery: z.string().trim().min(1),
  largeOrderItemThreshold: z.coerce.number().int().positive(),
  defaultPrepMinutes: z.coerce.number().int().positive(),
  peakPrepMinutes: z.coerce.number().int().positive(),
});

export async function updateSettingsAction(formData: FormData): Promise<void> {
  const session = await requireOwner();
  const before = await getSettings();

  const parsed = settingsSchema.parse({
    pickupEnabled: formData.get("pickupEnabled") === "on",
    minOrderPickup: formData.get("minOrderPickup"),
    deliveryEnabled: formData.get("deliveryEnabled") === "on",
    minOrderDelivery: formData.get("minOrderDelivery"),
    largeOrderItemThreshold: formData.get("largeOrderItemThreshold"),
    defaultPrepMinutes: formData.get("defaultPrepMinutes"),
    peakPrepMinutes: formData.get("peakPrepMinutes"),
  });

  const data = {
    pickupEnabled: parsed.pickupEnabled,
    minOrderPickupCents: parsePriceToCents(parsed.minOrderPickup),
    deliveryEnabled: parsed.deliveryEnabled,
    minOrderDeliveryCents: parsePriceToCents(parsed.minOrderDelivery),
    largeOrderItemThreshold: parsed.largeOrderItemThreshold,
    defaultPrepMinutes: parsed.defaultPrepMinutes,
    peakPrepMinutes: parsed.peakPrepMinutes,
  };

  await prisma.settings.upsert({
    where: { id: "singleton" },
    update: data,
    create: { id: "singleton", ...data },
  });

  await recordAuditLog({
    actorType: "STAFF",
    actorId: session.user.id,
    action: "SETTINGS_UPDATED",
    entityType: "Settings",
    entityId: "singleton",
    before: {
      pickupEnabled: before.pickupEnabled,
      minOrderPickupCents: before.minOrderPickupCents,
      deliveryEnabled: before.deliveryEnabled,
      minOrderDeliveryCents: before.minOrderDeliveryCents,
      largeOrderItemThreshold: before.largeOrderItemThreshold,
      defaultPrepMinutes: before.defaultPrepMinutes,
      peakPrepMinutes: before.peakPrepMinutes,
    },
    after: data,
  });

  revalidatePath("/admin/settings");
}
