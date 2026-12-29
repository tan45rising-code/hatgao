/** Customer-facing wording for the current offers, so every page says the same. */

import { formatCents } from "@/lib/money";

export function pickupDiscountLabel(pickupDiscountBps: number): string | null {
  return pickupDiscountBps > 0 ? `${pickupDiscountBps / 100}% off` : null;
}

export function offerLines(offers: {
  pickupDiscountBps: number;
  /** Null when delivery is off or never free. */
  freeDeliveryFromCents: number | null;
}): string[] {
  const discount = pickupDiscountLabel(offers.pickupDiscountBps);
  return [
    ...(offers.freeDeliveryFromCents !== null
      ? [`Free delivery from ${formatCents(offers.freeDeliveryFromCents).replace(/\.00$/, "")}`]
      : []),
    ...(discount ? [`${discount} when you collect`] : []),
  ];
}
