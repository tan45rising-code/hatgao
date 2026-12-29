import { offerLines } from "@/lib/offers";
import { isDeliveryOffered } from "@/server/delivery/availability";
import { loadDeliveryRules } from "@/server/delivery/load-rules";

/** What to advertise, read from the same settings and rules checkout charges by. */
export async function loadOfferLines(settings: {
  deliveryEnabled: boolean;
  pickupEnabled: boolean;
  pickupDiscountBps: number;
}): Promise<string[]> {
  const rules = isDeliveryOffered(settings) ? await loadDeliveryRules() : [];
  const free = rules.find((rule) => rule.type === "FREE_ABOVE_THRESHOLD");
  return offerLines({
    pickupDiscountBps: settings.pickupEnabled ? settings.pickupDiscountBps : 0,
    freeDeliveryFromCents: free ? free.thresholdCents : null,
  });
}
