import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { cardStyles } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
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
      <PageHeader
        title={`Allergens: ${product.name}`}
        back={{ href: `/admin/menu/products/${product.id}`, label: "Back to the dish" }}
      />
      {saved && <Alert variant="success" className="mb-4">Saved.</Alert>}
      {sharedWith.length > 0 && (
        <Alert variant="warning" className="mb-4">
          The option columns are shared. Changing them also changes: {sharedWith.join(", ")}.
        </Alert>
      )}

      {/* Keyed so the boxes reset to what was saved, not to what was typed. */}
      <form
        key={JSON.stringify([product.allergensVerified, columns])}
        action={saveAllergensAction.bind(null, product.id)}
        className="space-y-4"
      >
        <div className={`${cardStyles} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="sticky left-0 bg-white px-4 py-3 text-left">Allergen</th>
                {columns.map((c) => (
                  <th key={c.key} className="px-2 py-3 text-left">
                    {c.title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ALLERGENS.map(([code, label]) => (
                <tr key={code} className="border-t border-stone-100">
                  <td className="sticky left-0 bg-white px-4 py-1 font-medium">{label}</td>
                  {columns.map((c) => (
                    <td key={c.key} className="px-2 py-1.5">
                      <Select
                        name={`${c.key}:${code}`}
                        aria-label={`${label}, ${c.title}`}
                        defaultValue={c.entries.find((e) => e.allergen === code)?.presence ?? ""}
                        className="min-w-36"
                      >
                        <option value="">—</option>
                        <option value="CONTAINS">Contains</option>
                        <option value="MAY_CONTAIN">May contain</option>
                      </Select>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <label className="flex items-start gap-3 text-sm font-medium">
          <Checkbox name="verified" defaultChecked={product.allergensVerified} />
          I have checked this against the recipe and packets. Show it to customers.
        </label>
        <Button type="submit">Save allergens</Button>
      </form>
    </div>
  );
}
