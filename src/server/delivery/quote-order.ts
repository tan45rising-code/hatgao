/**
 * "Can we deliver this basket to this address, and what does the customer
 * pay?" Used for the on-screen quote and again when the order is created, so
 * the browser's idea of the fee is never trusted.
 */

import type { DeliveryAddress } from "@/lib/delivery-address";
import { prisma } from "@/server/db";
import { getDeliveryProvider } from "@/server/delivery";
import { customerMessageForDeliveryError } from "@/server/delivery/messages";
import { DeliveryError, type Coordinates, type ProviderQuote } from "@/server/delivery/types";
import { logger, err } from "@/server/logging/logger";
import { DEFAULT_PEAK_WINDOWS, suggestedPrepMinutes } from "@/server/menu/availability";
import { quoteDeliveryFee, straightLineMetres } from "@/server/pricing/delivery-fee";
import { parseDeliveryRules } from "@/server/pricing/delivery-rules";
import { getSettings } from "@/server/settings/get-settings";

export type DeliveryOrderQuote =
  | { ok: true; quote: ProviderQuote; customerFeeCents: number; subsidyCents: number }
  | { ok: false; reason: string };

export async function quoteDeliveryForOrder(input: {
  address: DeliveryAddress;
  location?: Coordinates;
  foodTotalCents: number;
}): Promise<DeliveryOrderQuote> {
  const provider = getDeliveryProvider();
  const settings = await getSettings();
  if (!provider || !settings.deliveryEnabled) return { ok: false, reason: "Delivery isn't available right now." };

  const prepMinutes = suggestedPrepMinutes(new Date(), {
    defaultPrepMinutes: settings.defaultPrepMinutes,
    peakPrepMinutes: settings.peakPrepMinutes,
    peakWindows: DEFAULT_PEAK_WINDOWS,
    timezone: settings.timezone,
  });

  let quote: ProviderQuote;
  try {
    quote = await provider.quote({
      address: input.address,
      location: input.location,
      prepMinutes,
      foodValueCents: input.foodTotalCents,
    });
  } catch (caught) {
    logger.warn("Delivery quote failed", {
      code: caught instanceof DeliveryError ? caught.code : null,
      error: err(caught),
    });
    // A broken token or config needs a human, not just a polite message.
    if (caught instanceof DeliveryError && (caught.status === 401 || caught.status === 403)) {
      logger.error("Wolt rejected our credentials", { error: err(caught) });
    }
    return { ok: false, reason: customerMessageForDeliveryError(caught) };
  }

  if (!quote.binding) {
    return { ok: false, reason: "We couldn't pin down that address. Please check the street, number and postcode." };
  }

  // The Agreement's 10 km limit is straight-line, so measure it that way.
  if (straightLineMetres(quote.pickup, quote.dropoff) > settings.woltMaxDistanceMetres) {
    return { ok: false, reason: "That address is too far for us to deliver. Collection is still available." };
  }

  const rows = await prisma.deliveryPricingRule.findMany({
    where: {
      isActive: true,
      AND: [
        { OR: [{ validFrom: null }, { validFrom: { lte: new Date() } }] },
        { OR: [{ validTo: null }, { validTo: { gte: new Date() } }] },
      ],
    },
  });

  const fee = quoteDeliveryFee({
    subtotalCents: input.foodTotalCents,
    woltCostCents: quote.priceCents,
    rules: parseDeliveryRules(rows),
  });
  if (!fee.available) {
    return { ok: false, reason: "That address is too far for us to deliver. Collection is still available." };
  }

  return { ok: true, quote, customerFeeCents: fee.customerFeeCents, subsidyCents: fee.subsidyCents };
}
