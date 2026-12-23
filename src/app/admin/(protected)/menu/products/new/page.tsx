import { PageHeader } from "@/components/ui/page-header";
import { prisma } from "@/server/db";
import { ProductForm, PRODUCT_FORM_ERROR_MESSAGES } from "../product-form";
import { createProductAction } from "../actions";

export default async function NewProductPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  const [categories, modifierGroups] = await Promise.all([
    prisma.category.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { sortOrder: "asc" } }),
    prisma.modifierGroup.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { sortOrder: "asc" } }),
  ]);

  return (
    <div>
      <PageHeader title="New product" back={{ href: "/admin/menu/products", label: "Products" }} />
      <ProductForm
        action={createProductAction}
        categories={categories}
        modifierGroups={modifierGroups}
        errorMessage={error ? PRODUCT_FORM_ERROR_MESSAGES[error] : undefined}
      />
    </div>
  );
}
