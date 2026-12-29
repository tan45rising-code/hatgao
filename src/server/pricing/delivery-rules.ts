/**
 * `DeliveryPricingRule` rows carry their settings as JSON. Parse them into the
 * engine's types; a malformed row is skipped, and with no usable rule the
 * customer pays exactly Wolt's price (the engine's safe default).
 */

import { z } from "zod";
import type { DeliveryPricingRule } from "@/server/pricing/delivery-fee";

const cents = z.number().int().nonnegative();

const ruleSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("FLAT_FEE"),
    priority: z.number(),
    feeCents: cents,
    maxDistanceMetres: z.number().int().positive().optional(),
  }),
  z.object({ type: z.literal("PASS_THROUGH"), priority: z.number() }),
  z.object({ type: z.literal("CAPPED_PASS_THROUGH"), priority: z.number(), capCents: cents }),
  z.object({ type: z.literal("FREE_ABOVE_THRESHOLD"), priority: z.number(), thresholdCents: cents }),
  z.object({
    type: z.literal("TIERED_BY_ORDER_VALUE"),
    priority: z.number(),
    tiers: z.array(z.object({ minSubtotalCents: cents, feeCents: cents })),
  }),
  z.object({ type: z.literal("DISTANCE_GUARD"), priority: z.number(), maxWoltCostCents: cents }),
]);

export function parseDeliveryRules(
  rows: Array<{ ruleType: string; priority: number; config: unknown }>,
): DeliveryPricingRule[] {
  return rows.flatMap((row) => {
    const config = typeof row.config === "object" && row.config !== null ? row.config : {};
    const parsed = ruleSchema.safeParse({ ...config, type: row.ruleType, priority: row.priority });
    return parsed.success ? [parsed.data] : [];
  });
}
