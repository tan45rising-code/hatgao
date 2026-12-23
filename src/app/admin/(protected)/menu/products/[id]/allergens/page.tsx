import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { Button } from "@/components/ui/button";
import { ALLERGENS } from "@/lib/allergens";
import { prisma } from "@/server/db";
import { saveAllergensAction } from "./actions";

export default async function AllergensPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const session = await auth();
  if (session?.user.role !== "OWNER") redirect("/admin/menu/products");

  const { id } = await params;
  const { saved } = await searchParams;

  const product = await prisma.product.findUnique({
    where: { id },
    include: {
      allergens: true,
      modifierGroups: {
        orderBy: { sortOrder: "asc" },
        include: {
          group: {
            include: {
              modifiers: { where: { deletedAt: null }, orderBy: { sortOrder: "asc" }, include: { allergens: true } },
              products: { include: { product: { select: { id: true, name: true, deletedAt: true } } } },
            },
          },
        },
      },
    },
  });
  if (!product || product.deletedAt) notFound();

  const columns = [
    { key: "dish", title: "Always", entries: product.allergens },
    ...product.modifierGroups.flatMap((pmg) =>
      pmg.group.modifiers.map((m) => ({ key: m.id, title: m.name, entries: m.allergens })),
    ),
  ];
  const sharedWith = [
    ...new Set(
      product.modifierGroups.flatMap((pmg) =>
        pmg.group.products
          .filter((p) => p.product.id !== product.id && !p.product.deletedAt)
          .map((p) => p.product.name),
      ),
    ),
  ];

  return (
    <div>
      <h1 className="mb-1 text-lg font-semibold text-neutral-900">Allergens: {product.name}</h1>
      <p className="mb-4 text-sm text-neutral-600">
        <Link className="underline" href={`/admin/menu/products/${product.id}`}>
          Back to the dish
        </Link>
      </p>
      {saved && <p className="mb-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">Saved.</p>}
      {sharedWith.length > 0 && (
        <p className="mb-4 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          The option columns are shared. Changing them also changes: {sharedWith.join(", ")}.
        </p>
      )}

      {/* Keyed so the boxes reset to what was saved, not to what was typed. */}
      <form
        key={JSON.stringify([product.allergensVerified, columns])}
        action={saveAllergensAction.bind(null, product.id)}
        className="space-y-4"
      >
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr>
                <th className="py-1 pr-4 text-left">Allergen</th>
                {columns.map((c) => (
                  <th key={c.key} className="px-1 py-1 text-left">
                    {c.title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ALLERGENS.map(([code, label]) => (
                <tr key={code}>
                  <td className="py-1 pr-4">{label}</td>
                  {columns.map((c) => (
                    <td key={c.key} className="px-1 py-1">
                      <select
                        name={`${c.key}:${code}`}
                        aria-label={`${label}, ${c.title}`}
                        defaultValue={c.entries.find((e) => e.allergen === code)?.presence ?? ""}
                        className="rounded-md border border-neutral-300 bg-white px-2 py-1 text-base"
                      >
                        <option value="">—</option>
                        <option value="CONTAINS">Contains</option>
                        <option value="MAY_CONTAIN">May contain</option>
                      </select>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <label className="flex items-start gap-2 text-sm text-neutral-800">
          <input type="checkbox" name="verified" defaultChecked={product.allergensVerified} className="mt-0.5" />
          I have checked this against the recipe and packets. Show it to customers.
        </label>
        <Button type="submit">Save allergens</Button>
      </form>
    </div>
  );
}
