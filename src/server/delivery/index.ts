/** The one configured delivery provider, or null if this deployment has none. */

import { readWoltConfig } from "@/server/delivery/config";
import type { DeliveryProvider } from "@/server/delivery/types";
import { createWoltRequest } from "@/server/delivery/wolt/client";
import { createWoltProvider } from "@/server/delivery/wolt/provider";

export function getDeliveryProvider(): DeliveryProvider | null {
  const config = readWoltConfig();
  if (!config) return null;
  return createWoltProvider(createWoltRequest({ baseUrl: config.baseUrl, token: config.token }), config.venueId);
}
