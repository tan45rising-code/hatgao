/**
 * Normalise a phone number to E.164 ("+35799123456"), or null if it can't be
 * one. For delivery this is a money control, not a form nicety: the courier
 * calls this number before giving up on a customer (€3.00 No-Show Fee, and
 * the food is gone).
 *
 * Eight digits starting 9 (mobile) or 2 (landline) are read as Cyprus.
 * Anything else needs an explicit country code, so tourists still work.
 */
export function normalizePhone(input: string): string | null {
  const cleaned = input.replace(/[\s\-().]/g, "").replace(/^00/, "+");
  if (/^[29]\d{7}$/.test(cleaned)) return `+357${cleaned}`;
  if (/^357[29]\d{7}$/.test(cleaned)) return `+${cleaned}`;
  if (cleaned.startsWith("+357")) return /^\+357[29]\d{7}$/.test(cleaned) ? cleaned : null;
  return /^\+[1-9]\d{7,14}$/.test(cleaned) ? cleaned : null;
}
