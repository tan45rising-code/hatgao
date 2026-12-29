import { prisma } from "@/server/db";
import type { DeliveryPricingRule } from "@/server/pricing/delivery-fee";
import { parseDeliveryRules } from "@/server/pricing/delivery-rules";

/** The delivery pricing rules in force right now. */
export async function loadDeliveryRules(): Promise<DeliveryPricingRule[]> {
  const now = new Date();
  const rows = await prisma.deliveryPricingRule.findMany({
    where: {
      isActive: true,
      AND: [
        { OR: [{ validFrom: null }, { validFrom: { lte: now } }] },
        { OR: [{ validTo: null }, { validTo: { gte: now } }] },
      ],
    },
  });
  return parseDeliveryRules(rows);
}
