/**
 * The 14 allergens of EU Regulation 1169/2011, and how a dish's list combines
 * with the chosen options. Names match the Prisma `Allergen` enum.
 */

export const ALLERGENS = [
  ["CEREALS_CONTAINING_GLUTEN", "Gluten"],
  ["CRUSTACEANS", "Crustaceans"],
  ["EGGS", "Eggs"],
  ["FISH", "Fish"],
  ["PEANUTS", "Peanuts"],
  ["SOYBEANS", "Soya"],
  ["MILK", "Milk"],
  ["NUTS", "Tree nuts"],
  ["CELERY", "Celery"],
  ["MUSTARD", "Mustard"],
  ["SESAME_SEEDS", "Sesame"],
  ["SULPHITES", "Sulphites"],
  ["LUPIN", "Lupin"],
  ["MOLLUSCS", "Molluscs"],
] as const;

export type AllergenCode = (typeof ALLERGENS)[number][0];
export type Presence = "CONTAINS" | "MAY_CONTAIN";
export type AllergenEntry = { allergen: AllergenCode; presence: Presence };

/** Combines the dish's own allergens with those of the chosen options.
 * "Contains" from any source wins over "may contain". */
export function combineAllergens(...lists: readonly (readonly AllergenEntry[])[]): {
  contains: string[];
  mayContain: string[];
} {
  const found = new Map<AllergenCode, Presence>();
  for (const { allergen, presence } of lists.flat()) {
    if (found.get(allergen) !== "CONTAINS") found.set(allergen, presence);
  }
  const labels = (wanted: Presence) =>
    ALLERGENS.filter(([code]) => found.get(code) === wanted).map(([, label]) => label);
  return { contains: labels("CONTAINS"), mayContain: labels("MAY_CONTAIN") };
}
