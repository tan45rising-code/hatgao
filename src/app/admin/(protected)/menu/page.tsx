import Link from "next/link";
import { prisma } from "@/server/db";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { Card, List } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { createCategoryAction, updateCategoryAction, deleteCategoryAction } from "./actions";

export default async function CategoriesPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string; confirm?: string; error?: string }>;
}) {
  const { edit, confirm, error } = await searchParams;

  const categories = await prisma.category.findMany({
    where: { deletedAt: null },
    orderBy: { sortOrder: "asc" },
    include: { _count: { select: { products: true } } },
  });

  const editing = edit ? categories.find((c) => c.id === edit) : undefined;

  return (
    <div>
      <PageHeader title="Categories" description="The sections of your menu." />

      {error && <Alert className="mb-4">Please check the form — something wasn&apos;t valid.</Alert>}

      <Card className="mb-6">
        <h2 className="mb-3 font-semibold">{editing ? `Edit "${editing.name}"` : "Add a category"}</h2>
        <form
          action={editing ? updateCategoryAction.bind(null, editing.id) : createCategoryAction}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="name">Name</Label>
              <Input id="name" name="name" required defaultValue={editing?.name} />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="description">Description (optional)</Label>
              <Input id="description" name="description" defaultValue={editing?.description ?? ""} />
            </div>
          </div>

          {editing && (
            <label className="flex items-center gap-2 text-sm text-stone-700">
              <Checkbox name="isActive" defaultChecked={editing.isActive} />
              Active (shown on the menu)
            </label>
          )}

          <details className="rounded-xl border border-stone-200 bg-stone-50 p-4">
            <summary className="cursor-pointer text-sm font-medium text-stone-700">
              Advanced (rarely needed)
            </summary>
            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
              {editing && (
                <div>
                  <Label htmlFor="slug">Web address (slug)</Label>
                  <Input id="slug" name="slug" defaultValue={editing.slug} />
                  <p className="mt-1 text-xs text-stone-500">
                    Used internally to identify this category online. Auto-generated from the
                    name — you don&apos;t need to touch this.
                  </p>
                </div>
              )}
              <div>
                <Label htmlFor="sortOrder">Display order</Label>
                <Input id="sortOrder" name="sortOrder" type="number" defaultValue={editing?.sortOrder ?? 0} />
                <p className="mt-1 text-xs text-stone-500">
                  Where this category appears on the menu — lower numbers show first.
                </p>
              </div>
            </div>
          </details>

          <div className="flex gap-2">
            <Button type="submit">{editing ? "Save" : "Add category"}</Button>
            {editing && (
              <Link href="/admin/menu" className={buttonVariants({ variant: "secondary" })}>
                Cancel
              </Link>
            )}
          </div>
        </form>
      </Card>

      <List>
        {categories.map((category) => (
          <li key={category.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{category.name}</p>
              <p className="text-sm text-stone-500">{category._count.products} products</p>
            </div>
            <Badge variant={category.isActive ? "success" : "neutral"}>{category.isActive ? "Active" : "Inactive"}</Badge>
            {confirm === category.id ? (
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">Delete?</span>
                <form action={deleteCategoryAction.bind(null, category.id)}>
                  <Button type="submit" size="sm">
                    Confirm
                  </Button>
                </form>
                <Link href="/admin/menu" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  Cancel
                </Link>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Link href={`/admin/menu?edit=${category.id}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  Edit
                </Link>
                <Link href={`/admin/menu?confirm=${category.id}`} className={buttonVariants({ variant: "destructive", size: "sm" })}>
                  Delete
                </Link>
              </div>
            )}
          </li>
        ))}
      </List>
    </div>
  );
}
