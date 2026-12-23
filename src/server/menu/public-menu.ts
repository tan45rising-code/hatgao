/**
 * The customer-facing menu query — everything `src/app/(customer)` renders
 * comes from here.
 *
 * Deliberately narrower than the admin product query
 * (`src/app/admin/(protected)/menu/products/page.tsx`): customers only ever
 * see active, non-deleted items — but that includes sold-out/unavailable
 * ones, shown with `isAvailable: false` so the UI can render them
 * dimmed with a "Sold out" badge instead of hiding them outright (the
 * old behavior — dropping them from the query entirely — meant a
 * regular customer had no idea a dish existed at all once it ran out).
 * Availability is self-healing the same way the admin list is — see
 * `syncExpiredAvailability` — so this is now the SECOND call site for
 * it, not the only one (the doc comment on that function predates this
 * file).
 *
 * No fulfilment-type (delivery/pickup) filtering happens here. Browsing
 * shows everything; eligibility (e.g. "beer can't be delivered") is a
 * checkout-time concern once Phase 3 introduces fulfilment selection — see
 * `src/server/pricing/order-total.ts`, which already enforces it for real
 * once there's an actual order to price.
 */

import type { Prisma, Product } from "@prisma/client";
import type { AllergenEntry } from "@/lib/allergens";
import { prisma } from "@/server/db";
import { syncExpiredAvailability } from "./sync-availability";

export type PublicModifier = {
  id: string;
  name: string;
  priceDeltaCents: number;
  isDefault: boolean;
  /** Empty unless the dish is verified. */
  allergens: AllergenEntry[];
};

export type PublicModifierGroup = {
  id: string;
  name: string;
  description: string | null;
  minSelect: number;
  maxSelect: number;
  isRequired: boolean;
  modifiers: PublicModifier[];
};

export type PublicProduct = {
  id: string;
  menuNumber: number | null;
  name: string;
  slug: string;
  description: string | null;
  priceCents: number;
  vatRateBps: number;
  imageUrl: string | null;
  imageAlt: string | null;
  deliveryEligible: boolean;
  pickupEligible: boolean;
  containsAlcohol: boolean;
  isAvailable: boolean;
  /** Which menu category this belongs to — not needed by the category
   * page itself (that's implicit from nesting), but most-ordered.ts
   * fetches products flat, and the "often bought with" recommendation
   * logic (src/lib/cart/recommendations.ts) needs it to know which
   * categories a cart is missing. */
  categoryId: string;
  categoryName: string;
  modifierGroups: PublicModifierGroup[];
  /** null until a person has checked the dish — never publish guesses. */
  allergens: AllergenEntry[] | null;
};

export type PublicCategory = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  products: PublicProduct[];
};

/** Shared between this file and most-ordered.ts, which fetches products
 * outside the category tree (top sellers, not grouped by category) but
 * needs to render them through the same PublicProduct/ProductCard shape —
 * duplicating this include-and-map pair for a second query would be an
 * easy place for the two lists to quietly drift apart. */
export const productIncludeForPublicMenu = {
  category: { select: { id: true, name: true } },
  allergens: { select: { allergen: true, presence: true } },
  modifierGroups: {
    include: {
      group: {
        include: {
          modifiers: {
            where: { deletedAt: null, isAvailable: true },
            orderBy: { sortOrder: "asc" },
            include: { allergens: { select: { allergen: true, presence: true } } },
          },
        },
      },
    },
  },
} satisfies Prisma.ProductInclude;

type ProductWithModifiers = Product & {
  allergens: AllergenEntry[];
  category: Prisma.ProductGetPayload<{ include: typeof productIncludeForPublicMenu }>["category"];
  modifierGroups: Prisma.ProductGetPayload<{ include: typeof productIncludeForPublicMenu }>["modifierGroups"];
};

export function toPublicProduct(product: ProductWithModifiers): PublicProduct {
  return {
    id: product.id,
    menuNumber: product.menuNumber,
    name: product.name,
    slug: product.slug,
    description: product.description,
    priceCents: product.priceCents,
    vatRateBps: product.vatRateBps,
    imageUrl: product.imageUrl,
    imageAlt: product.imageAlt,
    deliveryEligible: product.deliveryEligible,
    pickupEligible: product.pickupEligible,
    containsAlcohol: product.containsAlcohol,
    isAvailable: product.isAvailable,
    categoryId: product.category.id,
    categoryName: product.category.name,
    allergens: product.allergensVerified ? product.allergens : null,
    modifierGroups: product.modifierGroups
      .filter((pmg) => pmg.group.isActive && pmg.group.deletedAt === null)
      .sort((a, b) => a.group.sortOrder - b.group.sortOrder)
      .map((pmg) => ({
        id: pmg.group.id,
        name: pmg.group.name,
        description: pmg.group.description,
        minSelect: pmg.group.minSelect,
        maxSelect: pmg.group.maxSelect,
        isRequired: pmg.group.isRequired,
        modifiers: pmg.group.modifiers.map((m) => ({
          id: m.id,
          name: m.name,
          priceDeltaCents: m.priceDeltaCents,
          isDefault: m.isDefault,
          allergens: product.allergensVerified ? m.allergens : [],
        })),
      })),
  };
}

export async function getPublicMenu(): Promise<PublicCategory[]> {
  await syncExpiredAvailability();

  const categories = await prisma.category.findMany({
    where: { deletedAt: null, isActive: true },
    orderBy: { sortOrder: "asc" },
    include: {
      products: {
        // isAvailable is NOT filtered here — a sold-out product should
        // still render (see the type/module doc comment), just flagged.
        where: { deletedAt: null, isActive: true },
        orderBy: { sortOrder: "asc" },
        include: productIncludeForPublicMenu,
      },
    },
  });

  return categories
    .map((category) => ({
      id: category.id,
      name: category.name,
      slug: category.slug,
      description: category.description,
      products: category.products.map(toPublicProduct),
    }))
    // A category with nothing active in it at all (not even sold-out
    // items — those still render) is dead weight in the nav — drop it
    // rather than show an empty section.
    .filter((category) => category.products.length > 0);
}
