/**
 * Loads a checked allergen sheet and marks those dishes verified.
 *
 *   npx tsx scripts/load-allergens.ts docs/allergens/checked-2026-12-23.json
 *
 * All or nothing: any dish or option that does not match the menu stops the
 * run. Dishes already verified are refused, so a re-run cannot undo later
 * corrections made in the admin.
 */

import { readFileSync } from "node:fs";
import { PrismaClient, type Allergen } from "@prisma/client";

type Sheet = {
  checkedBy: string;
  checkedOn: string;
  dishes: {
    menuNumber: number | null;
    name: string | null;
    contains: Allergen[];
    mayContain: Allergen[];
    options: Record<string, Allergen[]>;
  }[];
};

async function main() {
  const sheet = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Sheet;
  const prisma = new PrismaClient();

  await prisma.$transaction(
    async (tx) => {
      const products = await tx.product.findMany({
        where: { deletedAt: null },
        include: { modifierGroups: { include: { group: { include: { modifiers: { where: { deletedAt: null } } } } } } },
      });
      if (products.length !== sheet.dishes.length) {
        throw new Error(`Menu has ${products.length} dishes, sheet has ${sheet.dishes.length}`);
      }

      const optionSets = new Map<string, string>();
      for (const dish of sheet.dishes) {
        const label = dish.menuNumber === null ? dish.name! : `#${dish.menuNumber}`;
        const matches = products.filter((p) =>
          dish.menuNumber === null ? p.menuNumber === null && p.name === dish.name : p.menuNumber === dish.menuNumber,
        );
        if (matches.length !== 1) throw new Error(`${label}: ${matches.length} matching dishes`);
        const product = matches[0]!;
        if (product.allergensVerified) throw new Error(`${label}: already verified`);

        // Beer sizes are options too, but the sheet has one row per beer.
        const modifiers = product.modifierGroups.flatMap((pmg) => pmg.group.modifiers);
        const wanted = Object.keys(dish.options);
        if (wanted.length > 0 && (wanted.length !== modifiers.length || !modifiers.every((m) => m.name in dish.options))) {
          throw new Error(`${label}: options differ (menu: ${modifiers.map((m) => m.name).join(", ")})`);
        }

        await tx.productAllergen.deleteMany({ where: { productId: product.id } });
        await tx.productAllergen.createMany({
          data: [
            ...dish.contains.map((allergen) => ({ productId: product.id, allergen, presence: "CONTAINS" as const })),
            ...dish.mayContain.map((allergen) => ({ productId: product.id, allergen, presence: "MAY_CONTAIN" as const })),
          ],
        });

        for (const modifier of wanted.length > 0 ? modifiers : []) {
          const allergens = dish.options[modifier.name]!;
          // An option shared between dishes must mean the same thing on each.
          const key = JSON.stringify(allergens);
          if (optionSets.has(modifier.id) && optionSets.get(modifier.id) !== key) {
            throw new Error(`${label}: "${modifier.name}" differs from another dish sharing it`);
          }
          optionSets.set(modifier.id, key);
          await tx.modifierAllergen.deleteMany({ where: { modifierId: modifier.id } });
          await tx.modifierAllergen.createMany({
            data: allergens.map((allergen) => ({ modifierId: modifier.id, allergen })),
          });
        }

        await tx.product.update({
          where: { id: product.id },
          data: {
            allergensVerified: true,
            allergensVerifiedAt: new Date(sheet.checkedOn),
            allergensVerifiedBy: sheet.checkedBy,
          },
        });
      }
      console.log(`Loaded ${sheet.dishes.length} dishes, ${optionSets.size} options.`);
    },
    { timeout: 120_000 },
  );

  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
