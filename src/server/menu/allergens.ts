/**
 * Allergen sign-off. A dish's allergens show to customers only while it is
 * marked verified, so anything that brings in an unchecked option has to
 * withdraw that mark.
 */

import { prisma } from "@/server/db";

const UNVERIFIED = { allergensVerified: false, allergensVerifiedAt: null, allergensVerifiedBy: null };

export async function unverifyProduct(productId: string): Promise<void> {
  await prisma.product.update({ where: { id: productId }, data: UNVERIFIED });
}

/** For a newly added option: its allergens are unknown on every dish offering the group. */
export async function unverifyProductsUsingGroup(groupId: string): Promise<void> {
  await prisma.product.updateMany({ where: { modifierGroups: { some: { groupId } } }, data: UNVERIFIED });
}
