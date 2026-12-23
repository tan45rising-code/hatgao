import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { prisma } from "@/server/db";
import { ProductForm, PRODUCT_FORM_ERROR_MESSAGES } from "../product-form";
import { updateProductAction } from "../actions";

export default async function EditProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; category?: string }>;
}) {
  const { id } = await params;
  const { error, category } = await searchParams;

  const [product, categories, modifierGroups] = await Promise.all([
    prisma.product.findUnique({ where: { id }, include: { modifierGroups: true } }),
    prisma.category.findMany({ where: { deletedAt: null }, orderBy: { sortOrder: "asc" } }),
    prisma.modifierGroup.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { sortOrder: "asc" } }),
  ]);

  if (!product || product.deletedAt) notFound();

  return (
    <div>
      <PageHeader
        title={`Edit ${product.name}`}
        back={{ href: category ? `/admin/menu/products?category=${category}` : "/admin/menu/products", label: "Products" }}
      />
      <Card className="mb-4 flex max-w-2xl flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-semibold">Allergens</p>
          <p className="text-sm text-stone-500">
            {product.allergensVerified ? "Shown to customers" : "Not checked, hidden from customers"}
          </p>
        </div>
        <Link href={`/admin/menu/products/${product.id}/allergens`} className={buttonVariants({ variant: "secondary", size: "sm" })}>
          Edit allergens
        </Link>
      </Card>
      <ProductForm
        action={updateProductAction.bind(null, product.id, category ?? null)}
        categories={categories}
        modifierGroups={modifierGroups}
        product={product}
        errorMessage={error ? PRODUCT_FORM_ERROR_MESSAGES[error] : undefined}
        cancelHref={category ? `/admin/menu/products?category=${category}` : "/admin/menu/products"}
      />
    </div>
  );
}
