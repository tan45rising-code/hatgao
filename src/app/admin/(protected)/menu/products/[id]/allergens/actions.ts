"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { ALLERGENS, type AllergenCode, type Presence } from "@/lib/allergens";
import { recordAuditLog } from "@/server/audit/log";
import { prisma } from "@/server/db";
import { revalidatePublicMenu } from "@/server/menu/revalidate-public-menu";

/** Reads the `<prefix>:<allergen>` selects for one column of the table. */
function readColumn(formData: FormData, prefix: string): { allergen: AllergenCode; presence: Presence }[] {
  return ALLERGENS.flatMap(([allergen]) => {
    const value = formData.get(`${prefix}:${allergen}`);
    return value === "CONTAINS" || value === "MAY_CONTAIN" ? [{ allergen, presence: value }] : [];
  });
}

export async function saveAllergensAction(productId: string, formData: FormData): Promise<void> {
  const session = await auth();
  if (!session) redirect("/admin/login");
  if (session.user.role !== "OWNER") redirect("/admin/menu/products");

  const product = await prisma.product.findUnique({
    where: { id: productId },
    include: { modifierGroups: { include: { group: { include: { modifiers: { where: { deletedAt: null } } } } } } },
  });
  if (!product || product.deletedAt) redirect("/admin/menu/products");

  const modifierIds = product.modifierGroups.flatMap((pmg) => pmg.group.modifiers.map((m) => m.id));
  const verified = formData.get("verified") === "on";
  const own = readColumn(formData, "dish");
  const options = modifierIds.flatMap((modifierId) =>
    readColumn(formData, modifierId).map((entry) => ({ modifierId, ...entry })),
  );

  await prisma.$transaction([
    prisma.productAllergen.deleteMany({ where: { productId } }),
    prisma.productAllergen.createMany({ data: own.map((entry) => ({ productId, ...entry })) }),
    prisma.modifierAllergen.deleteMany({ where: { modifierId: { in: modifierIds } } }),
    prisma.modifierAllergen.createMany({ data: options }),
    prisma.product.update({
      where: { id: productId },
      data: {
        allergensVerified: verified,
        allergensVerifiedAt: verified ? new Date() : null,
        allergensVerifiedBy: verified ? session.user.id : null,
      },
    }),
  ]);

  await recordAuditLog({
    actorType: "STAFF",
    actorId: session.user.id,
    action: "ALLERGENS_UPDATED",
    entityType: "Product",
    entityId: productId,
    after: { verified, dish: own, options },
  });

  revalidatePublicMenu();
  revalidatePath(`/admin/menu/products/${productId}`);
  redirect(`/admin/menu/products/${productId}/allergens?saved=1`);
}
