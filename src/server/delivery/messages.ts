/** Delivery failures, in words for the customer and for the kitchen. */

import { DeliveryError } from "@/server/delivery/types";
import { actionForWoltError } from "@/server/delivery/wolt/events";

export function customerMessageForDeliveryError(error: unknown): string {
  const code = error instanceof DeliveryError ? error.code : null;
  switch (code) {
    case "DROPOFF_OUTSIDE_OF_DELIVERY_AREA":
      return "Sorry, we can't deliver to that address. Collection is still available.";
    case "INVALID_DROPOFF_ADDRESS":
      return "We couldn't find that address. Please check the street, number and postcode.";
  }
  if (code && actionForWoltError(code) === "DISABLE_DELIVERY_TEMPORARILY") {
    return "Delivery isn't available right now. You can still order for collection.";
  }
  return "We couldn't get a delivery price just now. Please try again, or choose collection.";
}

export function staffMessageForDeliveryError(error: unknown): string {
  if (!(error instanceof DeliveryError)) return "Unexpected error while booking the courier.";
  if (error.status === 401 || error.status === 403) return "Wolt rejected our credentials. Tell the owner.";
  if (error.code === "DROPOFF_OUTSIDE_OF_DELIVERY_AREA") return "Wolt says the address is outside the delivery area.";
  if (error.code && actionForWoltError(error.code) === "DISABLE_DELIVERY_TEMPORARILY") {
    return "Wolt isn't taking deliveries right now.";
  }
  return `Wolt said: ${error.message.slice(0, 200)}`;
}
