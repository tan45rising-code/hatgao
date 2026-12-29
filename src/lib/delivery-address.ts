/**
 * The delivery address as the customer types it, and what makes one usable.
 *
 * The postcode is required on purpose. Tested against Wolt staging: "Arch
 * Makariou III 22, Nicosia" without a postcode was quoted as a binding
 * address 14.7 km away; with "1065" it resolved to the right street, 600 m
 * from the kitchen.
 */
export type DeliveryAddress = {
  /** Street name and house number. */
  street: string;
  /** Flat, floor, building name, door code. */
  unit?: string;
  city: string;
  postcode: string;
  instructions?: string;
};

/** "9" and "2" become "Flat 9, Floor 2", so the courier knows what each number is. */
export function formatUnit(flat: string, floor: string): string {
  const label = (value: string, word: string, alreadySaid: RegExp) => {
    const text = value.trim();
    return !text || alreadySaid.test(text) ? text : `${word} ${text}`;
  };
  return [label(flat, "Flat", /flat|apartment|apt/i), label(floor, "Floor", /floor/i)].filter(Boolean).join(", ");
}

export function validateDeliveryAddress(
  input: DeliveryAddress,
): { ok: true; address: DeliveryAddress } | { ok: false; reason: string } {
  const street = input.street.trim();
  const city = input.city.trim();
  const postcode = input.postcode.replace(/\s/g, "");

  if (!street || !/\d/.test(street)) {
    return { ok: false, reason: "Please enter your street name and house number." };
  }
  if (!city) return { ok: false, reason: "Please enter your town or city." };
  if (!/^\d{4}$/.test(postcode)) return { ok: false, reason: "Please enter your 4-digit postcode." };

  return {
    ok: true,
    address: {
      street: street.slice(0, 120),
      city: city.slice(0, 60),
      postcode,
      unit: input.unit?.trim().slice(0, 80) || undefined,
      instructions: input.instructions?.trim().slice(0, 300) || undefined,
    },
  };
}
