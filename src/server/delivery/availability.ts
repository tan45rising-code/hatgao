/** Delivery is offered only if Wolt is set up here AND the owner has it on. */

import { readWoltConfig } from "@/server/delivery/config";

export function isDeliveryOffered(settings: { deliveryEnabled: boolean }): boolean {
  return settings.deliveryEnabled && readWoltConfig() !== null;
}
